/**
 * Demo data of the agenda module (`pnpm db:seed`), reproducing the prototype (docs/prototype
 * 4-paciente-agenda, 5-equipe-painel "Hoje", 6-equipe-agenda) with dates relative to "now" in the
 * clinic time zone:
 * - catalog: appointment types (Cirurgia, Primeira consulta, Avaliação anestésica, Retornos…) and
 *   locations (clinic + hospital);
 * - surgeries aligned with the journey cases (same instant, admission time and `case_id`, read
 *   through the journey service when the module is enabled) — Paula today, Juliana in 6 days,
 *   Mariana in 8 days — plus Tatiane and Gabriela next week ("Cirurgias na próxima semana");
 * - today's consultations (painel "Hoje"), Mariana's agenda (anesthetic evaluation waiting for
 *   confirmation, returns of 7 and 30 days), next week's grid, a time block, past visits and an
 *   open reschedule request.
 * Inserted directly (no domain events, notifications or Google pushes). Idempotent per tenant: does
 * nothing when the tenant already has appointment types.
 */
import { count, eq } from 'drizzle-orm';
import type { AgendaAppointmentKind, AgendaAppointmentStatus, AgendaLocationKind, AgendaSettings } from '@jornada/shared';
import { users } from '../../core/db/schema.js';
import { demoLocalAt, demoMarianaAnesthesiaOffset, demoNotFuture, demoRecentAt } from '../../core/demo/dates.js';
import type { JourneyPatientSummary } from '../../core/services/contracts.js';
import { tenantInfo } from './repo.js';
import type { AgendaRuntime } from './runtime.js';
import { agendaAppointmentTypes, agendaAppointments, agendaLocations, agendaRescheduleRequests } from './schema.js';
import { addDays, localDateKey, mondayOf, weekdayOf, zonedTimeToUtc } from './time.js';

const MINUTE = 60_000;

interface TypeSpec {
  key: string;
  name: string;
  kind: AgendaAppointmentKind;
  duration: number;
  requiresConfirmation: boolean;
}

interface LocationSpec {
  key: string;
  name: string;
  address: string | null;
  kind: AgendaLocationKind;
}

/** Day of an appointment: `{ fromToday }` or `{ nextWeek: 0 (Mon) … 5 (Sat) }`, `{ caseSurgery }` = journey date. */
/** `demo`: a day shared with the other module seeds (core/demo/dates.ts), so every screen agrees. */
type DaySpec = { fromToday: number } | { nextWeek: number } | { caseSurgeryPlus: number; fallbackFromToday: number } | { demo: 'marianaAnesthesia' };

interface AppointmentSpec {
  patient: string | null;
  professional: string;
  type: string | null;
  kind?: AgendaAppointmentKind;
  title?: string;
  day: DaySpec;
  time: string;
  duration?: number;
  location: string;
  status: AgendaAppointmentStatus;
  /** Surgery: admission "HH:MM" (journey admission time wins when available). */
  admission?: string;
  /** Read procedure, surgeon, date and case from the journey (when enabled). */
  fromCase?: boolean;
  notes?: string;
  patientNotes?: string;
  /** Moving the day when it falls outside `weekDays` or collides: 1 = forward, -1 = backward. */
  shift?: 1 | -1;
  /** `at`: local wall-clock time of the request (today when already past, else the day before). */
  reschedule?: { message: string; preferredPeriods: string | null; at: string };
}

interface TenantSpec {
  types: TypeSpec[];
  locations: LocationSpec[];
  appointments: AppointmentSpec[];
}

const FADEL: TenantSpec = {
  types: [
    { key: 'surgery', name: 'Cirurgia', kind: 'surgery', duration: 240, requiresConfirmation: true },
    { key: 'first', name: 'Primeira consulta', kind: 'consultation', duration: 60, requiresConfirmation: true },
    { key: 'planning', name: 'Consulta de planejamento', kind: 'consultation', duration: 60, requiresConfirmation: true },
    { key: 'anesthesia', name: 'Avaliação anestésica', kind: 'consultation', duration: 30, requiresConfirmation: true },
    { key: 'return7', name: 'Retorno de 7 dias', kind: 'return', duration: 30, requiresConfirmation: true },
    { key: 'return30', name: 'Retorno de 30 dias', kind: 'return', duration: 30, requiresConfirmation: true },
    { key: 'returnPost', name: 'Retorno pós-operatório', kind: 'return', duration: 30, requiresConfirmation: true },
    { key: 'exam', name: 'Exames pré-operatórios', kind: 'exam', duration: 30, requiresConfirmation: false },
  ],
  locations: [
    { key: 'clinic', name: 'Fadel Clinic', address: 'Rua Oscar Freire, 1450 · Jardins', kind: 'clinic' },
    { key: 'hospital', name: 'Hospital Vila Serena', address: 'Av. Brigadeiro, 1200', kind: 'hospital' },
  ],
  appointments: [
    // Surgeries of the journey cases (same date/time as the case).
    { patient: 'paula', professional: 'samuel', type: 'surgery', title: 'Prótese de mama', fromCase: true, day: { caseSurgeryPlus: 0, fallbackFromToday: 0 }, time: '07:00', duration: 240, location: 'hospital', status: 'confirmed', admission: '06:00' },
    { patient: 'juliana', professional: 'samuel', type: 'surgery', title: 'Lipo U-Graft + miniabdômen', fromCase: true, day: { caseSurgeryPlus: 0, fallbackFromToday: 6 }, time: '07:00', duration: 270, location: 'hospital', status: 'confirmed', admission: '06:00', notes: 'Exames ok. Lembrar jejum de 8 horas na véspera.' },
    { patient: 'mariana', professional: 'samir', type: 'surgery', title: 'Mastopexia com prótese', fromCase: true, day: { caseSurgeryPlus: 0, fallbackFromToday: 8 }, time: '07:00', duration: 180, location: 'hospital', status: 'confirmed', admission: '06:00', patientNotes: 'Jejum de 8 horas. Leve o sutiã cirúrgico e um documento com foto.' },
    // Next week's other surgeries (no journey case).
    { patient: 'tatiane', professional: 'samuel', type: 'surgery', title: 'Lipoaspiração', day: { nextWeek: 3 }, time: '13:00', duration: 240, location: 'hospital', status: 'pending_confirmation', admission: '12:00' },
    { patient: 'gabriela', professional: 'samir', type: 'surgery', title: 'Mom makeover', day: { nextWeek: 5 }, time: '08:00', duration: 240, location: 'hospital', status: 'confirmed', admission: '07:00' },
    // Painel "Hoje".
    { patient: 'tatiane', professional: 'samuel', type: 'planning', day: { fromToday: 0 }, time: '11:30', location: 'clinic', status: 'pending_confirmation' },
    { patient: 'livia', professional: 'samir', type: 'first', day: { fromToday: 0 }, time: '14:00', location: 'clinic', status: 'pending_confirmation' },
    { patient: 'beatriz', professional: 'samuel', type: 'returnPost', day: { fromToday: 0 }, time: '15:30', location: 'clinic', status: 'confirmed' },
    { patient: 'juliana', professional: 'helena', type: 'anesthesia', day: { fromToday: 0 }, time: '17:00', location: 'clinic', status: 'confirmed' },
    // Mariana's agenda (patient screen).
    { patient: 'mariana', professional: 'helena', type: 'anesthesia', day: { demo: 'marianaAnesthesia' }, time: '10:00', location: 'clinic', status: 'pending_confirmation', shift: -1 },
    { patient: 'mariana', professional: 'samir', type: 'return7', day: { caseSurgeryPlus: 7, fallbackFromToday: 15 }, time: '14:30', location: 'clinic', status: 'confirmed' },
    { patient: 'mariana', professional: 'samir', type: 'return30', day: { caseSurgeryPlus: 28, fallbackFromToday: 36 }, time: '15:00', location: 'clinic', status: 'confirmed' },
    { patient: 'mariana', professional: 'samir', type: 'first', day: { fromToday: -25 }, time: '10:00', location: 'clinic', status: 'completed' },
    // Carla (post-op) and Beatriz.
    { patient: 'carla', professional: 'samir', type: 'return7', day: { fromToday: 1 }, time: '14:00', location: 'clinic', status: 'confirmed' },
    { patient: 'carla', professional: 'samir', type: 'return30', day: { caseSurgeryPlus: 30, fallbackFromToday: 24 }, time: '14:00', location: 'clinic', status: 'pending_confirmation' },
    { patient: 'beatriz', professional: 'samuel', type: 'return30', day: { caseSurgeryPlus: 30, fallbackFromToday: 11 }, time: '16:00', location: 'clinic', status: 'confirmed' },
    // Next week's consultations.
    { patient: 'sofia', professional: 'samir', type: 'first', day: { nextWeek: 0 }, time: '09:00', location: 'clinic', status: 'pending_confirmation' },
    {
      patient: 'renata',
      professional: 'samuel',
      type: 'first',
      day: { nextWeek: 1 },
      time: '15:00',
      location: 'clinic',
      status: 'reschedule_requested',
      reschedule: { message: 'Surgiu um compromisso no trabalho nesse horário. Consigo ir em outro dia?', preferredPeriods: 'Manhãs, quinta ou sexta', at: '08:20' },
    },
    { patient: 'fernanda', professional: 'samir', type: 'planning', day: { nextWeek: 2 }, time: '10:00', location: 'clinic', status: 'pending_confirmation', notes: 'Levar orçamento e datas livres para a cirurgia.' },
    { patient: 'fernanda', professional: 'samir', type: 'first', day: { fromToday: -1 }, time: '10:00', location: 'clinic', status: 'completed' },
    { patient: 'paula', professional: 'helena', type: 'anesthesia', day: { caseSurgeryPlus: -5, fallbackFromToday: -5 }, time: '09:00', location: 'clinic', status: 'completed', shift: -1 },
    // Time block (no patient).
    { patient: null, professional: 'samir', type: null, kind: 'other', title: 'Reunião da equipe', day: { nextWeek: 4 }, time: '17:00', duration: 60, location: 'clinic', status: 'confirmed' },
  ],
};

const AURORA: TenantSpec = {
  types: [
    { key: 'surgery', name: 'Cirurgia', kind: 'surgery', duration: 180, requiresConfirmation: true },
    { key: 'first', name: 'Primeira consulta', kind: 'consultation', duration: 60, requiresConfirmation: true },
    { key: 'planning', name: 'Consulta de planejamento', kind: 'consultation', duration: 45, requiresConfirmation: true },
    { key: 'return7', name: 'Retorno de 7 dias', kind: 'return', duration: 30, requiresConfirmation: true },
    { key: 'return30', name: 'Retorno de 30 dias', kind: 'return', duration: 30, requiresConfirmation: true },
  ],
  locations: [
    { key: 'clinic', name: 'Clínica Aurora', address: 'Rua Visconde de Pirajá, 300 · Ipanema', kind: 'clinic' },
    { key: 'hospital', name: 'Centro cirúrgico Aurora', address: 'Rua Visconde de Pirajá, 300 · 4º andar', kind: 'hospital' },
  ],
  appointments: [
    { patient: 'luisa', professional: 'rafael', type: 'surgery', title: 'Rinoplastia', fromCase: true, day: { caseSurgeryPlus: 0, fallbackFromToday: 12 }, time: '07:00', duration: 180, location: 'hospital', status: 'confirmed', admission: '06:00' },
    { patient: 'luisa', professional: 'rafael', type: 'first', day: { fromToday: -20 }, time: '10:00', location: 'clinic', status: 'completed' },
    { patient: 'camila', professional: 'rafael', type: 'return7', day: { fromToday: -3 }, time: '11:00', location: 'clinic', status: 'completed' },
    { patient: 'camila', professional: 'rafael', type: 'return30', day: { caseSurgeryPlus: 30, fallbackFromToday: 20 }, time: '10:00', location: 'clinic', status: 'confirmed' },
    { patient: 'isabela', professional: 'rafael', type: 'planning', day: { fromToday: 2 }, time: '15:00', location: 'clinic', status: 'pending_confirmation' },
  ],
};

const SPECS: Record<string, TenantSpec> = { fadel: FADEL, aurora: AURORA };

/** Generic set for other tenants (types and locations only). */
const GENERIC: TenantSpec = { types: FADEL.types.slice(0, 7), locations: [{ key: 'clinic', name: 'Clínica', address: null, kind: 'clinic' }], appointments: [] };

export async function seedAgendaDemo(rt: AgendaRuntime, tenant: { id: string; slug: string }): Promise<void> {
  const { ctx } = rt;
  const db = ctx.db;
  const tenantId = tenant.id;
  const [existing] = await db.select({ n: count() }).from(agendaAppointmentTypes).where(eq(agendaAppointmentTypes.tenantId, tenantId));
  if (Number(existing?.n ?? 0) > 0) {
    ctx.logger.info({ tenant: tenant.slug }, 'agenda demo data already present — skipped');
    return;
  }
  const spec = SPECS[tenant.slug] ?? GENERIC;
  const settings = await ctx.modules.getSettings<AgendaSettings>(tenantId, 'agenda');
  const { timezone } = await tenantInfo(db, tenantId);

  // ---- catalog
  const typeIds = new Map<string, { id: string; kind: AgendaAppointmentKind; duration: number; name: string }>();
  for (const [order, t] of spec.types.entries()) {
    const [row] = await db
      .insert(agendaAppointmentTypes)
      .values({ tenantId, name: t.name, kind: t.kind, defaultDurationMin: t.duration, requiresConfirmation: t.requiresConfirmation, sortOrder: order })
      .returning({ id: agendaAppointmentTypes.id });
    typeIds.set(t.key, { id: row!.id, kind: t.kind, duration: t.duration, name: t.name });
  }
  const locationIds = new Map<string, string>();
  for (const [order, l] of spec.locations.entries()) {
    const [row] = await db
      .insert(agendaLocations)
      .values({ tenantId, name: l.name, address: l.address, kind: l.kind, sortOrder: order })
      .returning({ id: agendaLocations.id });
    locationIds.set(l.key, row!.id);
  }
  if (spec.appointments.length === 0) return;

  // ---- people (by e-mail local part, as in the core demo seed)
  const people = await db
    .select({ id: users.id, email: users.email, role: users.role })
    .from(users)
    .where(eq(users.tenantId, tenantId));
  const byLocal = new Map(people.map((u) => [u.email.split('@')[0]!, u]));
  const creator = people.find((u) => u.role === 'admin') ?? people.find((u) => u.role === 'staff') ?? null;

  // ---- journey cases (surgery date, admission, surgeon, case id)
  const journey = ctx.services.get('journey');
  const journeyOn = journey ? await ctx.modules.isEnabled(tenantId, 'journey') : false;
  const summaries = new Map<string, JourneyPatientSummary>();
  if (journey && journeyOn) {
    const patientIds = [...new Set(spec.appointments.filter((a) => a.patient).map((a) => byLocal.get(a.patient!)?.id).filter((x): x is string => !!x))];
    try {
      for (const [id, s] of await journey.getPatientSummaries(tenantId, patientIds)) summaries.set(id, s);
    } catch (err) {
      ctx.logger.warn({ err }, 'agenda seed: journey summaries unavailable');
    }
  }

  const now = new Date();
  const today = localDateKey(now, timezone);
  const nextMonday = addDays(mondayOf(today), 7);
  const isWorkday = (day: string) => settings.weekDays.length === 0 || settings.weekDays.includes(weekdayOf(day));
  const toWorkday = (day: string, dir: 1 | -1) => {
    let d = day;
    for (let i = 0; i < 7 && !isWorkday(d); i++) d = addDays(d, dir);
    return d;
  };

  for (const a of spec.appointments) {
    const patient = a.patient ? byLocal.get(a.patient) : null;
    if (a.patient && !patient) continue;
    const summary = patient ? summaries.get(patient.id) : undefined;
    const caseSurgery = summary?.surgeryAt ? new Date(summary.surgeryAt) : null;
    const type = a.type ? typeIds.get(a.type) : undefined;
    const kind = type?.kind ?? a.kind ?? 'other';
    const duration = a.duration ?? type?.duration ?? 60;

    let professional = byLocal.get(a.professional);
    if (a.fromCase && summary?.surgeonId) professional = people.find((u) => u.id === summary.surgeonId) ?? professional;
    if (!professional) continue;

    // Start instant.
    let startsAt: Date;
    const exactCase = 'caseSurgeryPlus' in a.day && a.day.caseSurgeryPlus === 0 && a.fromCase && caseSurgery;
    if (exactCase) {
      startsAt = caseSurgery!; // same instant as the journey case
    } else {
      let day: string;
      if ('demo' in a.day) day = addDays(today, demoMarianaAnesthesiaOffset(new Date(), timezone));
      else if ('fromToday' in a.day) day = addDays(today, a.day.fromToday);
      else if ('nextWeek' in a.day) day = addDays(nextMonday, a.day.nextWeek);
      else day = caseSurgery ? addDays(localDateKey(caseSurgery, timezone), a.day.caseSurgeryPlus) : addDays(today, a.day.fallbackFromToday);
      day = toWorkday(day, a.shift ?? 1);
      startsAt = zonedTimeToUtc(day, a.time, timezone);
      // Avoid overlaps with what is already placed for the professional (next working days); shared
      // demo days stay put (the other modules show the same date).
      for (let i = 0; i < 6 && !('demo' in a.day); i++) {
        const conflicts = await rt.appointments.findConflicts(tenantId, professional.id, startsAt, new Date(startsAt.getTime() + duration * MINUTE));
        if (conflicts.length === 0) break;
        day = toWorkday(addDays(day, a.shift ?? 1), a.shift ?? 1);
        startsAt = zonedTimeToUtc(day, a.time, timezone);
      }
    }
    const endsAt = new Date(startsAt.getTime() + duration * MINUTE);

    let admissionAt: Date | null = null;
    if (kind === 'surgery') {
      const admission = summary?.admissionTime && /^\d{2}:\d{2}$/.test(summary.admissionTime) ? summary.admissionTime : (a.admission ?? null);
      if (admission) {
        const candidate = zonedTimeToUtc(localDateKey(startsAt, timezone), admission, timezone);
        admissionAt = candidate.getTime() <= startsAt.getTime() ? candidate : null;
      }
    }
    const title = (a.fromCase && summary?.procedureName) || a.title || type?.name || 'Bloqueio';
    const confirmed = a.status === 'confirmed' || a.status === 'completed';
    const [row] = await db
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
        locationId: locationIds.get(a.location) ?? null,
        notes: a.notes ?? null,
        patientNotes: a.patientNotes ?? null,
        status: a.status,
        // Two days before (past appointments) or two days ago at 10:30 (upcoming ones): business hours, never future.
        confirmedAt: confirmed
          ? demoNotFuture(now, startsAt.getTime() <= now.getTime() ? new Date(startsAt.getTime() - 2 * 86_400_000) : demoLocalAt(now, timezone, -2, '10:30'))
          : null,
        caseId: kind === 'surgery' && summary?.caseId ? summary.caseId : null,
        createdBy: creator?.id ?? null,
        updatedBy: creator?.id ?? null,
        syncState: 'disabled',
        origin: 'app',
      })
      .returning({ id: agendaAppointments.id });

    if (a.reschedule && patient) {
      await db.insert(agendaRescheduleRequests).values({
        tenantId,
        appointmentId: row!.id,
        patientId: patient.id,
        message: a.reschedule.message,
        preferredPeriods: a.reschedule.preferredPeriods,
        createdAt: demoRecentAt(now, timezone, a.reschedule.at),
      });
    }
  }

  const [total] = await db.select({ n: count() }).from(agendaAppointments).where(eq(agendaAppointments.tenantId, tenantId));
  ctx.logger.info(
    { tenant: tenant.slug, appointments: Number(total?.n ?? 0), journeyCases: summaries.size, today },
    'agenda demo data seeded',
  );
}
