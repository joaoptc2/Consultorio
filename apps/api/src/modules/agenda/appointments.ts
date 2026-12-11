import { type SQL, and, asc, count, desc, eq, gt, gte, inArray, lt, lte, ne, notInArray, sql } from 'drizzle-orm';
import {
  AGENDA_BLOCKING_STATUSES,
  AGENDA_ERROR_CODES,
  AGENDA_MAX_DURATION_MIN,
  AGENDA_MAX_RANGE_DAYS,
  AGENDA_PATIENT_RECENT_DAYS,
  AGENDA_SOCKET_EVENTS,
  AGENDA_URLS,
  type AgendaAppointmentDetail,
  type AgendaAppointmentDto,
  type AgendaAppointmentKind,
  type AgendaAppointmentListQuery,
  type AgendaAppointmentSocketPayload,
  type AgendaAppointmentStatus,
  type AgendaAvailabilityResponse,
  type AgendaBusyInterval,
  type AgendaCancelBodySchema,
  type AgendaConflict,
  type AgendaCreateAppointmentBodySchema,
  type AgendaExternalEventDto,
  type AgendaPatientAppointmentDto,
  type AgendaPatientAppointmentsResponse,
  type AgendaPatientRescheduleBodySchema,
  type AgendaProfessionalDto,
  type AgendaRemindResponse,
  type AgendaRescheduleRequestDto,
  type AgendaRescheduleResolution,
  type AgendaRescheduleSocketPayload,
  type AgendaResolveRescheduleBodySchema,
  type AgendaSettings,
  type AgendaStatsDto,
  type AgendaTodayResponse,
  type AgendaUpdateAppointmentBodySchema,
  type Role,
  effectiveGooglePrivacy,
  isStaffRole,
} from '@jornada/shared';
import type { z } from 'zod';
import type { AuditEntry } from '../../core/audit/index.js';
import { users } from '../../core/db/schema.js';
import { AppError, Errors } from '../../core/http/errors.js';
import type { ModuleContext } from '../../core/modules/types.js';
import { loadTenantTheme, themeCopy } from '../../core/tenancy/theme.js';
import { whatsappUrl } from '../../core/users/service.js';
import type { GoogleSync } from './google/sync.js';
import { buildIcs } from './ics.js';
import { appointmentLabel, defaultReminderText, firstName, reminderVars, shortName, whenAndWhere } from './labels.js';
import {
  type AppointmentView,
  type DbReader,
  iso,
  loadAppointmentView,
  loadAppointmentViews,
  professionalRef,
  tenantInfo,
  tenantUsers,
  toPatientDto,
  toStaffDto,
  viewLabel,
  viewTypeName,
} from './repo.js';
import {
  type AgendaAppointmentRow,
  agendaAppointmentTypes,
  agendaAppointments,
  agendaCalendarLinks,
  agendaExternalEvents,
  agendaGoogleConnections,
  agendaLocations,
  agendaReminderLog,
  agendaRescheduleRequests,
} from './schema.js';
import { addDays, dayRange, localDateKey, minutesBetween, mondayOf, weekdayOf, zonedTimeToUtc } from './time.js';

/** Who performs an action (session user) and the audit fields of the request. */
export interface Actor {
  id: string;
  role: Role;
  name: string;
}
export type AuditMeta = Pick<AuditEntry, 'tenantId' | 'actorType' | 'actorId' | 'ip'>;

/** Patient action that did not come from the app (e.g. a WhatsApp template button). */
export interface PatientActionOptions {
  via?: 'whatsapp';
}

type CreateBody = z.output<typeof AgendaCreateAppointmentBodySchema>;
type UpdateBody = z.output<typeof AgendaUpdateAppointmentBodySchema>;
type CancelBody = z.output<typeof AgendaCancelBodySchema>;
type RescheduleBody = z.output<typeof AgendaPatientRescheduleBodySchema>;
type ResolveBody = z.output<typeof AgendaResolveRescheduleBodySchema>;

export type AppointmentChange = AgendaAppointmentSocketPayload['change'];

const MINUTE = 60_000;
const DAY = 86_400_000;
const NON_BLOCKING: AgendaAppointmentStatus[] = ['cancelled', 'no_show'];

function validation(path: string, message: string): AppError {
  return Errors.validation('Verifique os dados informados.', [{ path, message }]);
}

function invalidStatus(message: string): AppError {
  return new AppError(409, AGENDA_ERROR_CODES.invalidTransition, message);
}

/** `revision + 1` computed by the database, so concurrent writers never reuse a revision (Google push guard). */
function bumpRevision(): SQL {
  return sql`${agendaAppointments.revision} + 1`;
}

/**
 * Serialises "check conflicts → write" for one professional of one tenant until the transaction ends,
 * so two simultaneous bookings of the same slot cannot both pass the conflict check.
 */
async function lockProfessionalSchedule(tx: Pick<ModuleContext['db'], 'execute'>, tenantId: string, professionalId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext('agenda.schedule'), hashtext(${`${tenantId}:${professionalId}`}))`);
}

/**
 * Appointments domain: CRUD with conflict detection, patient confirmation/reschedule, reminders,
 * stats, availability and ICS. Every query filters by `tenantId`. Side effects of a change
 * (`afterChange`): domain event `agenda.appointment.changed`, realtime and the Google push job.
 */
export class AppointmentService {
  constructor(
    readonly ctx: ModuleContext,
    private readonly google: GoogleSync,
  ) {}

  private get db() {
    return this.ctx.db;
  }

  async settings(tenantId: string): Promise<AgendaSettings> {
    return this.ctx.modules.getSettings<AgendaSettings>(tenantId, 'agenda');
  }

  // ==============================================================================================
  // Reads (staff)
  // ==============================================================================================

  async getView(tenantId: string, id: string): Promise<AppointmentView> {
    const view = await loadAppointmentView(this.db, tenantId, id);
    if (!view) throw Errors.notFound('Agendamento não encontrado.');
    return view;
  }

  async list(tenantId: string, q: z.output<typeof import('@jornada/shared').AgendaAppointmentListQuerySchema>): Promise<AgendaAppointmentDto[]> {
    const from = new Date(q.from);
    const to = new Date(q.to);
    assertRange(from, to);
    const a = agendaAppointments;
    const conds: SQL[] = [lt(a.startsAt, to), gt(a.endsAt, from)];
    if (q.professionalId) conds.push(eq(a.professionalId, q.professionalId));
    if (q.patientId) conds.push(eq(a.patientId, q.patientId));
    if (q.kind) conds.push(eq(a.kind, q.kind));
    if (q.status) conds.push(eq(a.status, q.status));
    else if (!q.includeCancelled) conds.push(ne(a.status, 'cancelled'));
    const views = await loadAppointmentViews(this.db, tenantId, and(...conds));
    return views.map(toStaffDto);
  }

  /** Ficha do paciente → aba Agenda: upcoming (soonest first) and past (latest first, 50). */
  async forPatientStaff(tenantId: string, patientId: string, now = new Date()): Promise<{ upcoming: AgendaAppointmentDto[]; past: AgendaAppointmentDto[] }> {
    await this.assertPatient(tenantId, patientId, 'params.patientId');
    const a = agendaAppointments;
    const upcoming = await loadAppointmentViews(this.db, tenantId, and(eq(a.patientId, patientId), gt(a.endsAt, now)));
    const past = await loadAppointmentViews(this.db, tenantId, and(eq(a.patientId, patientId), lte(a.endsAt, now)), { orderBy: 'desc', limit: 50 });
    return { upcoming: upcoming.map(toStaffDto), past: past.map(toStaffDto) };
  }

  async detail(tenantId: string, id: string, now = new Date()): Promise<AgendaAppointmentDetail> {
    const view = await this.getView(tenantId, id);
    const dto = toStaffDto(view);
    let journey: AgendaAppointmentDetail['journey'] = null;
    let conversationId: string | null = null;
    const chatEnabled = await this.ctx.modules.isEnabled(tenantId, 'chat');
    if (view.patient) {
      const journeySvc = this.ctx.services.get('journey');
      if (journeySvc && (await this.ctx.modules.isEnabled(tenantId, 'journey'))) {
        try {
          const s = await journeySvc.getPatientSummary(tenantId, view.patient.id);
          if (s) {
            journey = {
              caseId: s.caseId,
              procedureName: s.procedureName,
              surgeonName: s.surgeonName,
              phaseLabel: s.phaseLabel,
              phaseTone: s.phaseTone,
              pendingLabel: s.pendingLabel,
            };
          }
        } catch (err) {
          this.ctx.logger.warn({ err }, 'journey summary unavailable');
        }
      }
      const chat = this.ctx.services.get('chat');
      if (chat && chatEnabled) {
        try {
          conversationId = await chat.getConversationIdForPatient(tenantId, view.patient.id);
        } catch (err) {
          this.ctx.logger.warn({ err }, 'chat conversation lookup failed');
        }
      }
    }
    const text = await this.reminderText(tenantId, view, now);
    const live = view.row.status !== 'cancelled' && view.row.endsAt.getTime() > now.getTime();
    return {
      ...dto,
      journey,
      conversationId,
      reminder: {
        text,
        whatsappUrl: view.patient ? whatsappUrl(view.patient.phone, text) : null,
        canSendInApp: view.patient !== null && live,
        chatEnabled,
      },
    };
  }

  async today(tenantId: string, professionalId: string | undefined, now = new Date()): Promise<AgendaTodayResponse> {
    const { timezone } = await tenantInfo(this.db, tenantId);
    const date = localDateKey(now, timezone);
    const { start, end } = dayRange(date, timezone);
    const a = agendaAppointments;
    const conds: SQL[] = [lt(a.startsAt, end), gte(a.startsAt, start), ne(a.status, 'cancelled')];
    if (professionalId) conds.push(eq(a.professionalId, professionalId));
    const views = await loadAppointmentViews(this.db, tenantId, and(...conds));
    return { date, timezone, items: views.map(toStaffDto) };
  }

  async stats(tenantId: string, now = new Date()): Promise<AgendaStatsDto> {
    const { timezone } = await tenantInfo(this.db, tenantId);
    const today = localDateKey(now, timezone);
    const { start: todayStart, end: todayEnd } = dayRange(today, timezone);
    const nextMonday = addDays(mondayOf(today), 7);
    const weekFrom = zonedTimeToUtc(nextMonday, '00:00', timezone);
    const weekTo = zonedTimeToUtc(addDays(nextMonday, 7), '00:00', timezone);
    const a = agendaAppointments;

    const surgeries = await this.db
      .select({ professionalId: a.professionalId, name: users.name, n: count() })
      .from(a)
      .leftJoin(users, and(eq(users.id, a.professionalId), eq(users.tenantId, a.tenantId)))
      .where(
        and(
          eq(a.tenantId, tenantId),
          eq(a.kind, 'surgery'),
          notInArray(a.status, NON_BLOCKING),
          gte(a.startsAt, weekFrom),
          lt(a.startsAt, weekTo),
        ),
      )
      .groupBy(a.professionalId, users.name);
    const byProfessional = surgeries
      .map((s) => ({
        professionalId: s.professionalId,
        name: s.name ?? 'Sem profissional',
        shortName: s.name ? shortName(s.name) : 'Sem profissional',
        count: Number(s.n),
      }))
      .sort((x, y) => y.count - x.count || x.name.localeCompare(y.name, 'pt-BR'));

    const [today_] = await this.db
      .select({
        total: count(),
        awaiting: sql<number>`count(*) filter (where ${a.status} = 'pending_confirmation')`,
      })
      .from(a)
      .where(
        and(
          eq(a.tenantId, tenantId),
          inArray(a.kind, ['consultation', 'return', 'exam']),
          sql`${a.patientId} is not null`,
          ne(a.status, 'cancelled'),
          gte(a.startsAt, todayStart),
          lt(a.startsAt, todayEnd),
        ),
      );
    const [awaiting] = await this.db
      .select({ n: count() })
      .from(a)
      .where(and(eq(a.tenantId, tenantId), eq(a.status, 'pending_confirmation'), gt(a.startsAt, now)));
    const [openRequests] = await this.db
      .select({ n: count() })
      .from(agendaRescheduleRequests)
      .where(and(eq(agendaRescheduleRequests.tenantId, tenantId), eq(agendaRescheduleRequests.status, 'open')));
    return {
      surgeriesNextWeek: {
        total: byProfessional.reduce((sum, p) => sum + p.count, 0),
        from: weekFrom.toISOString(),
        to: weekTo.toISOString(),
        byProfessional,
      },
      consultationsToday: { total: Number(today_?.total ?? 0), awaitingConfirmation: Number(today_?.awaiting ?? 0) },
      awaitingConfirmation: Number(awaiting?.n ?? 0),
      openRescheduleRequests: Number(openRequests?.n ?? 0),
    };
  }

  async professionals(tenantId: string): Promise<AgendaProfessionalDto[]> {
    const rows = await this.db
      .select({
        id: users.id,
        name: users.name,
        jobTitle: users.jobTitle,
        color: users.color,
        avatarFileId: users.avatarFileId,
        calendarName: agendaCalendarLinks.googleCalendarName,
        calendarId: agendaCalendarLinks.googleCalendarId,
        connectionStatus: agendaGoogleConnections.status,
      })
      .from(users)
      .leftJoin(agendaCalendarLinks, and(eq(agendaCalendarLinks.professionalId, users.id), eq(agendaCalendarLinks.tenantId, tenantId)))
      .leftJoin(agendaGoogleConnections, and(eq(agendaGoogleConnections.id, agendaCalendarLinks.connectionId), eq(agendaGoogleConnections.tenantId, tenantId)))
      .where(and(eq(users.tenantId, tenantId), eq(users.isProfessional, true), ne(users.status, 'disabled'), ne(users.role, 'patient')))
      .orderBy(asc(users.name));
    return rows.map((r) => ({
      ...professionalRef(r),
      avatarUrl: r.avatarFileId ? `/api/files/${r.avatarFileId}` : null,
      google: r.calendarId ? { calendarName: r.calendarName ?? r.calendarId, connectionStatus: r.connectionStatus ?? 'active' } : null,
    }));
  }

  async externalEvents(tenantId: string, q: { from: string; to: string; professionalId?: string }): Promise<AgendaExternalEventDto[]> {
    const from = new Date(q.from);
    const to = new Date(q.to);
    assertRange(from, to);
    const showTitles = effectiveGooglePrivacy(await this.settings(tenantId)) === 'full';
    const e = agendaExternalEvents;
    const conds: SQL[] = [eq(e.tenantId, tenantId), ne(e.status, 'cancelled'), lt(e.startsAt, to), gt(e.endsAt, from)];
    if (q.professionalId) conds.push(eq(e.professionalId, q.professionalId));
    const rows = await this.db
      .select({ ev: e, calendarName: agendaCalendarLinks.googleCalendarName })
      .from(e)
      .leftJoin(agendaCalendarLinks, and(eq(agendaCalendarLinks.id, e.calendarLinkId), eq(agendaCalendarLinks.tenantId, tenantId)))
      .where(and(...conds))
      .orderBy(asc(e.startsAt));
    return rows.map(({ ev, calendarName }) => ({
      id: ev.id,
      professionalId: ev.professionalId,
      // Titles imported while the privacy mode was "full" stay hidden once the clinic changes it.
      title: showTitles ? ev.title : null,
      startsAt: ev.startsAt.toISOString(),
      endsAt: ev.endsAt.toISOString(),
      allDay: ev.allDay,
      calendarName: calendarName ?? null,
    }));
  }

  // ==============================================================================================
  // Conflicts & availability
  // ==============================================================================================

  /**
   * Appointments (not cancelled/no-show) and external Google events overlapping `[start, end)` for the
   * professional. Pass the transaction as `db` when the result guards a write (see `lockProfessionalSchedule`).
   */
  async findConflicts(tenantId: string, professionalId: string, start: Date, end: Date, excludeId?: string, db: DbReader = this.db): Promise<AgendaConflict[]> {
    const a = agendaAppointments;
    const conds: SQL[] = [
      eq(a.professionalId, professionalId),
      inArray(a.status, [...AGENDA_BLOCKING_STATUSES]),
      lt(a.startsAt, end),
      gt(a.endsAt, start),
    ];
    if (excludeId) conds.push(ne(a.id, excludeId));
    const views = await loadAppointmentViews(db, tenantId, and(...conds));
    const showTitles = effectiveGooglePrivacy(await this.settings(tenantId)) === 'full';
    const e = agendaExternalEvents;
    const external = await db
      .select()
      .from(e)
      .where(and(eq(e.tenantId, tenantId), eq(e.professionalId, professionalId), ne(e.status, 'cancelled'), lt(e.startsAt, end), gt(e.endsAt, start)))
      .orderBy(asc(e.startsAt));
    return [
      ...views.map((v) => ({
        type: 'appointment' as const,
        id: v.row.id,
        title: viewLabel(v),
        startsAt: v.row.startsAt.toISOString(),
        endsAt: v.row.endsAt.toISOString(),
        professionalId: v.row.professionalId,
        patientName: v.patient?.name ?? null,
      })),
      ...external.map((x) => ({
        type: 'external' as const,
        id: x.id,
        title: (showTitles ? x.title : null) ?? 'Ocupado',
        startsAt: x.startsAt.toISOString(),
        endsAt: x.endsAt.toISOString(),
        professionalId: x.professionalId,
        patientName: null,
      })),
    ].sort((x, y) => x.startsAt.localeCompare(y.startsAt));
  }

  async availability(
    tenantId: string,
    q: { professionalId: string; date: string; durationMin?: number; excludeAppointmentId?: string },
    now = new Date(),
  ): Promise<AgendaAvailabilityResponse> {
    await this.assertProfessional(tenantId, q.professionalId, 'querystring.professionalId');
    const settings = await this.settings(tenantId);
    const { timezone } = await tenantInfo(this.db, tenantId);
    const durationMin = q.durationMin ?? settings.slotMinutes;
    const { start, end } = dayRange(q.date, timezone);
    const conflicts = await this.findConflicts(tenantId, q.professionalId, start, end, q.excludeAppointmentId);
    const busy: AgendaBusyInterval[] = conflicts.map((c) => ({ type: c.type, id: c.id, title: c.title, startsAt: c.startsAt, endsAt: c.endsAt }));
    const dayOpen = zonedTimeToUtc(q.date, settings.dayStart, timezone);
    const dayClose = zonedTimeToUtc(q.date, settings.dayEnd, timezone);
    const slots: AgendaAvailabilityResponse['slots'] = [];
    const intervals = busy.map((b) => [new Date(b.startsAt).getTime(), new Date(b.endsAt).getTime()] as const);
    for (let t = dayOpen.getTime(); t + settings.slotMinutes * MINUTE <= dayClose.getTime(); t += settings.slotMinutes * MINUTE) {
      const slotEnd = t + settings.slotMinutes * MINUTE;
      const needEnd = t + durationMin * MINUTE;
      const free = needEnd <= dayClose.getTime() && t >= now.getTime() && !intervals.some(([s, e]) => s < needEnd && e > t);
      slots.push({ startsAt: new Date(t).toISOString(), endsAt: new Date(slotEnd).toISOString(), available: free });
    }
    return {
      date: q.date,
      timezone,
      workingDay: settings.weekDays.includes(weekdayOf(q.date)),
      dayStart: settings.dayStart,
      dayEnd: settings.dayEnd,
      slotMinutes: settings.slotMinutes,
      durationMin,
      busy,
      slots,
    };
  }

  // ==============================================================================================
  // Writes (staff)
  // ==============================================================================================

  async create(tenantId: string, actor: Actor, body: CreateBody, audit: AuditMeta, now = new Date()): Promise<AgendaAppointmentDto> {
    const professional = await this.assertProfessional(tenantId, body.professionalId, 'body.professionalId');
    const patient = body.patientId ? await this.assertPatient(tenantId, body.patientId, 'body.patientId') : null;
    const type = body.typeId ? await this.loadType(tenantId, body.typeId, { requireActive: true }) : null;
    if (body.locationId) await this.loadLocation(tenantId, body.locationId, { requireActive: true });
    const kind: AgendaAppointmentKind = (type?.kind as AgendaAppointmentKind | undefined) ?? body.kind ?? (patient ? 'consultation' : 'other');
    const startsAt = new Date(body.startsAt);
    const endsAt = body.endsAt
      ? new Date(body.endsAt)
      : new Date(startsAt.getTime() + (body.durationMin ?? type?.defaultDurationMin ?? 60) * MINUTE);
    assertTimes(startsAt, endsAt);
    const admissionAt = body.admissionAt ? new Date(body.admissionAt) : null;
    assertAdmission(admissionAt, startsAt);

    // Surgery of a patient: procedure and case from the journey module when available.
    let title = body.title ?? null;
    let caseId = patient ? (body.caseId ?? null) : null;
    if (patient && caseId) await this.assertCase(tenantId, caseId, patient.id);
    if (patient && kind === 'surgery' && (!title || !caseId)) {
      const summary = await this.journeySummary(tenantId, patient.id);
      if (summary) {
        title ??= summary.procedureName;
        caseId ??= summary.caseId;
      }
    }
    if (!title && !type && !patient) throw validation('body.title', 'Informe um título para o bloqueio');
    title ??= type?.name ?? (patient ? 'Consulta' : 'Bloqueio');

    const requiresConfirmation = type?.requiresConfirmation ?? true;
    const status: AgendaAppointmentStatus = body.status ?? (patient && requiresConfirmation ? 'pending_confirmation' : 'confirmed');
    const syncState = await this.google.initialSyncState(tenantId, professional.id);
    // Conflict check and insert in one transaction, serialised per professional (no double booking).
    const { row, conflicts } = await this.db.transaction(async (tx) => {
      await lockProfessionalSchedule(tx, tenantId, professional.id);
      const found = await this.findConflicts(tenantId, professional.id, startsAt, endsAt, undefined, tx);
      if (found.length > 0 && !body.force) throw conflictError(found);
      const [inserted] = await tx
        .insert(agendaAppointments)
        .values({
          tenantId,
          patientId: patient?.id ?? null,
          professionalId: professional.id,
          typeId: type?.id ?? null,
          kind,
          title,
          startsAt,
          endsAt,
          admissionAt,
          locationId: body.locationId ?? null,
          notes: body.notes ?? null,
          patientNotes: body.patientNotes ?? null,
          status,
          confirmedAt: status === 'confirmed' ? now : null,
          caseId,
          createdBy: actor.id,
          updatedBy: actor.id,
          syncState,
          origin: 'app',
        })
        .returning();
      return { row: inserted!, conflicts: found };
    });
    const view = await this.getView(tenantId, row.id);
    await this.ctx.audit.log({
      ...audit,
      action: 'agenda.appointment.create',
      entity: 'agenda_appointment',
      entityId: row.id,
      metadata: { kind, patientId: patient?.id ?? null, professionalId: professional.id, startsAt: startsAt.toISOString(), forced: conflicts.length > 0, conflicts: conflicts.length },
    });
    if (patient && body.notifyPatient !== false && startsAt.getTime() > now.getTime()) {
      await this.notifyPatient(tenantId, view, 'agenda.appointment.created', 'Novo agendamento');
    }
    await this.afterChange(view, 'created');
    return toStaffDto(view);
  }

  async update(tenantId: string, actor: Actor, id: string, body: UpdateBody, audit: AuditMeta, now = new Date()): Promise<AgendaAppointmentDto> {
    const current = await this.getView(tenantId, id);
    const row = current.row;
    if (row.status === 'cancelled') throw invalidStatus('Agendamento cancelado não pode ser alterado. Crie um novo agendamento.');

    const set: Partial<typeof agendaAppointments.$inferInsert> = {};
    const changed: string[] = [];

    const professionalId = body.professionalId ?? row.professionalId;
    if (body.professionalId && body.professionalId !== row.professionalId) {
      await this.assertProfessional(tenantId, body.professionalId, 'body.professionalId');
      set.professionalId = body.professionalId;
      changed.push('professionalId');
    }
    let patientId = row.patientId;
    if (body.patientId !== undefined && body.patientId !== row.patientId) {
      if (body.patientId) await this.assertPatient(tenantId, body.patientId, 'body.patientId');
      patientId = body.patientId;
      set.patientId = body.patientId;
      // The case belongs to the previous patient: never carry it over (a new one may come in the body).
      if (row.caseId) set.caseId = null;
      changed.push('patientId');
    }
    let type = current.typeName !== null && row.typeId ? { id: row.typeId, requiresConfirmation: current.requiresConfirmation, defaultDurationMin: null as number | null } : null;
    if (body.typeId !== undefined && body.typeId !== row.typeId) {
      if (body.typeId) {
        const t = await this.loadType(tenantId, body.typeId, { requireActive: true });
        type = { id: t.id, requiresConfirmation: t.requiresConfirmation, defaultDurationMin: t.defaultDurationMin };
        set.typeId = t.id;
        set.kind = t.kind;
      } else {
        type = null;
        set.typeId = null;
        if (body.kind) set.kind = body.kind;
      }
      changed.push('typeId');
    } else if (!row.typeId && body.kind && body.kind !== row.kind) {
      set.kind = body.kind;
      changed.push('kind');
    }
    if (body.locationId !== undefined && body.locationId !== row.locationId) {
      if (body.locationId) await this.loadLocation(tenantId, body.locationId, { requireActive: false });
      set.locationId = body.locationId;
      changed.push('locationId');
    }
    if (body.title !== undefined) {
      const title = body.title ?? current.typeName ?? row.title;
      if (title !== row.title) {
        set.title = title;
        changed.push('title');
      }
    }
    for (const key of ['notes', 'patientNotes'] as const) {
      if (body[key] !== undefined && body[key] !== row[key]) {
        set[key] = body[key];
        changed.push(key);
      }
    }
    if (body.caseId !== undefined && (body.caseId !== row.caseId || set.patientId !== undefined)) {
      const caseId = patientId ? body.caseId : null;
      if (caseId && patientId) await this.assertCase(tenantId, caseId, patientId);
      set.caseId = caseId;
      if (caseId !== row.caseId) changed.push('caseId');
    } else if (set.caseId === null && row.caseId) {
      changed.push('caseId');
    }

    const startsAt = body.startsAt ? new Date(body.startsAt) : row.startsAt;
    let endsAt: Date;
    if (body.endsAt) endsAt = new Date(body.endsAt);
    else if (body.durationMin) endsAt = new Date(startsAt.getTime() + body.durationMin * MINUTE);
    else if (body.startsAt) endsAt = new Date(startsAt.getTime() + (row.endsAt.getTime() - row.startsAt.getTime()));
    else endsAt = row.endsAt;
    assertTimes(startsAt, endsAt);
    const timeChanged = startsAt.getTime() !== row.startsAt.getTime() || endsAt.getTime() !== row.endsAt.getTime();
    if (timeChanged) {
      set.startsAt = startsAt;
      set.endsAt = endsAt;
      changed.push('time');
    }
    let admissionAt = row.admissionAt;
    if (body.admissionAt !== undefined) admissionAt = body.admissionAt ? new Date(body.admissionAt) : null;
    else if (timeChanged && row.admissionAt) admissionAt = new Date(row.admissionAt.getTime() + (startsAt.getTime() - row.startsAt.getTime()));
    if ((admissionAt?.getTime() ?? null) !== (row.admissionAt?.getTime() ?? null)) {
      assertAdmission(admissionAt, startsAt);
      set.admissionAt = admissionAt;
      changed.push('admissionAt');
    }

    // Status: explicit, or back to "aguardando confirmação" when the time changed after a confirmation.
    let status = row.status as AgendaAppointmentStatus;
    if (body.status && body.status !== row.status) {
      status = body.status;
    } else if (timeChanged && patientId && (type?.requiresConfirmation ?? true) && (status === 'confirmed' || status === 'reschedule_requested')) {
      status = 'pending_confirmation';
    } else if (timeChanged && status === 'reschedule_requested') {
      status = 'confirmed';
    }
    if (status !== row.status) {
      set.status = status;
      if (status === 'confirmed') set.confirmedAt = now;
      if (status === 'pending_confirmation') set.confirmedAt = null;
      changed.push('status');
    }

    if (changed.length === 0) return toStaffDto(current);
    set.updatedBy = actor.id;
    // Internal notes, patient notes and the journey link never reach the Google event.
    const affectsGoogle = changed.some((c) => c !== 'notes' && c !== 'patientNotes' && c !== 'caseId');
    if (affectsGoogle) set.syncState = row.googleEventId ? 'pending' : await this.google.initialSyncState(tenantId, professionalId);

    // The slot is checked again when it moves, changes hands, or occupies the agenda again
    // (e.g. "não compareceu" → "confirmado"); the check and the write share one transaction.
    const blocking = (st: string) => (AGENDA_BLOCKING_STATUSES as readonly string[]).includes(st);
    const occupiesAgain = !blocking(row.status) && blocking(status);
    const checkConflicts = Boolean(professionalId) && blocking(status) && (timeChanged || Boolean(set.professionalId) || occupiesAgain);
    let conflicts: AgendaConflict[] = [];
    await this.db.transaction(async (tx) => {
      if (checkConflicts && professionalId) {
        await lockProfessionalSchedule(tx, tenantId, professionalId);
        conflicts = await this.findConflicts(tenantId, professionalId, startsAt, endsAt, row.id, tx);
        if (conflicts.length > 0 && !body.force) throw conflictError(conflicts);
      }
      await tx
        .update(agendaAppointments)
        .set({ ...set, revision: bumpRevision() })
        .where(and(eq(agendaAppointments.tenantId, tenantId), eq(agendaAppointments.id, id)));
      if (timeChanged) await this.resolveOpenRequests(tx, tenantId, id, 'rescheduled', actor.id, null, now);
    });
    const view = await this.getView(tenantId, id);
    await this.ctx.audit.log({
      ...audit,
      action: 'agenda.appointment.update',
      entity: 'agenda_appointment',
      entityId: id,
      metadata: {
        changed,
        ...(timeChanged ? { from: row.startsAt.toISOString(), to: startsAt.toISOString() } : {}),
        ...(conflicts.length > 0 ? { forced: true, conflicts: conflicts.length } : {}),
      },
    });
    const patientVisible = timeChanged || changed.includes('locationId') || changed.includes('professionalId') || changed.includes('patientId');
    if (view.patient && body.notifyPatient !== false && patientVisible && view.row.startsAt.getTime() > now.getTime() && ['pending_confirmation', 'confirmed'].includes(status)) {
      await this.notifyPatient(tenantId, view, 'agenda.appointment.updated', 'Agendamento alterado');
    }
    await this.afterChange(view, 'updated', { googleRelevant: affectsGoogle });
    return toStaffDto(view);
  }

  async cancel(tenantId: string, actor: Actor, id: string, body: CancelBody, audit: AuditMeta, now = new Date()): Promise<AgendaAppointmentDto> {
    const current = await this.getView(tenantId, id);
    if (current.row.status === 'cancelled') return toStaffDto(current);
    await this.db.transaction(async (tx) => {
      await tx
        .update(agendaAppointments)
        .set({
          status: 'cancelled',
          cancelledAt: now,
          cancelledBy: actor.id,
          cancelReason: body.reason ?? null,
          updatedBy: actor.id,
          revision: bumpRevision(),
          syncState: current.row.googleEventId ? 'pending' : current.row.syncState,
        })
        .where(and(eq(agendaAppointments.tenantId, tenantId), eq(agendaAppointments.id, id)));
      await this.resolveOpenRequests(tx, tenantId, id, 'cancelled', actor.id, body.reason ?? null, now);
    });
    const view = await this.getView(tenantId, id);
    await this.ctx.audit.log({
      ...audit,
      action: 'agenda.appointment.cancel',
      entity: 'agenda_appointment',
      entityId: id,
      metadata: { reason: body.reason ?? null, startsAt: current.row.startsAt.toISOString(), patientId: current.row.patientId },
    });
    if (view.patient && body.notifyPatient !== false && current.row.startsAt.getTime() > now.getTime()) {
      await this.notifyPatient(tenantId, view, 'agenda.appointment.cancelled', 'Agendamento cancelado');
    }
    await this.afterChange(view, 'cancelled');
    return toStaffDto(view);
  }

  /** "Enviar lembrete": `app` = notification + push (+ chat message); `whatsapp` = only logs and returns the wa.me link. */
  async remind(tenantId: string, actor: Actor, id: string, via: 'app' | 'whatsapp', audit: AuditMeta, now = new Date()): Promise<AgendaRemindResponse> {
    const view = await this.getView(tenantId, id);
    if (!view.patient) throw invalidStatus('Bloqueios não têm paciente para lembrar.');
    if (view.row.status === 'cancelled') throw invalidStatus('Agendamento cancelado.');
    if (view.row.endsAt.getTime() <= now.getTime()) throw invalidStatus('Este agendamento já passou.');
    const text = await this.reminderText(tenantId, view, now);
    let notified = false;
    let chatMessageId: string | null = null;
    if (via === 'app') {
      const delivered = await this.sendReminder(tenantId, view, text, now, { senderId: actor.id });
      notified = delivered.notified;
      chatMessageId = delivered.chatMessageId;
    }
    await this.db
      .update(agendaAppointments)
      .set({ lastReminderAt: now })
      .where(and(eq(agendaAppointments.tenantId, tenantId), eq(agendaAppointments.id, id)));
    await this.ctx.audit.log({
      ...audit,
      action: 'agenda.appointment.remind',
      entity: 'agenda_appointment',
      entityId: id,
      metadata: { via, chat: chatMessageId !== null },
    });
    this.ctx.realtime.toStaff(tenantId, AGENDA_SOCKET_EVENTS.appointment, this.socketPayload(view.row, 'updated', false));
    return { via, text, whatsappUrl: whatsappUrl(view.patient.phone, text), notified, chatMessageId, remindedAt: now.toISOString() };
  }

  // ==============================================================================================
  // Patient
  // ==============================================================================================

  async myAppointments(tenantId: string, patientId: string, now = new Date()): Promise<AgendaPatientAppointmentsResponse> {
    const settings = await this.settings(tenantId);
    const a = agendaAppointments;
    const upcoming = await loadAppointmentViews(this.db, tenantId, and(eq(a.patientId, patientId), ne(a.status, 'cancelled'), gt(a.endsAt, now)));
    const recent = await loadAppointmentViews(
      this.db,
      tenantId,
      and(eq(a.patientId, patientId), notInArray(a.status, ['cancelled']), lte(a.endsAt, now), gt(a.endsAt, new Date(now.getTime() - AGENDA_PATIENT_RECENT_DAYS * DAY))),
      { orderBy: 'desc', limit: 20 },
    );
    const opts = { now, patientCanReschedule: settings.patientCanReschedule };
    return { upcoming: upcoming.map((v) => toPatientDto(v, opts)), recent: recent.map((v) => toPatientDto(v, opts)) };
  }

  private async patientView(tenantId: string, patientId: string, id: string): Promise<AppointmentView> {
    const view = await loadAppointmentView(this.db, tenantId, id);
    if (!view || view.row.patientId !== patientId) throw Errors.notFound('Agendamento não encontrado.');
    return view;
  }

  async patientDto(tenantId: string, view: AppointmentView, now = new Date()): Promise<AgendaPatientAppointmentDto> {
    const settings = await this.settings(tenantId);
    return toPatientDto(view, { now, patientCanReschedule: settings.patientCanReschedule });
  }

  /**
   * Patient confirms her presence. `opts.via = 'whatsapp'`: the tap came from a WhatsApp template
   * button — the chat gets a short acknowledgement that goes back through the conversation channel.
   */
  async confirm(tenantId: string, patient: Actor, id: string, audit: AuditMeta, now = new Date(), opts: PatientActionOptions = {}): Promise<AgendaPatientAppointmentDto> {
    const current = await this.patientView(tenantId, patient.id, id);
    const status = current.row.status as AgendaAppointmentStatus;
    if (status === 'confirmed') return this.patientDto(tenantId, current, now);
    if (status !== 'pending_confirmation' && status !== 'reschedule_requested') throw invalidStatus('Este agendamento não pode mais ser confirmado.');
    if (current.row.startsAt.getTime() <= now.getTime()) throw invalidStatus('Este agendamento já passou.');
    await this.db.transaction(async (tx) => {
      await tx
        .update(agendaAppointments)
        .set({ status: 'confirmed', confirmedAt: now, revision: bumpRevision(), syncState: current.row.googleEventId ? 'pending' : current.row.syncState })
        .where(and(eq(agendaAppointments.tenantId, tenantId), eq(agendaAppointments.id, id)));
      await this.resolveOpenRequests(tx, tenantId, id, 'kept', patient.id, 'Paciente confirmou o horário.', now);
    });
    const view = await this.getView(tenantId, id);
    await this.ctx.audit.log({
      ...audit,
      action: 'agenda.appointment.confirm',
      entity: 'agenda_appointment',
      entityId: id,
      metadata: { startsAt: view.row.startsAt.toISOString(), ...(opts.via ? { via: opts.via } : {}) },
    });
    if (opts.via) {
      const chat = this.ctx.services.get('chat');
      if (chat && (await this.ctx.modules.isEnabled(tenantId, 'chat'))) {
        const { timezone } = await tenantInfo(this.db, tenantId);
        const body = `Presença confirmada: ${viewLabel(view)} — ${whenAndWhere(view.row.startsAt, timezone, view.location?.name ?? null)}. Obrigado!`;
        // Acknowledgement of her own tap: no bell/push and no unread badge, but back on the external channel.
        await this.safely('confirm chat', () =>
          chat.postMessage(tenantId, { patientId: patient.id, body, senderType: 'system', notify: false, external: true, readByPatient: true }),
        );
      }
    }
    await this.afterChange(view, 'confirmed');
    return this.patientDto(tenantId, view, now);
  }

  async requestReschedule(
    tenantId: string,
    patient: Actor,
    id: string,
    body: RescheduleBody,
    audit: AuditMeta,
    now = new Date(),
    opts: PatientActionOptions = {},
  ): Promise<AgendaPatientAppointmentDto> {
    const settings = await this.settings(tenantId);
    if (!settings.patientCanReschedule) {
      throw new AppError(403, AGENDA_ERROR_CODES.rescheduleDisabled, 'A clínica não permite remarcar pelo app. Fale com a equipe.');
    }
    const current = await this.patientView(tenantId, patient.id, id);
    const status = current.row.status as AgendaAppointmentStatus;
    if (!['pending_confirmation', 'confirmed', 'reschedule_requested'].includes(status)) throw invalidStatus('Este agendamento não pode ser remarcado pelo app.');
    if (current.row.startsAt.getTime() <= now.getTime()) throw invalidStatus('Este agendamento já passou.');

    let requestId: string;
    await this.db.transaction(async (tx) => {
      // Row lock: two simultaneous requests for the same appointment update one open request
      // instead of racing on the "one open request per appointment" unique index.
      await tx
        .select({ id: agendaAppointments.id })
        .from(agendaAppointments)
        .where(and(eq(agendaAppointments.tenantId, tenantId), eq(agendaAppointments.id, id)))
        .for('update');
      const [open] = await tx
        .select({ id: agendaRescheduleRequests.id })
        .from(agendaRescheduleRequests)
        .where(and(eq(agendaRescheduleRequests.tenantId, tenantId), eq(agendaRescheduleRequests.appointmentId, id), eq(agendaRescheduleRequests.status, 'open')))
        .limit(1);
      if (open) {
        await tx
          .update(agendaRescheduleRequests)
          .set({ message: body.message, preferredPeriods: body.preferredPeriods ?? null })
          .where(and(eq(agendaRescheduleRequests.tenantId, tenantId), eq(agendaRescheduleRequests.id, open.id)));
        requestId = open.id;
      } else {
        const [created] = await tx
          .insert(agendaRescheduleRequests)
          .values({ tenantId, appointmentId: id, patientId: patient.id, message: body.message, preferredPeriods: body.preferredPeriods ?? null })
          .returning({ id: agendaRescheduleRequests.id });
        requestId = created!.id;
      }
      if (status !== 'reschedule_requested') {
        await tx
          .update(agendaAppointments)
          .set({ status: 'reschedule_requested', revision: bumpRevision(), syncState: current.row.googleEventId ? 'pending' : current.row.syncState })
          .where(and(eq(agendaAppointments.tenantId, tenantId), eq(agendaAppointments.id, id)));
      }
    });
    const view = await this.getView(tenantId, id);
    await this.ctx.audit.log({
      ...audit,
      action: 'agenda.reschedule.request',
      entity: 'agenda_appointment',
      entityId: id,
      metadata: { requestId: requestId!, preferredPeriods: body.preferredPeriods ?? null, ...(opts.via ? { via: opts.via } : {}) },
    });

    const { timezone } = await tenantInfo(this.db, tenantId);
    const label = viewLabel(view);
    const when = whenAndWhere(view.row.startsAt, timezone, null);
    await this.safely('reschedule notify', () =>
      this.ctx.notify.notify({
        tenantId,
        roles: ['admin', 'staff'],
        userIds: view.row.professionalId ? [view.row.professionalId] : [],
        type: 'agenda.reschedule.requested',
        title: 'Pedido de remarcação',
        body: `${patient.name} pediu para remarcar ${label} (${when}).`,
        vars: { patient: patient.name, appointment: label, when },
        url: `${AGENDA_URLS.staff}?appointment=${id}`,
        data: { appointmentId: id, requestId: requestId!, patientId: patient.id },
        tag: `agenda-reschedule-${id}`,
      }),
    );
    const chat = this.ctx.services.get('chat');
    if (chat && (await this.ctx.modules.isEnabled(tenantId, 'chat'))) {
      const lines = [
        `Pedido de remarcação: ${label} — ${when}.`,
        `Mensagem: ${body.message}`,
        ...(body.preferredPeriods ? [`Períodos preferidos: ${body.preferredPeriods}`] : []),
        'A equipe vai responder por aqui.',
      ];
      // Echo of the patient's own request: no bell/push (the team was notified above) and no unread badge for her.
      // From an external channel (WhatsApp button), the echo also goes back there.
      await this.safely('reschedule chat', () =>
        chat.postMessage(tenantId, {
          patientId: patient.id,
          body: lines.join('\n'),
          senderType: 'system',
          notify: false,
          readByPatient: true,
          ...(opts.via ? { external: true } : {}),
        }),
      );
    }
    const payload: AgendaRescheduleSocketPayload = { requestId: requestId!, appointmentId: id, status: 'open' };
    this.ctx.realtime.toStaff(tenantId, AGENDA_SOCKET_EVENTS.rescheduleRequest, payload);
    await this.afterChange(view, 'reschedule_requested');
    return this.patientDto(tenantId, view, now);
  }

  async ics(tenantId: string, patientId: string, id: string): Promise<{ filename: string; body: string }> {
    const view = await this.patientView(tenantId, patientId, id);
    return this.buildIcsFor(tenantId, view);
  }

  async buildIcsFor(tenantId: string, view: AppointmentView): Promise<{ filename: string; body: string }> {
    const info = await tenantInfo(this.db, tenantId);
    const settings = await this.settings(tenantId);
    const r = view.row;
    const label = viewLabel(view);
    const details: string[] = [];
    if (view.professional) details.push(`Profissional: ${view.professional.name}`);
    if (r.admissionAt) details.push(`Internação: ${formatTimeOf(r.admissionAt, info.timezone)}`);
    if (r.patientNotes) details.push(r.patientNotes);
    const status = r.status === 'cancelled' ? 'CANCELLED' : r.status === 'pending_confirmation' ? 'TENTATIVE' : 'CONFIRMED';
    const body = buildIcs({
      uid: `${r.id}@${info.slug}.jornada`,
      start: r.startsAt,
      end: r.endsAt,
      summary: `${label} · ${info.name}`,
      description: details.join('\n') || null,
      location: view.location ? [view.location.name, view.location.address].filter(Boolean).join(', ') : null,
      status,
      sequence: r.revision,
      updatedAt: r.updatedAt,
      createdAt: r.createdAt,
      calendarName: info.name,
      alarmsMinutesBefore: settings.reminderHoursBefore.slice(0, 2).map((h) => h * 60),
    });
    const date = localDateKey(r.startsAt, info.timezone);
    return { filename: `agendamento-${date}.ics`, body };
  }

  // ==============================================================================================
  // Reschedule requests (staff)
  // ==============================================================================================

  /** Open requests oldest first (queue); resolved by resolution date and "all" newest first. Max 200. */
  async listRescheduleRequests(tenantId: string, status: 'open' | 'resolved' | 'all', opts: { id?: string } = {}): Promise<AgendaRescheduleRequestDto[]> {
    const r = agendaRescheduleRequests;
    const conds: SQL[] = [eq(r.tenantId, tenantId)];
    if (status !== 'all') conds.push(eq(r.status, status));
    if (opts.id) conds.push(eq(r.id, opts.id));
    const rows = await this.db
      .select({ req: r, resolverName: users.name })
      .from(r)
      .leftJoin(users, and(eq(users.id, r.resolvedBy), eq(users.tenantId, r.tenantId)))
      .where(and(...conds))
      .orderBy(status === 'resolved' ? sql`${r.resolvedAt} desc nulls last` : status === 'open' ? asc(r.createdAt) : desc(r.createdAt))
      .limit(200);
    if (rows.length === 0) return [];
    const views = await loadAppointmentViews(this.db, tenantId, inArray(agendaAppointments.id, [...new Set(rows.map((x) => x.req.appointmentId))]));
    const byId = new Map(views.map((v) => [v.row.id, v]));
    const out: AgendaRescheduleRequestDto[] = [];
    for (const { req, resolverName } of rows) {
      const v = byId.get(req.appointmentId);
      if (!v || !v.patient) continue;
      out.push({
        id: req.id,
        status: req.status as 'open' | 'resolved',
        message: req.message,
        preferredPeriods: req.preferredPeriods,
        createdAt: req.createdAt.toISOString(),
        resolvedAt: iso(req.resolvedAt),
        resolution: (req.resolution as AgendaRescheduleResolution | null) ?? null,
        resolutionNote: req.resolutionNote,
        resolvedBy: req.resolvedBy && resolverName ? { id: req.resolvedBy, name: resolverName } : null,
        patient: v.patient,
        appointment: {
          id: v.row.id,
          kind: v.row.kind as AgendaAppointmentKind,
          label: viewLabel(v),
          status: v.row.status as AgendaAppointmentStatus,
          startsAt: v.row.startsAt.toISOString(),
          endsAt: v.row.endsAt.toISOString(),
          professional: v.professional ? professionalRef(v.professional) : null,
        },
      });
    }
    return out;
  }

  async resolveReschedule(tenantId: string, actor: Actor, requestId: string, body: ResolveBody, audit: AuditMeta, now = new Date()): Promise<AgendaRescheduleRequestDto> {
    const [req] = await this.db
      .select()
      .from(agendaRescheduleRequests)
      .where(and(eq(agendaRescheduleRequests.tenantId, tenantId), eq(agendaRescheduleRequests.id, requestId)))
      .limit(1);
    if (!req) throw Errors.notFound('Pedido de remarcação não encontrado.');
    if (req.status !== 'open') throw invalidStatus('Este pedido já foi resolvido.');
    const view = await this.getView(tenantId, req.appointmentId);

    if (body.resolution === 'cancelled') {
      await this.cancel(tenantId, actor, req.appointmentId, { reason: body.note ?? 'Remarcação solicitada pela paciente', notifyPatient: true }, audit, now);
      await this.db
        .update(agendaRescheduleRequests)
        .set({ resolutionNote: body.note ?? null })
        .where(and(eq(agendaRescheduleRequests.tenantId, tenantId), eq(agendaRescheduleRequests.id, requestId)));
    } else {
      let nextStatus: AgendaAppointmentStatus | null = null;
      if (view.row.status === 'reschedule_requested') {
        nextStatus =
          body.resolution === 'kept'
            ? view.row.confirmedAt
              ? 'confirmed'
              : 'pending_confirmation'
            : view.requiresConfirmation
              ? 'pending_confirmation'
              : 'confirmed';
      }
      await this.db.transaction(async (tx) => {
        const resolved = await this.resolveOpenRequests(tx, tenantId, req.appointmentId, body.resolution, actor.id, body.note ?? null, now);
        // Someone else resolved it between the read above and this write.
        if (resolved === 0) throw invalidStatus('Este pedido já foi resolvido.');
        if (nextStatus) {
          await tx
            .update(agendaAppointments)
            .set({ status: nextStatus, updatedBy: actor.id, revision: bumpRevision(), syncState: view.row.googleEventId ? 'pending' : view.row.syncState })
            .where(and(eq(agendaAppointments.tenantId, tenantId), eq(agendaAppointments.id, req.appointmentId)));
        }
      });
      const fresh = await this.getView(tenantId, req.appointmentId);
      if (fresh.patient && body.resolution === 'kept') {
        const { timezone } = await tenantInfo(this.db, tenantId);
        await this.safely('reschedule kept notify', () =>
          this.ctx.notify.notify({
            tenantId,
            userIds: [fresh.patient!.id],
            type: 'agenda.reschedule.kept',
            title: 'Horário mantido',
            body: `${viewLabel(fresh)}: ${whenAndWhere(fresh.row.startsAt, timezone, fresh.location?.name ?? null)}.${body.note ? ` ${body.note}` : ''}`,
            vars: {
              appointment: viewLabel(fresh),
              when: whenAndWhere(fresh.row.startsAt, timezone, fresh.location?.name ?? null),
              note: body.note ? ` ${body.note}` : '',
            },
            url: AGENDA_URLS.patient,
            data: { appointmentId: fresh.row.id },
            tag: `agenda-appointment-${fresh.row.id}`,
          }),
        );
      }
      if (nextStatus) await this.afterChange(fresh, 'updated');
    }
    await this.ctx.audit.log({
      ...audit,
      action: 'agenda.reschedule.resolve',
      entity: 'agenda_reschedule_request',
      entityId: requestId,
      metadata: { appointmentId: req.appointmentId, resolution: body.resolution },
    });
    const payload: AgendaRescheduleSocketPayload = { requestId, appointmentId: req.appointmentId, status: 'resolved' };
    this.ctx.realtime.toStaff(tenantId, AGENDA_SOCKET_EVENTS.rescheduleRequest, payload);
    const [dto] = await this.listRescheduleRequests(tenantId, 'all', { id: requestId });
    if (!dto) throw Errors.notFound('Pedido de remarcação não encontrado.');
    return dto;
  }

  /** Resolves the open request of the appointment (if any); returns how many were resolved (0 or 1). */
  private async resolveOpenRequests(
    tx: Pick<ModuleContext['db'], 'update'>,
    tenantId: string,
    appointmentId: string,
    resolution: AgendaRescheduleResolution,
    resolvedBy: string | null,
    note: string | null,
    now: Date,
  ): Promise<number> {
    const rows = await tx
      .update(agendaRescheduleRequests)
      .set({ status: 'resolved', resolution, resolutionNote: note, resolvedBy, resolvedAt: now })
      .where(and(eq(agendaRescheduleRequests.tenantId, tenantId), eq(agendaRescheduleRequests.appointmentId, appointmentId), eq(agendaRescheduleRequests.status, 'open')))
      .returning({ id: agendaRescheduleRequests.id });
    return rows.length;
  }

  // ==============================================================================================
  // Reminders (job)
  // ==============================================================================================

  /**
   * Automatic reminders for one tenant: for every `reminderHoursBefore` value, appointments whose
   * reminder moment (start − h) has passed — and was after the creation — get one reminder per
   * start time (log table; a reschedule re-arms them). When several moments passed at once only the
   * latest is sent.
   */
  /** Cron `agenda.reminders`: every tenant with the module enabled (failures isolated per tenant). */
  async runRemindersForAllTenants(now = new Date()): Promise<number> {
    let sent = 0;
    for (const tenantId of await this.ctx.modules.enabledTenants('agenda')) {
      try {
        sent += await this.runReminders(tenantId, now);
      } catch (err) {
        this.ctx.logger.error({ err, tenantId }, 'agenda reminders failed for tenant');
      }
    }
    return sent;
  }

  async runReminders(tenantId: string, now = new Date()): Promise<number> {
    if (!(await this.ctx.modules.isEnabled(tenantId, 'agenda'))) return 0;
    const settings = await this.settings(tenantId);
    const hours = [...settings.reminderHoursBefore].sort((x, y) => x - y);
    if (hours.length === 0) return 0;
    const maxH = hours[hours.length - 1]!;
    const a = agendaAppointments;
    const candidates = await loadAppointmentViews(
      this.db,
      tenantId,
      and(
        sql`${a.patientId} is not null`,
        inArray(a.status, ['pending_confirmation', 'confirmed']),
        gt(a.startsAt, now),
        lte(a.startsAt, new Date(now.getTime() + maxH * 3600_000)),
      ),
    );
    let sent = 0;
    for (const view of candidates) {
      const r = view.row;
      const due = hours.filter((h) => {
        const moment = r.startsAt.getTime() - h * 3600_000;
        return moment <= now.getTime() && moment >= r.createdAt.getTime();
      });
      if (due.length === 0) continue;
      const latest = due[0]!;
      const inserted = await this.db
        .insert(agendaReminderLog)
        .values({ tenantId, appointmentId: r.id, hoursBefore: latest, startsAt: r.startsAt })
        .onConflictDoNothing()
        .returning({ id: agendaReminderLog.id });
      if (inserted.length === 0) continue; // already sent (or another worker got it)
      const others = due.slice(1);
      if (others.length > 0) {
        await this.db
          .insert(agendaReminderLog)
          .values(others.map((h) => ({ tenantId, appointmentId: r.id, hoursBefore: h, startsAt: r.startsAt })))
          .onConflictDoNothing();
      }
      try {
        const text = await this.reminderText(tenantId, view, now);
        await this.sendReminder(tenantId, view, text, now, { senderId: null });
        await this.db.update(a).set({ lastReminderAt: now }).where(and(eq(a.tenantId, tenantId), eq(a.id, r.id)));
        await this.ctx.audit.log({
          tenantId,
          actorType: 'system',
          actorId: null,
          action: 'agenda.appointment.remind',
          entity: 'agenda_appointment',
          entityId: r.id,
          metadata: { via: 'auto', hoursBefore: latest },
        });
        sent++;
      } catch (err) {
        this.ctx.logger.error({ err, appointmentId: r.id }, 'agenda reminder failed');
      }
    }
    return sent;
  }

  private async sendReminder(
    tenantId: string,
    view: AppointmentView,
    text: string,
    now: Date,
    opts: { senderId: string | null },
  ): Promise<{ notified: boolean; chatMessageId: string | null }> {
    const patient = view.patient!;
    const { timezone } = await tenantInfo(this.db, tenantId);
    const pending = view.row.status === 'pending_confirmation';
    const label = viewLabel(view);
    const day = reminderDayWord(view.row.startsAt, now, timezone);
    const result = await this.ctx.notify.notify({
      tenantId,
      userIds: [patient.id],
      type: 'agenda.reminder',
      title: `Lembrete: ${label}`,
      body: `${day}${whenAndWhere(view.row.startsAt, timezone, view.location?.name ?? null)}.${pending ? ' Toque para confirmar sua presença.' : ''}`,
      vars: { appointment: label, day, when: whenAndWhere(view.row.startsAt, timezone, view.location?.name ?? null), hint: pending ? ' Toque para confirmar sua presença.' : '' },
      url: AGENDA_URLS.patient,
      data: { appointmentId: view.row.id, pendingConfirmation: pending },
      tag: `agenda-reminder-${view.row.id}`,
    });
    let chatMessageId: string | null = null;
    const chat = this.ctx.services.get('chat');
    if (chat && (await this.ctx.modules.isEnabled(tenantId, 'chat'))) {
      try {
        // The reminder notification above is the alert; the chat copy must not create a second one.
        const posted = await chat.postMessage(tenantId, {
          patientId: patient.id,
          body: text,
          notify: false,
          ...(opts.senderId ? { senderType: 'staff' as const, senderId: opts.senderId } : { senderType: 'system' as const }),
        });
        chatMessageId = posted.messageId;
      } catch (err) {
        this.ctx.logger.warn({ err, appointmentId: view.row.id }, 'agenda reminder: chat message failed');
      }
    }
    // External channels (e.g. a WhatsApp template with “Confirmar presença” / “Preciso remarcar”).
    await this.ctx.events.emit('agenda.reminder.sent', {
      tenantId,
      appointmentId: view.row.id,
      patientId: patient.id,
      startsAt: view.row.startsAt.toISOString(),
      endsAt: view.row.endsAt.toISOString(),
      locationName: view.location?.name ?? null,
      needsConfirmation: pending,
      manual: opts.senderId !== null,
      chatMessageId,
    });
    return { notified: result.userIds.length > 0, chatMessageId };
  }

  async reminderText(tenantId: string, view: AppointmentView, now = new Date()): Promise<string> {
    const info = await tenantInfo(this.db, tenantId);
    const input = {
      patientName: view.patient?.name ?? '',
      clinicName: info.name,
      label: viewLabel(view),
      kind: view.row.kind,
      startsAt: view.row.startsAt,
      admissionAt: view.row.admissionAt,
      locationName: view.location?.name ?? null,
      needsConfirmation: view.row.status === 'pending_confirmation',
      now,
      timeZone: info.timezone,
    };
    const theme = await loadTenantTheme(this.db, tenantId);
    return themeCopy(theme, 'agenda.reminder.text', defaultReminderText(input), reminderVars(input));
  }

  // ==============================================================================================
  // Changes coming from Google Calendar (inbound sync)
  // ==============================================================================================

  /** The event of an appointment moved in Google → new times (admission shifts along), event emitted. */
  async applyGoogleMove(tenantId: string, row: AgendaAppointmentRow, startsAt: Date, endsAt: Date, etag: string, now = new Date()): Promise<void> {
    const view = await this.getView(tenantId, row.id);
    const delta = startsAt.getTime() - row.startsAt.getTime();
    let status = row.status as AgendaAppointmentStatus;
    if (row.patientId && view.requiresConfirmation && (status === 'confirmed' || status === 'reschedule_requested')) status = 'pending_confirmation';
    // The new times came from Google. Something still has to go back when the status changed
    // (title/description/tentative) or a local edit was waiting to be pushed (the patch then carries
    // Google's times plus the local fields — Google wins on time, the app on everything else).
    const statusChanged = status !== row.status;
    const needsPush = statusChanged || row.syncState === 'pending' || row.syncState === 'error';
    await this.db.transaction(async (tx) => {
      await tx
        .update(agendaAppointments)
        .set({
          startsAt,
          endsAt,
          admissionAt: row.admissionAt ? new Date(row.admissionAt.getTime() + delta) : null,
          status,
          confirmedAt: status === 'pending_confirmation' ? null : row.confirmedAt,
          googleEtag: etag,
          googleSyncedAt: now,
          syncState: needsPush ? 'pending' : 'synced',
          syncError: null,
          syncAttempts: 0,
          syncNextAt: null,
          revision: bumpRevision(),
        })
        .where(and(eq(agendaAppointments.tenantId, tenantId), eq(agendaAppointments.id, row.id)));
      await this.resolveOpenRequests(tx, tenantId, row.id, 'rescheduled', null, 'Horário alterado no Google Agenda.', now);
    });
    const fresh = await this.getView(tenantId, row.id);
    await this.ctx.audit.log({
      tenantId,
      actorType: 'system',
      actorId: null,
      action: 'agenda.appointment.update',
      entity: 'agenda_appointment',
      entityId: row.id,
      metadata: { fromGoogle: true, changed: ['time'], from: row.startsAt.toISOString(), to: startsAt.toISOString() },
    });
    if (fresh.patient && startsAt.getTime() > now.getTime()) {
      await this.notifyPatient(tenantId, fresh, 'agenda.appointment.updated', 'Agendamento alterado');
    }
    await this.afterChange(fresh, 'updated', { fromGoogle: true });
    if (needsPush) await this.google.enqueuePush(tenantId, row.id);
  }

  /** The event of an appointment was deleted in Google → appointment cancelled (audited, staff notified). */
  async applyGoogleCancel(tenantId: string, row: AgendaAppointmentRow, now = new Date()): Promise<void> {
    await this.db.transaction(async (tx) => {
      await tx
        .update(agendaAppointments)
        .set({
          status: 'cancelled',
          cancelledAt: now,
          cancelledBy: null,
          cancelReason: 'Cancelado no Google Agenda',
          googleEventId: null,
          googleCalendarId: null,
          googleEtag: null,
          googleSyncedAt: now,
          syncState: 'synced',
          syncError: null,
          revision: bumpRevision(),
        })
        .where(and(eq(agendaAppointments.tenantId, tenantId), eq(agendaAppointments.id, row.id)));
      await this.resolveOpenRequests(tx, tenantId, row.id, 'cancelled', null, 'Cancelado no Google Agenda.', now);
    });
    const view = await this.getView(tenantId, row.id);
    await this.ctx.audit.log({
      tenantId,
      actorType: 'system',
      actorId: null,
      action: 'agenda.appointment.cancel',
      entity: 'agenda_appointment',
      entityId: row.id,
      metadata: { fromGoogle: true, startsAt: row.startsAt.toISOString(), patientId: row.patientId },
    });
    if (row.startsAt.getTime() > now.getTime()) {
      const { timezone } = await tenantInfo(this.db, tenantId);
      await this.safely('google cancel notify', () =>
        this.ctx.notify.notify({
          tenantId,
          roles: ['admin', 'staff'],
          userIds: row.professionalId ? [row.professionalId] : [],
          type: 'agenda.appointment.cancelled_in_google',
          title: 'Agendamento cancelado no Google Agenda',
          body: `${viewLabel(view)}${view.patient ? ` · ${view.patient.name}` : ''} (${whenAndWhere(row.startsAt, timezone, null)}) foi removido do Google Agenda e cancelado no app.`,
          vars: { appointment: viewLabel(view), patient: view.patient?.name ?? '', when: whenAndWhere(row.startsAt, timezone, null) },
          url: `${AGENDA_URLS.staff}?appointment=${row.id}`,
          data: { appointmentId: row.id },
        }),
      );
    }
    await this.afterChange(view, 'cancelled', { fromGoogle: true });
  }

  // ==============================================================================================
  // Side effects
  // ==============================================================================================

  socketPayload(row: AgendaAppointmentRow, change: AppointmentChange, fromGoogle: boolean): AgendaAppointmentSocketPayload {
    return {
      appointmentId: row.id,
      change,
      status: row.status as AgendaAppointmentStatus,
      startsAt: row.startsAt.toISOString(),
      professionalId: row.professionalId,
      patientId: row.patientId,
      fromGoogle,
    };
  }

  /**
   * After every change: domain event `agenda.appointment.changed` (journey listens), realtime to the
   * staff room and to the patient, and the Google push (not for changes that came from Google).
   */
  async afterChange(view: AppointmentView, change: AppointmentChange, opts: { fromGoogle?: boolean; googleRelevant?: boolean } = {}): Promise<void> {
    const r = view.row;
    const tenantId = r.tenantId;
    const fromGoogle = opts.fromGoogle ?? false;
    await this.ctx.events.emit('agenda.appointment.changed', {
      tenantId,
      appointmentId: r.id,
      change: change === 'created' ? 'created' : change === 'cancelled' ? 'cancelled' : 'updated',
      fromGoogle,
      patientId: r.patientId,
      kind: r.kind as AgendaAppointmentKind,
      status: r.status as AgendaAppointmentStatus,
      startsAt: r.startsAt.toISOString(),
      endsAt: r.endsAt.toISOString(),
      admissionAt: iso(r.admissionAt),
      locationName: view.location?.name ?? null,
      professionalId: r.professionalId,
      caseId: r.caseId,
    });
    const payload = this.socketPayload(r, change, fromGoogle);
    this.ctx.realtime.toStaff(tenantId, AGENDA_SOCKET_EVENTS.appointment, payload);
    if (r.patientId) this.ctx.realtime.toUser(tenantId, r.patientId, AGENDA_SOCKET_EVENTS.appointment, payload);
    if (!fromGoogle && opts.googleRelevant !== false) await this.google.enqueuePush(tenantId, r.id);
  }

  private async notifyPatient(tenantId: string, view: AppointmentView, type: string, title: string): Promise<void> {
    if (!view.patient) return;
    const { timezone } = await tenantInfo(this.db, tenantId);
    const label = viewLabel(view);
    const when = whenAndWhere(view.row.startsAt, timezone, view.location?.name ?? null);
    const suffix =
      type === 'agenda.appointment.cancelled'
        ? ' Fale com a equipe se precisar de um novo horário.'
        : view.row.status === 'pending_confirmation'
          ? ' Confirme sua presença no app.'
          : '';
    await this.safely(type, () =>
      this.ctx.notify.notify({
        tenantId,
        userIds: [view.patient!.id],
        type,
        title,
        body: `${label} — ${when}.${suffix}`,
        vars: { appointment: label, when, hint: suffix },
        url: AGENDA_URLS.patient,
        data: { appointmentId: view.row.id },
        tag: `agenda-appointment-${view.row.id}`,
      }),
    );
  }

  private async safely(what: string, fn: () => Promise<unknown>): Promise<void> {
    try {
      await fn();
    } catch (err) {
      this.ctx.logger.error({ err, what }, 'agenda side effect failed');
    }
  }

  /** `caseId` must be a journey case of this tenant and of this patient (SEC-11). */
  private async assertCase(tenantId: string, caseId: string, patientId: string): Promise<void> {
    const journey = this.ctx.services.get('journey');
    const ok = journey ? await journey.caseBelongsToPatient(tenantId, caseId, patientId) : false;
    if (!ok) {
      throw new AppError(400, AGENDA_ERROR_CODES.invalidCase, 'A jornada informada não pertence a este paciente.', [
        { path: 'body.caseId', message: 'Jornada inválida para este paciente' },
      ]);
    }
  }

  private async journeySummary(tenantId: string, patientId: string) {
    const journey = this.ctx.services.get('journey');
    if (!journey || !(await this.ctx.modules.isEnabled(tenantId, 'journey'))) return null;
    try {
      return await journey.getPatientSummary(tenantId, patientId);
    } catch (err) {
      this.ctx.logger.warn({ err }, 'journey summary unavailable');
      return null;
    }
  }

  // ==============================================================================================
  // Validation helpers
  // ==============================================================================================

  async assertProfessional(tenantId: string, userId: string, path: string) {
    const [u] = await tenantUsers(this.db, tenantId, [userId]);
    if (!u || !isStaffRole(u.role) || !u.isProfessional || u.status === 'disabled') {
      throw validation(path, 'Profissional não encontrado nesta clínica.');
    }
    return u;
  }

  async assertPatient(tenantId: string, userId: string, path: string) {
    const [u] = await tenantUsers(this.db, tenantId, [userId]);
    if (!u || u.role !== 'patient') {
      if (path.startsWith('params.')) throw Errors.notFound('Paciente não encontrado.');
      throw validation(path, 'Paciente não encontrado nesta clínica.');
    }
    if (u.status === 'disabled' && !path.startsWith('params.')) throw validation(path, 'Paciente desativado.');
    return u;
  }

  async loadType(tenantId: string, id: string, opts: { requireActive: boolean }) {
    const [t] = await this.db
      .select()
      .from(agendaAppointmentTypes)
      .where(and(eq(agendaAppointmentTypes.tenantId, tenantId), eq(agendaAppointmentTypes.id, id)))
      .limit(1);
    if (!t || (opts.requireActive && !t.active)) throw validation('body.typeId', 'Tipo de agendamento inválido.');
    return t;
  }

  async loadLocation(tenantId: string, id: string, opts: { requireActive: boolean }) {
    const [l] = await this.db
      .select()
      .from(agendaLocations)
      .where(and(eq(agendaLocations.tenantId, tenantId), eq(agendaLocations.id, id)))
      .limit(1);
    if (!l || (opts.requireActive && !l.active)) throw validation('body.locationId', 'Local inválido.');
    return l;
  }

  /** Label helpers re-exported for routes/tests. */
  label(view: AppointmentView): string {
    return appointmentLabel(viewTypeName(view), view.row.title);
  }

  firstName(name: string): string {
    return firstName(name);
  }
}

// ------------------------------------------------------------------------------------------------

function assertRange(from: Date, to: Date): void {
  if (!(to.getTime() > from.getTime())) throw validation('querystring.to', 'O fim do período deve ser depois do início.');
  if (to.getTime() - from.getTime() > AGENDA_MAX_RANGE_DAYS * DAY) {
    throw validation('querystring.to', `Período máximo de ${AGENDA_MAX_RANGE_DAYS} dias.`);
  }
}

function assertTimes(startsAt: Date, endsAt: Date): void {
  if (!(endsAt.getTime() > startsAt.getTime())) throw validation('body.endsAt', 'O fim deve ser depois do início.');
  if (minutesBetween(startsAt, endsAt) > AGENDA_MAX_DURATION_MIN) throw validation('body.endsAt', 'Duração máxima de 24 horas.');
}

function assertAdmission(admissionAt: Date | null, startsAt: Date): void {
  if (!admissionAt) return;
  if (admissionAt.getTime() > startsAt.getTime()) throw validation('body.admissionAt', 'A internação deve ser antes do início.');
  if (startsAt.getTime() - admissionAt.getTime() > 2 * DAY) throw validation('body.admissionAt', 'A internação deve ser até 48 horas antes do início.');
}

function conflictError(conflicts: AgendaConflict[]): AppError {
  const n = conflicts.length;
  return new AppError(
    409,
    AGENDA_ERROR_CODES.conflict,
    n === 1 ? 'Já existe um compromisso neste horário para o profissional.' : `Há ${n} compromissos neste horário para o profissional.`,
    { conflicts },
  );
}

function formatTimeOf(d: Date, timeZone: string): string {
  return new Intl.DateTimeFormat('pt-BR', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
}

function reminderDayWord(startsAt: Date, now: Date, timeZone: string): string {
  const today = localDateKey(now, timeZone);
  const day = localDateKey(startsAt, timeZone);
  if (day === today) return 'Hoje · ';
  if (day === addDays(today, 1)) return 'Amanhã · ';
  return '';
}
