/**
 * Journey domain service: cases (create/update/sync), patient & staff views, tasks, exams,
 * automatic status, due dates, notifications, events and realtime. Every method receives the
 * tenant id first and filters every query by it.
 */
import { and, asc, count, desc, eq, gt, gte, ilike, inArray, isNotNull, isNull, lt, lte, max, or, sql, type SQL } from 'drizzle-orm';
import {
  JOURNEY_CASE_STATUS_LABELS,
  JOURNEY_SOCKET_EVENTS,
  type JourneyCaseDetailDto,
  type JourneyCaseListItem,
  type JourneyCaseListQuerySchema,
  type JourneyCaseListResponse,
  type JourneyCaseSocketPayload,
  type JourneyCaseStatusValue,
  type JourneyCaseSummaryDto,
  type JourneyCreateCaseBodySchema,
  type JourneyMeExamsResponse,
  type JourneyMeTasksResponse,
  type JourneyPatientCaseDto,
  type JourneyPatientCasesResponse,
  type JourneySettings,
  type JourneyStatsDto,
  type JourneyTaskPhase,
  type JourneyUpdateCaseBodySchema,
  type Role,
  STAFF_ROLES,
} from '@jornada/shared';
import type { z } from 'zod';
import { avatarUrl } from '../../core/auth/service.js';
import { isUniqueViolation } from '../../core/db/client.js';
import { files, tenants, users } from '../../core/db/schema.js';
import { AppError, Errors } from '../../core/http/errors.js';
import type { ModuleContext } from '../../core/modules/types.js';
import type { JourneyPatientSummary } from '../../core/services/contracts.js';
import { examDto, iso, personRef, stageDto, taskDto } from './dto.js';
import { PATIENT_URLS, messages, staffCaseUrl } from './messages.js';
import { type CaseContent, type DbLike, loadCaseContent, loadContent, loadExamFiles, loadTaskFiles, loadUsers, likePattern } from './repo.js';
import {
  ACTIVE_STATUSES,
  type Clock,
  computeHeadline,
  computeNextStep,
  computePendingLabel,
  computePhase,
  computeStageStates,
  computeTodo,
  currentTaskPhase,
  daysUntilSurgery,
  isActiveStatus,
  nextAutoStatus,
  summarizeExams,
  taskProgress,
} from './rules.js';
import {
  type JourneyCaseExamRow,
  type JourneyCaseRow,
  type JourneyCaseStageRow,
  type JourneyCaseTaskRow,
  journeyCaseExamFiles,
  journeyCaseExams,
  journeyCaseStages,
  journeyCaseTaskFiles,
  journeyCaseTasks,
  journeyCases,
  journeyProcedures,
  journeyTemplateExams,
  journeyTemplateStages,
  journeyTemplateTasks,
  journeyTemplates,
} from './schema.js';
import { journeySettingsSchema } from './settings.js';
import { addLocalDays, formatTime, isValidTimeZone, startOfLocalDay, zonedParts } from './time.js';

export type CreateCaseInput = z.output<typeof JourneyCreateCaseBodySchema>;
export type UpdateCaseInput = z.output<typeof JourneyUpdateCaseBodySchema>;

/** Who is acting (route user, or the system for jobs/listeners). */
export interface Actor {
  id: string | null;
  role: Role | 'system';
  name?: string;
}

export const SYSTEM_ACTOR: Actor = { id: null, role: 'system' };

const DEFAULT_TIMEZONE = 'America/Sao_Paulo';
const TZ_CACHE_MS = 60_000;

function sameInstant(a: Date | null, b: Date | null): boolean {
  return (a?.getTime() ?? null) === (b?.getTime() ?? null);
}

function cleanText(value: string | null | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  const t = value.trim();
  return t === '' ? null : t;
}

export class JourneyDomain {
  private readonly tzCache = new Map<string, { tz: string; expires: number }>();

  constructor(readonly ctx: ModuleContext) {}

  get db() {
    return this.ctx.db;
  }

  // ----------------------------------------------------------------------------------------------
  // Tenant context
  // ----------------------------------------------------------------------------------------------

  async timezone(tenantId: string): Promise<string> {
    const hit = this.tzCache.get(tenantId);
    if (hit && hit.expires > Date.now()) return hit.tz;
    const [row] = await this.db.select({ tz: tenants.timezone }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    const tz = row?.tz && isValidTimeZone(row.tz) ? row.tz : DEFAULT_TIMEZONE;
    this.tzCache.set(tenantId, { tz, expires: Date.now() + TZ_CACHE_MS });
    return tz;
  }

  async clock(tenantId: string, now: Date = new Date()): Promise<Clock> {
    return { now, timeZone: await this.timezone(tenantId) };
  }

  async settings(tenantId: string): Promise<JourneySettings> {
    const raw = await this.ctx.modules.getSettings<Record<string, unknown>>(tenantId, 'journey');
    const parsed = journeySettingsSchema.safeParse(raw ?? {});
    return parsed.success ? parsed.data : journeySettingsSchema.parse({});
  }

  // ----------------------------------------------------------------------------------------------
  // Lookups
  // ----------------------------------------------------------------------------------------------

  async findCase(tenantId: string, caseId: string): Promise<JourneyCaseRow | null> {
    const [row] = await this.db
      .select()
      .from(journeyCases)
      .where(and(eq(journeyCases.tenantId, tenantId), eq(journeyCases.id, caseId)))
      .limit(1);
    return row ?? null;
  }

  async requireCase(tenantId: string, caseId: string): Promise<JourneyCaseRow> {
    const row = await this.findCase(tenantId, caseId);
    if (!row) throw Errors.notFound('Acompanhamento não encontrado.');
    return row;
  }

  async findActiveCase(tenantId: string, patientId: string): Promise<JourneyCaseRow | null> {
    const [row] = await this.db
      .select()
      .from(journeyCases)
      .where(
        and(
          eq(journeyCases.tenantId, tenantId),
          eq(journeyCases.patientId, patientId),
          inArray(journeyCases.status, [...ACTIVE_STATUSES]),
        ),
      )
      .orderBy(desc(journeyCases.createdAt))
      .limit(1);
    return row ?? null;
  }

  /** The patient's current case: the active one, else the latest completed ("Alta"). */
  async findCurrentCase(tenantId: string, patientId: string): Promise<JourneyCaseRow | null> {
    const active = await this.findActiveCase(tenantId, patientId);
    if (active) return active;
    const [done] = await this.db
      .select()
      .from(journeyCases)
      .where(and(eq(journeyCases.tenantId, tenantId), eq(journeyCases.patientId, patientId), eq(journeyCases.status, 'completed')))
      .orderBy(desc(journeyCases.completedAt), desc(journeyCases.createdAt))
      .limit(1);
    return done ?? null;
  }

  async findTask(tenantId: string, caseId: string, taskId: string): Promise<JourneyCaseTaskRow> {
    const [row] = await this.db
      .select()
      .from(journeyCaseTasks)
      .where(and(eq(journeyCaseTasks.tenantId, tenantId), eq(journeyCaseTasks.caseId, caseId), eq(journeyCaseTasks.id, taskId)))
      .limit(1);
    if (!row) throw Errors.notFound('Orientação não encontrada.');
    return row;
  }

  async findExam(tenantId: string, caseId: string, examId: string): Promise<JourneyCaseExamRow> {
    const [row] = await this.db
      .select()
      .from(journeyCaseExams)
      .where(and(eq(journeyCaseExams.tenantId, tenantId), eq(journeyCaseExams.caseId, caseId), eq(journeyCaseExams.id, examId)))
      .limit(1);
    if (!row) throw Errors.notFound('Exame não encontrado.');
    return row;
  }

  async findStage(tenantId: string, caseId: string, stageId: string): Promise<JourneyCaseStageRow> {
    const [row] = await this.db
      .select()
      .from(journeyCaseStages)
      .where(and(eq(journeyCaseStages.tenantId, tenantId), eq(journeyCaseStages.caseId, caseId), eq(journeyCaseStages.id, stageId)))
      .limit(1);
    if (!row) throw Errors.notFound('Etapa não encontrada.');
    return row;
  }

  /** Patient (role patient) of the tenant — 404 otherwise. */
  async requirePatient(tenantId: string, patientId: string) {
    const [row] = await this.db
      .select({ id: users.id, name: users.name, status: users.status })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.id, patientId), eq(users.role, 'patient')))
      .limit(1);
    if (!row) throw Errors.notFound('Paciente não encontrado.');
    return row;
  }

  /** Team member (not disabled) of the tenant to be the case surgeon — 400 otherwise. */
  async assertSurgeon(tenantId: string, surgeonId: string): Promise<void> {
    const [row] = await this.db
      .select({ id: users.id })
      .from(users)
      .where(
        and(
          eq(users.tenantId, tenantId),
          eq(users.id, surgeonId),
          inArray(users.role, [...STAFF_ROLES]),
          inArray(users.status, ['active', 'invited']),
        ),
      )
      .limit(1);
    if (!row) {
      throw Errors.validation('Verifique os dados informados.', [{ path: 'body.surgeonId', message: 'Profissional não encontrado nesta clínica.' }]);
    }
  }

  async requireProcedure(tenantId: string, procedureId: string) {
    const [row] = await this.db
      .select()
      .from(journeyProcedures)
      .where(and(eq(journeyProcedures.tenantId, tenantId), eq(journeyProcedures.id, procedureId)))
      .limit(1);
    if (!row) throw Errors.notFound('Procedimento não encontrado.');
    return row;
  }

  async requireTemplate(tenantId: string, templateId: string) {
    const [row] = await this.db
      .select()
      .from(journeyTemplates)
      .where(and(eq(journeyTemplates.tenantId, tenantId), eq(journeyTemplates.id, templateId)))
      .limit(1);
    if (!row) throw Errors.notFound('Modelo de jornada não encontrado.');
    return row;
  }

  // ----------------------------------------------------------------------------------------------
  // Events and realtime
  // ----------------------------------------------------------------------------------------------

  /** Socket event to the patient and the staff room (UIs refetch). */
  broadcast(row: Pick<JourneyCaseRow, 'id' | 'tenantId' | 'patientId'>, reason: string): void {
    const payload: JourneyCaseSocketPayload = { caseId: row.id, patientId: row.patientId, reason };
    this.ctx.realtime.toUser(row.tenantId, row.patientId, JOURNEY_SOCKET_EVENTS.caseUpdated, payload);
    this.ctx.realtime.toStaff(row.tenantId, JOURNEY_SOCKET_EVENTS.caseUpdated, payload);
  }

  /** Domain event `journey.case.updated` + socket event. */
  async emitCaseUpdated(row: JourneyCaseRow, reason = 'case.updated'): Promise<void> {
    this.broadcast(row, reason);
    await this.ctx.events.emit('journey.case.updated', {
      tenantId: row.tenantId,
      caseId: row.id,
      patientId: row.patientId,
      status: row.status as JourneyCaseStatusValue,
      surgeryAt: iso(row.surgeryAt),
    });
  }

  // ----------------------------------------------------------------------------------------------
  // Automatic status, stage statuses and due dates
  // ----------------------------------------------------------------------------------------------

  /**
   * Set-based automatic transitions for the tenant (or some cases): surgery started → post_op;
   * evaluation with a future date → pre_op. Emits `journey.case.updated` for every changed case.
   */
  async advanceStatuses(tenantId: string, opts: { caseIds?: string[]; now?: Date } = {}): Promise<JourneyCaseRow[]> {
    const now = opts.now ?? new Date();
    const scope = opts.caseIds ? [inArray(journeyCases.id, opts.caseIds)] : [];
    if (opts.caseIds && opts.caseIds.length === 0) return [];
    const toPost = await this.db
      .update(journeyCases)
      .set({ status: 'post_op' })
      .where(
        and(
          eq(journeyCases.tenantId, tenantId),
          inArray(journeyCases.status, ['evaluation', 'pre_op', 'surgery_scheduled']),
          isNotNull(journeyCases.surgeryAt),
          lte(journeyCases.surgeryAt, now),
          ...scope,
        ),
      )
      .returning();
    const toPre = await this.db
      .update(journeyCases)
      .set({ status: 'pre_op' })
      .where(
        and(
          eq(journeyCases.tenantId, tenantId),
          eq(journeyCases.status, 'evaluation'),
          isNotNull(journeyCases.surgeryAt),
          gt(journeyCases.surgeryAt, now),
          ...scope,
        ),
      )
      .returning();
    const changed = [...toPost, ...toPre];
    for (const row of changed) await this.emitCaseUpdated(row, 'status.auto');
    return changed;
  }

  /** Persists the computed stage statuses (unlocked stages) and returns the content used. */
  async syncStages(tenantId: string, row: JourneyCaseRow, clock: Clock, content?: CaseContent): Promise<CaseContent> {
    const data = content ?? (await loadCaseContent(this.db, tenantId, row.id));
    const states = computeStageStates(row, data.stages, data.exams, clock);
    const byId = new Map(states.map((s) => [s.id, s]));
    for (const stage of data.stages) {
      const state = byId.get(stage.id);
      if (!state) continue;
      if (state.status === stage.status && sameInstant(state.completedAt, stage.completedAt)) continue;
      await this.db
        .update(journeyCaseStages)
        .set({ status: state.status, completedAt: state.completedAt })
        .where(and(eq(journeyCaseStages.tenantId, tenantId), eq(journeyCaseStages.id, stage.id)));
      stage.status = state.status;
      stage.completedAt = state.completedAt;
    }
    return data;
  }

  /** On read: automatic status + stage statuses for one case. Returns the fresh row. */
  async refreshCase(tenantId: string, row: JourneyCaseRow, clock?: Clock): Promise<JourneyCaseRow> {
    const c = clock ?? (await this.clock(tenantId));
    let current = row;
    if (nextAutoStatus(row, c)) {
      const [changed] = await this.advanceStatuses(tenantId, { caseIds: [row.id], now: c.now });
      if (changed) current = changed;
    }
    await this.syncStages(tenantId, current, c);
    return current;
  }

  /** Recomputes due dates of stages/tasks without a manual date (surgery + offset, clinic wall clock). */
  async recalcDueDates(db: DbLike, tenantId: string, caseId: string, surgeryAt: Date | null, timeZone: string): Promise<void> {
    const due = (offset: number | null) => (surgeryAt && offset !== null ? addLocalDays(surgeryAt, offset, timeZone) : null);
    const stages = await db
      .select({ id: journeyCaseStages.id, offsetDays: journeyCaseStages.offsetDays, dueAt: journeyCaseStages.dueAt })
      .from(journeyCaseStages)
      .where(and(eq(journeyCaseStages.tenantId, tenantId), eq(journeyCaseStages.caseId, caseId), eq(journeyCaseStages.manualDate, false)));
    for (const s of stages) {
      const next = due(s.offsetDays);
      if (sameInstant(next, s.dueAt)) continue;
      await db.update(journeyCaseStages).set({ dueAt: next }).where(and(eq(journeyCaseStages.tenantId, tenantId), eq(journeyCaseStages.id, s.id)));
    }
    const tasks = await db
      .select({ id: journeyCaseTasks.id, dueOffsetDays: journeyCaseTasks.dueOffsetDays, dueAt: journeyCaseTasks.dueAt })
      .from(journeyCaseTasks)
      .where(and(eq(journeyCaseTasks.tenantId, tenantId), eq(journeyCaseTasks.caseId, caseId), eq(journeyCaseTasks.manualDate, false)));
    for (const t of tasks) {
      const next = due(t.dueOffsetDays);
      if (sameInstant(next, t.dueAt)) continue;
      await db
        .update(journeyCaseTasks)
        .set({ dueAt: next, reminderSentAt: null })
        .where(and(eq(journeyCaseTasks.tenantId, tenantId), eq(journeyCaseTasks.id, t.id)));
    }
  }

  // ----------------------------------------------------------------------------------------------
  // Create / update cases
  // ----------------------------------------------------------------------------------------------

  /** Copies a template's stages, tasks and exams into a case (appended after existing items). */
  async copyTemplate(
    db: DbLike,
    tenantId: string,
    caseId: string,
    templateId: string,
    surgeryAt: Date | null,
    timeZone: string,
  ): Promise<void> {
    const [stages, tasks, exams] = await Promise.all([
      db
        .select()
        .from(journeyTemplateStages)
        .where(and(eq(journeyTemplateStages.tenantId, tenantId), eq(journeyTemplateStages.templateId, templateId)))
        .orderBy(asc(journeyTemplateStages.order), asc(journeyTemplateStages.createdAt)),
      db
        .select()
        .from(journeyTemplateTasks)
        .where(and(eq(journeyTemplateTasks.tenantId, tenantId), eq(journeyTemplateTasks.templateId, templateId)))
        .orderBy(asc(journeyTemplateTasks.phase), asc(journeyTemplateTasks.order), asc(journeyTemplateTasks.createdAt)),
      db
        .select()
        .from(journeyTemplateExams)
        .where(and(eq(journeyTemplateExams.tenantId, tenantId), eq(journeyTemplateExams.templateId, templateId)))
        .orderBy(asc(journeyTemplateExams.order), asc(journeyTemplateExams.createdAt)),
    ]);
    const due = (offset: number | null) => (surgeryAt && offset !== null ? addLocalDays(surgeryAt, offset, timeZone) : null);
    const base = await this.nextOrders(db, tenantId, caseId);
    if (stages.length > 0) {
      await db.insert(journeyCaseStages).values(
        stages.map((s, i) => ({
          tenantId,
          caseId,
          order: base.stage + i,
          title: s.title,
          description: s.description,
          kind: s.kind,
          offsetDays: s.offsetDays,
          dueAt: due(s.offsetDays),
        })),
      );
    }
    if (tasks.length > 0) {
      const perPhase: Record<string, number> = { pre: base.pre, post: base.post };
      await db.insert(journeyCaseTasks).values(
        tasks.map((t) => {
          const order = perPhase[t.phase] ?? 0;
          perPhase[t.phase] = order + 1;
          return {
            tenantId,
            caseId,
            phase: t.phase,
            order,
            kind: t.kind,
            title: t.title,
            description: t.description,
            content: t.content,
            estimatedMinutes: t.estimatedMinutes,
            dueOffsetDays: t.dueOffsetDays,
            dueAt: due(t.dueOffsetDays),
            required: t.required,
            uploadCategory: t.uploadCategory,
          };
        }),
      );
    }
    if (exams.length > 0) {
      await db.insert(journeyCaseExams).values(
        exams.map((e, i) => ({
          tenantId,
          caseId,
          order: base.exam + i,
          name: e.name,
          instructions: e.instructions,
          required: e.required,
        })),
      );
    }
  }

  /** Next `order` values of a case's stages, tasks (per phase) and exams. */
  async nextOrders(db: DbLike, tenantId: string, caseId: string): Promise<{ stage: number; pre: number; post: number; exam: number }> {
    const [[s], taskRows, [e]] = await Promise.all([
      db
        .select({ v: max(journeyCaseStages.order) })
        .from(journeyCaseStages)
        .where(and(eq(journeyCaseStages.tenantId, tenantId), eq(journeyCaseStages.caseId, caseId))),
      db
        .select({ phase: journeyCaseTasks.phase, v: max(journeyCaseTasks.order) })
        .from(journeyCaseTasks)
        .where(and(eq(journeyCaseTasks.tenantId, tenantId), eq(journeyCaseTasks.caseId, caseId)))
        .groupBy(journeyCaseTasks.phase),
      db
        .select({ v: max(journeyCaseExams.order) })
        .from(journeyCaseExams)
        .where(and(eq(journeyCaseExams.tenantId, tenantId), eq(journeyCaseExams.caseId, caseId))),
    ]);
    const next = (v: number | null | undefined) => (v === null || v === undefined ? 0 : v + 1);
    const pre = taskRows.find((r) => r.phase === 'pre')?.v;
    const post = taskRows.find((r) => r.phase === 'post')?.v;
    return { stage: next(s?.v), pre: next(pre), post: next(post), exam: next(e?.v) };
  }

  /**
   * Creates a case from a procedure (its default template) and/or a template — copying stages,
   * tasks and exams — with due dates from `surgeryAt`. 409 when the patient has an active case.
   */
  async createCase(tenantId: string, actor: Actor, input: CreateCaseInput): Promise<JourneyCaseRow> {
    await this.requirePatient(tenantId, input.patientId);
    let procedureName = input.procedureName ?? null;
    let templateId: string | null = input.templateId ?? null;
    let procedureId: string | null = null;
    if (input.procedureId) {
      const procedure = await this.requireProcedure(tenantId, input.procedureId);
      procedureId = procedure.id;
      procedureName = input.procedureName ?? procedure.name;
      if (input.templateId === undefined) templateId = procedure.defaultTemplateId;
    }
    if (templateId) await this.requireTemplate(tenantId, templateId);
    if (input.surgeonId) await this.assertSurgeon(tenantId, input.surgeonId);
    if (!procedureName) {
      throw Errors.validation('Verifique os dados informados.', [{ path: 'body.procedureName', message: 'Informe o procedimento' }]);
    }
    const existing = await this.findActiveCase(tenantId, input.patientId);
    if (existing) {
      throw new AppError(409, 'JOURNEY_ACTIVE_CASE_EXISTS', 'Este paciente já tem um acompanhamento ativo. Encerre-o antes de criar outro.', {
        caseId: existing.id,
      });
    }
    const timeZone = await this.timezone(tenantId);
    const surgeryAt = input.surgeryAt ? new Date(input.surgeryAt) : null;
    const status: JourneyCaseStatusValue = input.status ?? (surgeryAt ? 'pre_op' : 'evaluation');

    let row: JourneyCaseRow;
    try {
      row = await this.db.transaction(async (tx) => {
        const [created] = await tx
          .insert(journeyCases)
          .values({
            tenantId,
            patientId: input.patientId,
            procedureId,
            templateId,
            procedureName: procedureName!,
            surgeonId: input.surgeonId ?? null,
            status,
            surgeryAt,
            admissionTime: cleanText(input.admissionTime) ?? null,
            location: cleanText(input.location) ?? null,
            nextStepNote: cleanText(input.nextStepNote) ?? null,
            createdBy: actor.id,
          })
          .returning();
        if (templateId) await this.copyTemplate(tx, tenantId, created!.id, templateId, surgeryAt, timeZone);
        return created!;
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AppError(409, 'JOURNEY_ACTIVE_CASE_EXISTS', 'Este paciente já tem um acompanhamento ativo. Encerre-o antes de criar outro.');
      }
      throw err;
    }
    const fresh = await this.refreshCase(tenantId, row);
    await this.emitCaseUpdated(fresh, 'case.created');
    return fresh;
  }

  /** Appends a template's content to an existing case. */
  async applyTemplate(tenantId: string, row: JourneyCaseRow, templateId: string): Promise<JourneyCaseRow> {
    await this.requireTemplate(tenantId, templateId);
    const timeZone = await this.timezone(tenantId);
    await this.db.transaction(async (tx) => {
      await this.copyTemplate(tx, tenantId, row.id, templateId, row.surgeryAt, timeZone);
      if (!row.templateId) {
        await tx.update(journeyCases).set({ templateId }).where(and(eq(journeyCases.tenantId, tenantId), eq(journeyCases.id, row.id)));
      }
    });
    const fresh = await this.refreshCase(tenantId, await this.requireCase(tenantId, row.id));
    this.broadcast(fresh, 'content.updated');
    return fresh;
  }

  /**
   * Updates case fields. Changing `surgeryAt` recalculates due dates (manual dates are kept),
   * notifies the patient and may move the status (post_op → pre_op when rescheduled to the future).
   * Returns the fresh row and the names of the changed fields.
   */
  async updateCase(tenantId: string, _actor: Actor, row: JourneyCaseRow, patch: UpdateCaseInput): Promise<{ row: JourneyCaseRow; changed: string[] }> {
    const set: Partial<typeof journeyCases.$inferInsert> = {};
    const changed: string[] = [];
    const now = new Date();

    if (patch.procedureId !== undefined && patch.procedureId !== row.procedureId) {
      if (patch.procedureId === null) {
        set.procedureId = null;
      } else {
        const procedure = await this.requireProcedure(tenantId, patch.procedureId);
        set.procedureId = procedure.id;
        if (patch.procedureName === undefined) set.procedureName = procedure.name;
      }
      changed.push('procedureId');
    }
    if (patch.procedureName !== undefined && patch.procedureName !== row.procedureName) {
      set.procedureName = patch.procedureName;
    }
    if (set.procedureName !== undefined && set.procedureName !== row.procedureName) changed.push('procedureName');
    else delete set.procedureName;

    if (patch.surgeonId !== undefined && patch.surgeonId !== row.surgeonId) {
      if (patch.surgeonId) await this.assertSurgeon(tenantId, patch.surgeonId);
      set.surgeonId = patch.surgeonId;
      changed.push('surgeonId');
    }

    let surgeryChanged = false;
    if (patch.surgeryAt !== undefined) {
      const next = patch.surgeryAt ? new Date(patch.surgeryAt) : null;
      if (!sameInstant(next, row.surgeryAt)) {
        set.surgeryAt = next;
        surgeryChanged = true;
        changed.push('surgeryAt');
      }
    }
    for (const key of ['admissionTime', 'location', 'nextStepNote'] as const) {
      const value = cleanText(patch[key]);
      if (value !== undefined && value !== row[key]) {
        set[key] = value;
        changed.push(key);
      }
    }

    if (patch.status !== undefined && patch.status !== row.status) {
      set.status = patch.status;
      changed.push('status');
    } else if (surgeryChanged && patch.status === undefined) {
      const next = set.surgeryAt ?? null;
      if (row.status === 'post_op' && next && next.getTime() > now.getTime()) {
        set.status = 'pre_op';
        changed.push('status');
      }
    }
    if (set.status !== undefined) {
      if (set.status === 'completed') set.completedAt = now;
      else if (row.completedAt && isActiveStatus(set.status)) set.completedAt = null;
    }

    if (changed.length === 0) return { row, changed };

    const timeZone = await this.timezone(tenantId);
    let updated: JourneyCaseRow;
    try {
      updated = await this.db.transaction(async (tx) => {
        const [u] = await tx
          .update(journeyCases)
          .set(set)
          .where(and(eq(journeyCases.tenantId, tenantId), eq(journeyCases.id, row.id)))
          .returning();
        if (surgeryChanged) await this.recalcDueDates(tx, tenantId, row.id, u!.surgeryAt, timeZone);
        return u!;
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw new AppError(409, 'JOURNEY_ACTIVE_CASE_EXISTS', 'Este paciente já tem outro acompanhamento ativo.');
      }
      throw err;
    }
    const fresh = await this.refreshCase(tenantId, updated);
    if (surgeryChanged && fresh.surgeryAt && fresh.surgeryAt.getTime() > now.getTime() && isActiveStatus(fresh.status)) {
      const msg = messages.surgeryDateSet(fresh.surgeryAt, timeZone, row.surgeryAt !== null);
      await this.ctx.notify.notify({
        tenantId,
        userIds: [fresh.patientId],
        type: 'journey.case.surgery_date',
        ...msg,
        url: PATIENT_URLS.home,
        data: { caseId: fresh.id },
        tag: `journey-surgery-${fresh.id}`,
      });
    }
    await this.emitCaseUpdated(fresh, 'case.updated');
    return { row: fresh, changed };
  }

  // ----------------------------------------------------------------------------------------------
  // Views
  // ----------------------------------------------------------------------------------------------

  async caseDetail(tenantId: string, row: JourneyCaseRow, clock?: Clock): Promise<JourneyCaseDetailDto> {
    const c = clock ?? (await this.clock(tenantId));
    const content = await loadCaseContent(this.db, tenantId, row.id);
    const [examFiles, taskFiles, people] = await Promise.all([
      loadExamFiles(this.db, tenantId, content.exams.map((e) => e.id)),
      loadTaskFiles(this.db, tenantId, content.tasks.map((t) => t.id)),
      loadUsers(this.db, tenantId, [
        row.patientId,
        row.surgeonId,
        ...content.tasks.map((t) => t.completedBy),
        ...content.exams.map((e) => e.reviewedBy),
      ]),
    ]);
    const summary = summarizeExams(content.exams);
    const states = new Map(computeStageStates(row, content.stages, content.exams, c).map((s) => [s.id, s]));
    const phase = computePhase(row, content.exams, content.tasks, c);
    const next = computeNextStep(row, content.exams, content.tasks, content.stages, c);
    const days = daysUntilSurgery(row, c);
    const patient = people.get(row.patientId);
    return {
      id: row.id,
      patient: {
        id: row.patientId,
        name: patient?.name ?? '',
        email: patient?.email ?? '',
        phone: patient?.phone ?? null,
        avatarUrl: avatarUrl(patient?.avatarFileId ?? null),
        status: patient?.status ?? 'active',
      },
      procedureId: row.procedureId,
      procedureName: row.procedureName,
      templateId: row.templateId,
      surgeon: row.surgeonId ? personRef(people.get(row.surgeonId)) : null,
      surgeryAt: iso(row.surgeryAt),
      admissionTime: row.admissionTime,
      location: row.location,
      status: row.status as JourneyCaseStatusValue,
      statusLabel: JOURNEY_CASE_STATUS_LABELS[row.status as JourneyCaseStatusValue] ?? row.status,
      active: isActiveStatus(row.status),
      phase,
      nextStepNote: row.nextStepNote,
      nextStep: next?.text ?? null,
      nextStepSource: next?.source ?? null,
      pendingLabel: isActiveStatus(row.status) ? computePendingLabel(row, content.exams, content.tasks, c) : null,
      daysUntilSurgery: days,
      postOpDay: phase.postOpDay,
      surgeryAppointmentId: row.surgeryAppointmentId,
      startedAt: row.startedAt.toISOString(),
      completedAt: iso(row.completedAt),
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
      stages: content.stages.map((s) => stageDto(s, states.get(s.id), summary)),
      tasks: content.tasks.map((t) => taskDto(t, c, this.ctx.files, taskFiles.get(t.id), people)),
      exams: content.exams.map((e) => examDto(e, this.ctx.files, examFiles.get(e.id), people)),
      examsSummary: summary,
      taskProgress: { pre: taskProgress(content.tasks, 'pre'), post: taskProgress(content.tasks, 'post') },
    };
  }

  /** `GET /me/current` view (hero, "Para fazer agora", timeline, counters). */
  async patientCaseView(tenantId: string, row: JourneyCaseRow, clock?: Clock): Promise<JourneyPatientCaseDto> {
    const c = clock ?? (await this.clock(tenantId));
    const [content, settings] = await Promise.all([loadCaseContent(this.db, tenantId, row.id), this.settings(tenantId)]);
    const people = await loadUsers(this.db, tenantId, [row.surgeonId]);
    const summary = summarizeExams(content.exams);
    const states = new Map(computeStageStates(row, content.stages, content.exams, c).map((s) => [s.id, s]));
    const phase = computePhase(row, content.exams, content.tasks, c);
    return {
      id: row.id,
      status: row.status as JourneyCaseStatusValue,
      statusLabel: JOURNEY_CASE_STATUS_LABELS[row.status as JourneyCaseStatusValue] ?? row.status,
      procedureName: row.procedureName,
      surgeon: row.surgeonId ? personRef(people.get(row.surgeonId)) : null,
      surgeryAt: iso(row.surgeryAt),
      admissionTime: row.admissionTime,
      location: row.location,
      phase,
      headline: computeHeadline(row, phase),
      daysUntilSurgery: daysUntilSurgery(row, c),
      postOpDay: phase.postOpDay,
      todo: computeTodo(row, content.exams, content.tasks, content.stages, c, { todoWindowDays: settings.todoWindowDays }),
      timeline: content.stages.map((s) => stageDto(s, states.get(s.id), summary)),
      tasks: { pre: taskProgress(content.tasks, 'pre'), post: taskProgress(content.tasks, 'post') },
      exams: summary,
      completedAt: iso(row.completedAt),
    };
  }

  async patientTasks(tenantId: string, row: JourneyCaseRow | null, phase: JourneyTaskPhase | undefined): Promise<JourneyMeTasksResponse> {
    const c = await this.clock(tenantId);
    if (!row) {
      return { caseId: null, procedureName: null, phase: phase ?? 'pre', currentPhase: 'pre', readOnly: true, progress: { done: 0, total: 0 }, items: [] };
    }
    const currentPhase = currentTaskPhase(row, c);
    const selected = phase ?? currentPhase;
    const content = await loadCaseContent(this.db, tenantId, row.id);
    const tasks = content.tasks.filter((t) => t.phase === selected);
    const [taskFiles, people] = await Promise.all([
      loadTaskFiles(this.db, tenantId, tasks.map((t) => t.id)),
      loadUsers(this.db, tenantId, tasks.map((t) => t.completedBy)),
    ]);
    return {
      caseId: row.id,
      procedureName: row.procedureName,
      phase: selected,
      currentPhase,
      readOnly: !isActiveStatus(row.status),
      progress: taskProgress(content.tasks, selected),
      items: tasks.map((t) => taskDto(t, c, this.ctx.files, taskFiles.get(t.id), people)),
    };
  }

  async patientExams(tenantId: string, row: JourneyCaseRow | null): Promise<JourneyMeExamsResponse> {
    const settings = await this.settings(tenantId);
    if (!row) {
      return {
        caseId: null,
        procedureName: null,
        readOnly: true,
        uploadEnabled: settings.patientExamUpload,
        maxFilesPerExam: settings.maxFilesPerExam,
        summary: summarizeExams([]),
        items: [],
      };
    }
    const content = await loadCaseContent(this.db, tenantId, row.id);
    const [examFiles, people] = await Promise.all([
      loadExamFiles(this.db, tenantId, content.exams.map((e) => e.id)),
      loadUsers(this.db, tenantId, content.exams.map((e) => e.reviewedBy)),
    ]);
    return {
      caseId: row.id,
      procedureName: row.procedureName,
      readOnly: !isActiveStatus(row.status),
      uploadEnabled: settings.patientExamUpload,
      maxFilesPerExam: settings.maxFilesPerExam,
      summary: summarizeExams(content.exams),
      items: content.exams.map((e) => examDto(e, this.ctx.files, examFiles.get(e.id), people)),
    };
  }

  /** `GET /cases` — "Pacientes em acompanhamento". */
  async listCases(tenantId: string, query: z.output<typeof JourneyCaseListQuerySchema>): Promise<JourneyCaseListResponse> {
    await this.advanceStatuses(tenantId);
    const c = await this.clock(tenantId);
    const conditions: SQL[] = [eq(journeyCases.tenantId, tenantId)];
    if (query.status === 'active') conditions.push(inArray(journeyCases.status, [...ACTIVE_STATUSES]));
    else if (query.status !== 'all') conditions.push(eq(journeyCases.status, query.status));
    if (query.surgeonId) conditions.push(eq(journeyCases.surgeonId, query.surgeonId));
    if (query.q) {
      const p = likePattern(query.q);
      conditions.push(or(ilike(users.name, p), ilike(users.email, p), ilike(journeyCases.procedureName, p))!);
    }
    const where = and(...conditions);
    const order = query.order ?? (query.sort === 'name' ? 'asc' : 'desc');
    const dir = sql.raw(order === 'asc' ? 'asc' : 'desc');
    const orderBy: SQL[] =
      query.sort === 'name'
        ? [sql`${users.name} ${dir}`, sql`${journeyCases.createdAt} desc`]
        : query.sort === 'updated_at'
          ? [sql`${journeyCases.updatedAt} ${dir}`]
          : [sql`${journeyCases.surgeryAt} ${dir} nulls last`, sql`${users.name} asc`];

    const joinPatient = and(eq(users.id, journeyCases.patientId), eq(users.tenantId, tenantId));
    const [totalRow] = await this.db.select({ value: count() }).from(journeyCases).innerJoin(users, joinPatient).where(where);
    const rows = await this.db
      .select({ c: journeyCases, patientName: users.name, patientAvatar: users.avatarFileId })
      .from(journeyCases)
      .innerJoin(users, joinPatient)
      .where(where)
      .orderBy(...orderBy)
      .limit(query.pageSize)
      .offset((query.page - 1) * query.pageSize);

    const content = await loadContent(this.db, tenantId, rows.map((r) => r.c.id));
    const people = await loadUsers(this.db, tenantId, rows.map((r) => r.c.surgeonId));
    const items: JourneyCaseListItem[] = rows.map(({ c: row, patientName, patientAvatar }) => {
      const data = content.get(row.id)!;
      const summary = summarizeExams(data.exams);
      const next = computeNextStep(row, data.exams, data.tasks, data.stages, c);
      return {
        id: row.id,
        patient: { id: row.patientId, name: patientName, avatarUrl: avatarUrl(patientAvatar) },
        procedureName: row.procedureName,
        surgeon: row.surgeonId ? personRef(people.get(row.surgeonId)) : null,
        surgeryAt: iso(row.surgeryAt),
        status: row.status as JourneyCaseStatusValue,
        phase: computePhase(row, data.exams, data.tasks, c),
        nextStep: next?.text ?? null,
        nextStepSource: next?.source ?? null,
        exams: { toSend: summary.toSend, awaitingReview: summary.awaitingReview },
        updatedAt: row.updatedAt.toISOString(),
      };
    });
    return { items, total: Number(totalRow?.value ?? 0), page: query.page, pageSize: query.pageSize };
  }

  /** `GET /patients/:patientId/cases` */
  async patientCases(tenantId: string, patientId: string): Promise<JourneyPatientCasesResponse> {
    await this.requirePatient(tenantId, patientId);
    const rows = await this.db
      .select()
      .from(journeyCases)
      .where(and(eq(journeyCases.tenantId, tenantId), eq(journeyCases.patientId, patientId)))
      .orderBy(desc(journeyCases.createdAt));
    await this.advanceStatuses(tenantId, { caseIds: rows.filter((r) => isActiveStatus(r.status)).map((r) => r.id) });
    const fresh = rows.length
      ? await this.db
          .select()
          .from(journeyCases)
          .where(and(eq(journeyCases.tenantId, tenantId), eq(journeyCases.patientId, patientId)))
          .orderBy(desc(journeyCases.createdAt))
      : [];
    const c = await this.clock(tenantId);
    const content = await loadContent(this.db, tenantId, fresh.map((r) => r.id));
    const people = await loadUsers(this.db, tenantId, fresh.map((r) => r.surgeonId));
    const items: JourneyCaseSummaryDto[] = fresh.map((row) => {
      const data = content.get(row.id)!;
      return {
        id: row.id,
        procedureName: row.procedureName,
        surgeon: row.surgeonId ? personRef(people.get(row.surgeonId)) : null,
        surgeryAt: iso(row.surgeryAt),
        status: row.status as JourneyCaseStatusValue,
        phase: computePhase(row, data.exams, data.tasks, c),
        active: isActiveStatus(row.status),
        startedAt: row.startedAt.toISOString(),
        completedAt: iso(row.completedAt),
        createdAt: row.createdAt.toISOString(),
      };
    });
    return { currentCaseId: fresh.find((r) => isActiveStatus(r.status))?.id ?? null, items };
  }

  /** `GET /stats` — dashboard KPIs. */
  async stats(tenantId: string): Promise<JourneyStatsDto> {
    await this.advanceStatuses(tenantId);
    const [c, settings] = await Promise.all([this.clock(tenantId), this.settings(tenantId)]);
    const windowDays = settings.pendingExamsWindowDays;
    const todayStart = startOfLocalDay(c.now, c.timeZone);
    const windowEnd = startOfLocalDay(c.now, c.timeZone, windowDays + 1);
    const tomorrowStart = startOfLocalDay(c.now, c.timeZone, 1);
    const weekEnd = startOfLocalDay(c.now, c.timeZone, 7);
    const active = inArray(journeyCases.status, [...ACTIVE_STATUSES]);
    const joinCase = and(eq(journeyCases.id, journeyCaseExams.caseId), eq(journeyCases.tenantId, tenantId));

    const [windowExams, [awaiting], byStatus, [today], [week]] = await Promise.all([
      this.db
        .select({ status: journeyCaseExams.status, patientId: journeyCases.patientId })
        .from(journeyCaseExams)
        .innerJoin(journeyCases, joinCase)
        .where(
          and(
            eq(journeyCaseExams.tenantId, tenantId),
            active,
            eq(journeyCaseExams.required, true),
            sql`${journeyCaseExams.status} <> 'approved'`,
            gte(journeyCases.surgeryAt, todayStart),
            lt(journeyCases.surgeryAt, windowEnd),
          ),
        ),
      this.db
        .select({ value: count() })
        .from(journeyCaseExams)
        .innerJoin(journeyCases, joinCase)
        .where(and(eq(journeyCaseExams.tenantId, tenantId), active, eq(journeyCaseExams.status, 'submitted'))),
      this.db
        .select({ status: journeyCases.status, value: count() })
        .from(journeyCases)
        .where(and(eq(journeyCases.tenantId, tenantId), active))
        .groupBy(journeyCases.status),
      this.db
        .select({ value: count() })
        .from(journeyCases)
        .where(
          and(
            eq(journeyCases.tenantId, tenantId),
            sql`${journeyCases.status} <> 'cancelled'`,
            gte(journeyCases.surgeryAt, todayStart),
            lt(journeyCases.surgeryAt, tomorrowStart),
          ),
        ),
      this.db
        .select({ value: count() })
        .from(journeyCases)
        .where(
          and(
            eq(journeyCases.tenantId, tenantId),
            sql`${journeyCases.status} <> 'cancelled'`,
            gte(journeyCases.surgeryAt, todayStart),
            lt(journeyCases.surgeryAt, weekEnd),
          ),
        ),
    ]);
    const statusCount = (...keys: string[]) =>
      byStatus.filter((r) => keys.includes(r.status)).reduce((acc, r) => acc + Number(r.value), 0);
    return {
      pendingExams: {
        count: windowExams.length,
        patients: new Set(windowExams.map((r) => r.patientId)).size,
        toSend: windowExams.filter((r) => r.status === 'pending' || r.status === 'rejected').length,
        awaitingReview: windowExams.filter((r) => r.status === 'submitted').length,
        windowDays,
      },
      awaitingReview: Number(awaiting?.value ?? 0),
      activeCases: statusCount(...ACTIVE_STATUSES),
      byStatus: {
        evaluation: statusCount('evaluation'),
        preOp: statusCount('pre_op', 'surgery_scheduled'),
        postOp: statusCount('post_op'),
      },
      surgeriesToday: Number(today?.value ?? 0),
      surgeriesNext7Days: Number(week?.value ?? 0),
    };
  }

  /** Contract `JourneyService.getPatientSummaries` (active cases only; status computed in memory). */
  async summaries(tenantId: string, patientIds: string[]): Promise<Map<string, JourneyPatientSummary>> {
    const out = new Map<string, JourneyPatientSummary>();
    const ids = [...new Set(patientIds)].filter(Boolean);
    if (ids.length === 0) return out;
    const rows = await this.db
      .select()
      .from(journeyCases)
      .where(
        and(eq(journeyCases.tenantId, tenantId), inArray(journeyCases.patientId, ids), inArray(journeyCases.status, [...ACTIVE_STATUSES])),
      )
      .orderBy(desc(journeyCases.createdAt));
    if (rows.length === 0) return out;
    const c = await this.clock(tenantId);
    const content = await loadContent(this.db, tenantId, rows.map((r) => r.id));
    const people = await loadUsers(this.db, tenantId, rows.map((r) => r.surgeonId));
    for (const stored of rows) {
      if (out.has(stored.patientId)) continue;
      const row = { ...stored, status: nextAutoStatus(stored, c) ?? stored.status };
      const data = content.get(row.id)!;
      const phase = computePhase(row, data.exams, data.tasks, c);
      const next = computeNextStep(row, data.exams, data.tasks, data.stages, c);
      out.set(row.patientId, {
        caseId: row.id,
        procedureName: row.procedureName,
        surgeonId: row.surgeonId,
        surgeonName: row.surgeonId ? (people.get(row.surgeonId)?.name ?? null) : null,
        surgeryAt: iso(row.surgeryAt),
        admissionTime: row.admissionTime,
        location: row.location,
        status: row.status as JourneyCaseStatusValue,
        phaseLabel: phase.label,
        phaseTone: phase.tone,
        pendingLabel: computePendingLabel(row, data.exams, data.tasks, c),
        nextStep: next?.text ?? null,
      });
    }
    return out;
  }

  // ----------------------------------------------------------------------------------------------
  // Files, tasks and exams
  // ----------------------------------------------------------------------------------------------

  assertCaseOpen(row: JourneyCaseRow): void {
    if (!isActiveStatus(row.status)) {
      throw new AppError(409, 'JOURNEY_CASE_CLOSED', 'Este acompanhamento foi encerrado e não aceita alterações.');
    }
  }

  /** Files must exist in the tenant, belong to the patient (`patientId`) and have a `journey.*` purpose. */
  async validateFiles(tenantId: string, patientId: string, fileIds: string[]): Promise<string[]> {
    const ids = [...new Set(fileIds)];
    if (ids.length === 0) return [];
    const rows = await this.db
      .select({ id: files.id, patientId: files.patientId, purpose: files.purpose })
      .from(files)
      .where(and(eq(files.tenantId, tenantId), inArray(files.id, ids)));
    const invalid = (message: string) => new AppError(400, 'JOURNEY_INVALID_FILE', message);
    if (rows.length !== ids.length) throw invalid('Arquivo não encontrado. Envie o arquivo novamente.');
    for (const f of rows) {
      if (!f.purpose.startsWith('journey.')) throw invalid('Este arquivo não foi enviado para a jornada.');
      if (f.patientId !== patientId) throw invalid('Este arquivo não pertence a este paciente.');
    }
    return ids;
  }

  /**
   * Completes a task (check, reading "Li e entendi", upload with `fileIds`). Idempotent.
   */
  async completeTask(tenantId: string, row: JourneyCaseRow, task: JourneyCaseTaskRow, actor: Actor, fileIds?: string[]): Promise<JourneyCaseTaskRow> {
    this.assertCaseOpen(row);
    const wanted = fileIds ?? [];
    if (task.kind === 'upload') {
      const ids = await this.validateFiles(tenantId, row.patientId, wanted);
      const existing = await loadTaskFiles(this.db, tenantId, [task.id]);
      if (ids.length === 0 && (existing.get(task.id)?.length ?? 0) === 0) {
        throw Errors.validation('Envie o arquivo para concluir esta orientação.', [
          { path: 'body.fileIds', message: 'Envie pelo menos um arquivo.' },
        ]);
      }
      if (ids.length > 0) {
        await this.db
          .insert(journeyCaseTaskFiles)
          .values(ids.map((fileId) => ({ tenantId, taskId: task.id, fileId, attachedBy: actor.id })))
          .onConflictDoNothing();
      }
    } else if (wanted.length > 0) {
      throw Errors.validation('Esta orientação não recebe arquivos.', [{ path: 'body.fileIds', message: 'Não envie arquivos para esta orientação.' }]);
    }
    let updated = task;
    if (!task.completedAt) {
      const [u] = await this.db
        .update(journeyCaseTasks)
        .set({ completedAt: new Date(), completedBy: actor.id })
        .where(and(eq(journeyCaseTasks.tenantId, tenantId), eq(journeyCaseTasks.id, task.id)))
        .returning();
      updated = u!;
    }
    this.broadcast(row, 'task.completed');
    return updated;
  }

  async uncompleteTask(
    tenantId: string,
    row: JourneyCaseRow,
    task: JourneyCaseTaskRow,
    opts: { allowUpload: boolean },
  ): Promise<JourneyCaseTaskRow> {
    this.assertCaseOpen(row);
    if (task.kind === 'upload' && !opts.allowUpload) {
      throw new AppError(409, 'JOURNEY_TASK_NOT_UNDOABLE', 'Orientações de envio de arquivo não podem ser desmarcadas.');
    }
    if (!task.completedAt) return task;
    const [u] = await this.db
      .update(journeyCaseTasks)
      .set({ completedAt: null, completedBy: null })
      .where(and(eq(journeyCaseTasks.tenantId, tenantId), eq(journeyCaseTasks.id, task.id)))
      .returning();
    this.broadcast(row, 'task.uncompleted');
    return u!;
  }

  /**
   * Attaches files to an exam → `submitted`. Patients: emits `journey.exam.submitted` and notifies
   * the team (admin/staff + the case surgeon) when enabled.
   */
  async attachExamFiles(
    tenantId: string,
    row: JourneyCaseRow,
    exam: JourneyCaseExamRow,
    actor: Actor,
    fileIds: string[],
  ): Promise<JourneyCaseExamRow> {
    this.assertCaseOpen(row);
    const settings = await this.settings(tenantId);
    const byPatient = actor.role === 'patient';
    if (byPatient && !settings.patientExamUpload) {
      throw new AppError(403, 'JOURNEY_UPLOAD_DISABLED', 'O envio de exames pelo app está desativado nesta clínica.');
    }
    if (exam.status === 'approved') throw new AppError(409, 'JOURNEY_EXAM_APPROVED', 'Este exame já foi aprovado.');
    const ids = await this.validateFiles(tenantId, row.patientId, fileIds);
    const existing = (await loadExamFiles(this.db, tenantId, [exam.id])).get(exam.id) ?? [];
    const known = new Set(existing.map((a) => a.file.id));
    const fresh = ids.filter((id) => !known.has(id));
    if (existing.length + fresh.length > settings.maxFilesPerExam) {
      throw Errors.validation(`Cada exame aceita no máximo ${settings.maxFilesPerExam} arquivos.`, [
        { path: 'body.fileIds', message: `Máximo de ${settings.maxFilesPerExam} arquivos por exame.` },
      ]);
    }
    const updated = await this.db.transaction(async (tx) => {
      if (fresh.length > 0) {
        await tx
          .insert(journeyCaseExamFiles)
          .values(fresh.map((fileId) => ({ tenantId, examId: exam.id, fileId, attachedBy: actor.id })))
          .onConflictDoNothing();
      }
      const [u] = await tx
        .update(journeyCaseExams)
        .set({ status: 'submitted', submittedAt: new Date() })
        .where(and(eq(journeyCaseExams.tenantId, tenantId), eq(journeyCaseExams.id, exam.id)))
        .returning();
      return u!;
    });
    await this.syncStages(tenantId, row, await this.clock(tenantId));
    this.broadcast(row, 'exam.submitted');
    if (byPatient) {
      await this.ctx.events.emit('journey.exam.submitted', {
        tenantId,
        caseId: row.id,
        patientId: row.patientId,
        examId: exam.id,
        examName: exam.name,
      });
      if (settings.notifyStaffOnExamSubmitted) {
        const patient = await this.requirePatient(tenantId, row.patientId);
        await this.ctx.notify.notify({
          tenantId,
          roles: ['admin', 'staff'],
          userIds: row.surgeonId ? [row.surgeonId] : [],
          type: 'journey.exam.submitted',
          ...messages.examSubmitted(patient.name, exam.name),
          url: staffCaseUrl(row.patientId),
          data: { caseId: row.id, examId: exam.id, patientId: row.patientId },
          tag: `journey-exam-${exam.id}`,
        });
      }
    }
    return updated;
  }

  /** Approves or rejects an exam and notifies the patient. */
  async reviewExam(
    tenantId: string,
    row: JourneyCaseRow,
    exam: JourneyCaseExamRow,
    actor: Actor,
    decision: 'approve' | 'reject',
    reason?: string,
  ): Promise<JourneyCaseExamRow> {
    this.assertCaseOpen(row);
    if (decision === 'reject' && exam.status === 'pending') {
      throw new AppError(409, 'JOURNEY_EXAM_NOT_SUBMITTED', 'Este exame ainda não foi enviado.');
    }
    const now = new Date();
    const [updated] = await this.db
      .update(journeyCaseExams)
      .set(
        decision === 'approve'
          ? { status: 'approved', reviewedAt: now, reviewedBy: actor.id, rejectionReason: null }
          : { status: 'rejected', reviewedAt: now, reviewedBy: actor.id, rejectionReason: reason?.trim() || null },
      )
      .where(and(eq(journeyCaseExams.tenantId, tenantId), eq(journeyCaseExams.id, exam.id)))
      .returning();
    await this.syncStages(tenantId, row, await this.clock(tenantId));
    this.broadcast(row, 'exam.reviewed');
    const msg = decision === 'approve' ? messages.examApproved(exam.name) : messages.examRejected(exam.name, reason?.trim() ?? '');
    await this.ctx.notify.notify({
      tenantId,
      userIds: [row.patientId],
      type: decision === 'approve' ? 'journey.exam.approved' : 'journey.exam.rejected',
      ...msg,
      url: PATIENT_URLS.exams,
      data: { caseId: row.id, examId: exam.id },
      tag: `journey-exam-${exam.id}`,
    });
    return updated!;
  }

  // ----------------------------------------------------------------------------------------------
  // Agenda integration (event `agenda.appointment.changed`)
  // ----------------------------------------------------------------------------------------------

  /**
   * Surgery appointments update the linked case (by `caseId`, by the stored appointment id, or the
   * patient's active case without a date): surgery date, admission time, location and due dates.
   * A cancelled linked appointment clears the date (unless the surgery already happened).
   */
  async applyAgendaAppointment(e: {
    tenantId: string;
    appointmentId: string;
    change: 'created' | 'updated' | 'cancelled';
    fromGoogle: boolean;
    patientId: string | null;
    kind: string;
    status: string;
    startsAt: string;
    admissionAt: string | null;
    locationName: string | null;
    caseId: string | null;
  }): Promise<JourneyCaseRow | null> {
    if (e.kind !== 'surgery') return null;
    if (!(await this.ctx.modules.isEnabled(e.tenantId, 'journey'))) return null;
    const tenantId = e.tenantId;
    const startsAt = new Date(e.startsAt);
    if (Number.isNaN(startsAt.getTime())) return null;

    let row: JourneyCaseRow | null = null;
    if (e.caseId) {
      const found = await this.findCase(tenantId, e.caseId);
      if (!found || !isActiveStatus(found.status)) return null;
      if (e.patientId && found.patientId !== e.patientId) return null;
      row = found;
    } else if (e.patientId) {
      const active = await this.findActiveCase(tenantId, e.patientId);
      if (!active) return null;
      const linked = active.surgeryAppointmentId === e.appointmentId;
      const sameDate = !active.surgeryAppointmentId && active.surgeryAt?.getTime() === startsAt.getTime();
      if (linked || sameDate || !active.surgeryAt) row = active;
    }
    if (!row) return null;

    const timeZone = await this.timezone(tenantId);
    const now = new Date();
    const cancelled = e.change === 'cancelled' || e.status === 'cancelled';
    let set: Partial<typeof journeyCases.$inferInsert>;
    let surgeryChanged = false;

    if (cancelled) {
      const linked = row.surgeryAppointmentId === e.appointmentId || row.surgeryAt?.getTime() === startsAt.getTime();
      if (!linked || !row.surgeryAt) return null;
      if (row.surgeryAt.getTime() <= now.getTime()) return null; // surgery already happened: keep history
      set = { surgeryAt: null, surgeryAppointmentId: null };
      if (row.status === 'surgery_scheduled') set.status = 'pre_op';
      surgeryChanged = true;
    } else {
      if (e.status === 'no_show') return null;
      const admissionTime = e.admissionAt ? formatTime(new Date(e.admissionAt), timeZone) : row.admissionTime;
      const location = e.locationName?.trim() || row.location;
      surgeryChanged = !sameInstant(row.surgeryAt, startsAt);
      set = {};
      if (surgeryChanged) set.surgeryAt = startsAt;
      if (row.surgeryAppointmentId !== e.appointmentId) set.surgeryAppointmentId = e.appointmentId;
      if (admissionTime !== row.admissionTime) set.admissionTime = admissionTime;
      if (location !== row.location) set.location = location;
      if ((row.status === 'evaluation' || row.status === 'pre_op') && startsAt.getTime() > now.getTime()) set.status = 'surgery_scheduled';
      if (row.status === 'post_op' && startsAt.getTime() > now.getTime()) set.status = 'surgery_scheduled';
      if (Object.keys(set).length === 0) return row;
    }

    const updated = await this.db.transaction(async (tx) => {
      const [u] = await tx
        .update(journeyCases)
        .set(set)
        .where(and(eq(journeyCases.tenantId, tenantId), eq(journeyCases.id, row.id)))
        .returning();
      if (surgeryChanged) await this.recalcDueDates(tx, tenantId, row.id, u!.surgeryAt, timeZone);
      return u!;
    });
    const fresh = await this.refreshCase(tenantId, updated);
    await this.ctx.audit.log({
      tenantId,
      actorType: 'system',
      actorId: null,
      action: cancelled ? 'journey.case.surgery_unscheduled' : 'journey.case.surgery_synced',
      entity: 'journey_case',
      entityId: row.id,
      metadata: { appointmentId: e.appointmentId, change: e.change, fromGoogle: e.fromGoogle, surgeryAt: iso(fresh.surgeryAt) },
    });
    await this.emitCaseUpdated(fresh, 'case.surgery_synced');
    return fresh;
  }

  // ----------------------------------------------------------------------------------------------
  // Daily job (hourly tick per tenant)
  // ----------------------------------------------------------------------------------------------

  /** Advances statuses, syncs stage statuses of active cases and sends due-tomorrow reminders. */
  async tick(tenantId: string, now: Date = new Date()): Promise<{ advanced: number; reminders: number }> {
    const clock = await this.clock(tenantId, now);
    const advanced = await this.advanceStatuses(tenantId, { now });
    const active = await this.db
      .select()
      .from(journeyCases)
      .where(and(eq(journeyCases.tenantId, tenantId), inArray(journeyCases.status, [...ACTIVE_STATUSES])));
    const content = await loadContent(this.db, tenantId, active.map((r) => r.id));
    for (const row of active) await this.syncStages(tenantId, row, clock, content.get(row.id));

    let reminders = 0;
    const settings = await this.settings(tenantId);
    if (settings.taskReminders && zonedParts(now, clock.timeZone).hour >= settings.reminderHour) {
      reminders = await this.sendReminders(tenantId, clock);
    }
    return { advanced: advanced.length, reminders };
  }

  /** Pending tasks due tomorrow (clinic day) of active cases → one push per patient, once per due date. */
  async sendReminders(tenantId: string, clock: Clock): Promise<number> {
    const from = startOfLocalDay(clock.now, clock.timeZone, 1);
    const to = startOfLocalDay(clock.now, clock.timeZone, 2);
    const due = await this.db
      .select({ id: journeyCaseTasks.id, caseId: journeyCaseTasks.caseId, patientId: journeyCases.patientId })
      .from(journeyCaseTasks)
      .innerJoin(journeyCases, and(eq(journeyCases.id, journeyCaseTasks.caseId), eq(journeyCases.tenantId, tenantId)))
      .where(
        and(
          eq(journeyCaseTasks.tenantId, tenantId),
          inArray(journeyCases.status, [...ACTIVE_STATUSES]),
          isNull(journeyCaseTasks.completedAt),
          isNull(journeyCaseTasks.reminderSentAt),
          gte(journeyCaseTasks.dueAt, from),
          lt(journeyCaseTasks.dueAt, to),
        ),
      );
    if (due.length === 0) return 0;
    // Claim atomically (another worker may run the same tick).
    const claimed = await this.db
      .update(journeyCaseTasks)
      .set({ reminderSentAt: clock.now })
      .where(
        and(
          eq(journeyCaseTasks.tenantId, tenantId),
          inArray(journeyCaseTasks.id, due.map((d) => d.id)),
          isNull(journeyCaseTasks.reminderSentAt),
        ),
      )
      .returning({
        id: journeyCaseTasks.id,
        caseId: journeyCaseTasks.caseId,
        title: journeyCaseTasks.title,
        order: journeyCaseTasks.order,
        dueAt: journeyCaseTasks.dueAt,
      });
    const patientByCase = new Map(due.map((d) => [d.caseId, d.patientId]));
    const byPatient = new Map<string, { caseId: string; titles: { title: string; order: number }[]; dueAt: Date | null }>();
    for (const t of claimed) {
      const patientId = patientByCase.get(t.caseId);
      if (!patientId) continue;
      const entry = byPatient.get(patientId) ?? { caseId: t.caseId, titles: [], dueAt: null };
      entry.titles.push({ title: t.title, order: t.order });
      if (t.dueAt && (!entry.dueAt || t.dueAt.getTime() < entry.dueAt.getTime())) entry.dueAt = t.dueAt;
      byPatient.set(patientId, entry);
    }
    let sent = 0;
    for (const [patientId, entry] of byPatient) {
      const titles = entry.titles.sort((a, b) => a.order - b.order).map((x) => x.title);
      await this.ctx.notify.notify({
        tenantId,
        userIds: [patientId],
        type: 'journey.task.reminder',
        ...messages.taskReminder(titles),
        url: PATIENT_URLS.guidance,
        data: { caseId: entry.caseId, count: titles.length },
        tag: `journey-reminder-${entry.caseId}`,
      });
      // External channels (e.g. the WhatsApp `jr_orientacoes_pendentes` template) listen: no task titles.
      await this.ctx.events.emit('journey.task.reminder.sent', {
        tenantId,
        patientId,
        caseId: entry.caseId,
        count: titles.length,
        dueAt: (entry.dueAt ?? from).toISOString(),
      });
      sent++;
    }
    return sent;
  }
}
