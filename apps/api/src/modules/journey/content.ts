/**
 * Team edits of a case's content: stages, tasks and exams (create, update, delete, reorder).
 * Due dates: `dueAt` set → manual date (kept when the surgery moves); `dueAt: null` → automatic
 * (surgery + offset). Every query filters by tenant and case.
 */
import { and, eq } from 'drizzle-orm';
import type {
  JourneyCaseExamCreateBodySchema,
  JourneyCaseExamUpdateBodySchema,
  JourneyCaseStageCreateBodySchema,
  JourneyCaseStageUpdateBodySchema,
  JourneyCaseTaskCreateBodySchema,
  JourneyCaseTaskUpdateBodySchema,
  JourneyTaskPhase,
} from '@jornada/shared';
import type { z } from 'zod';
import { AppError, Errors } from '../../core/http/errors.js';
import { type Actor, type JourneyDomain } from './domain.js';
import { PATIENT_URLS, messages } from './messages.js';
import {
  type JourneyCaseRow,
  journeyCaseExams,
  journeyCaseStages,
  journeyCaseTasks,
} from './schema.js';
import { addLocalDays } from './time.js';

type StageCreate = z.output<typeof JourneyCaseStageCreateBodySchema>;
type StageUpdate = z.output<typeof JourneyCaseStageUpdateBodySchema>;
type TaskCreate = z.output<typeof JourneyCaseTaskCreateBodySchema>;
type TaskUpdate = z.output<typeof JourneyCaseTaskUpdateBodySchema>;
type ExamCreate = z.output<typeof JourneyCaseExamCreateBodySchema>;
type ExamUpdate = z.output<typeof JourneyCaseExamUpdateBodySchema>;

function text(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const t = value.trim();
  return t === '' ? null : t;
}

function sameIdSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return set.size === a.length && b.every((id) => set.has(id));
}

function reorderMismatch(): AppError {
  return Errors.validation('A lista precisa conter todos os itens, sem repetição.', [{ path: 'body.ids', message: 'Lista incompleta ou com repetições.' }]);
}

export class JourneyCaseContent {
  constructor(private readonly domain: JourneyDomain) {}

  private get db() {
    return this.domain.db;
  }

  private async autoDue(tenantId: string, row: JourneyCaseRow, offset: number | null | undefined): Promise<Date | null> {
    if (!row.surgeryAt || offset === null || offset === undefined) return null;
    return addLocalDays(row.surgeryAt, offset, await this.domain.timezone(tenantId));
  }

  private async afterChange(tenantId: string, row: JourneyCaseRow): Promise<void> {
    await this.domain.syncStages(tenantId, row, await this.domain.clock(tenantId));
    this.domain.broadcast(row, 'content.updated');
  }

  // ---------------------------------------------------------------------------------------------- stages

  async addStage(tenantId: string, row: JourneyCaseRow, input: StageCreate): Promise<void> {
    const orders = await this.domain.nextOrders(this.db, tenantId, row.id);
    const manual = input.dueAt !== undefined && input.dueAt !== null;
    await this.db.insert(journeyCaseStages).values({
      tenantId,
      caseId: row.id,
      order: orders.stage,
      title: input.title,
      description: text(input.description),
      kind: input.kind,
      offsetDays: input.offsetDays ?? null,
      manualDate: manual,
      dueAt: manual ? new Date(input.dueAt!) : await this.autoDue(tenantId, row, input.offsetDays),
    });
    await this.afterChange(tenantId, row);
  }

  async updateStage(tenantId: string, row: JourneyCaseRow, stageId: string, patch: StageUpdate): Promise<void> {
    const stage = await this.domain.findStage(tenantId, row.id, stageId);
    const set: Partial<typeof journeyCaseStages.$inferInsert> = {};
    if (patch.title !== undefined) set.title = patch.title;
    if (patch.description !== undefined) set.description = text(patch.description);
    if (patch.kind !== undefined) set.kind = patch.kind;
    const offset = patch.offsetDays !== undefined ? patch.offsetDays : stage.offsetDays;
    if (patch.offsetDays !== undefined) set.offsetDays = patch.offsetDays;
    if (patch.dueAt !== undefined) {
      if (patch.dueAt === null) {
        set.manualDate = false;
        set.dueAt = await this.autoDue(tenantId, row, offset);
      } else {
        set.manualDate = true;
        set.dueAt = new Date(patch.dueAt);
      }
    } else if (patch.offsetDays !== undefined && !stage.manualDate) {
      set.dueAt = await this.autoDue(tenantId, row, offset);
    }
    if (patch.status !== undefined) {
      if (patch.status === 'auto') {
        set.statusLocked = false;
      } else {
        set.statusLocked = true;
        set.status = patch.status;
        set.completedAt = patch.status === 'done' ? (stage.completedAt ?? new Date()) : null;
      }
    }
    if (Object.keys(set).length > 0) {
      await this.db
        .update(journeyCaseStages)
        .set(set)
        .where(and(eq(journeyCaseStages.tenantId, tenantId), eq(journeyCaseStages.id, stage.id)));
    }
    await this.afterChange(tenantId, row);
  }

  async deleteStage(tenantId: string, row: JourneyCaseRow, stageId: string): Promise<void> {
    const stage = await this.domain.findStage(tenantId, row.id, stageId);
    await this.db.delete(journeyCaseStages).where(and(eq(journeyCaseStages.tenantId, tenantId), eq(journeyCaseStages.id, stage.id)));
    await this.afterChange(tenantId, row);
  }

  async reorderStages(tenantId: string, row: JourneyCaseRow, ids: string[]): Promise<void> {
    const current = await this.db
      .select({ id: journeyCaseStages.id })
      .from(journeyCaseStages)
      .where(and(eq(journeyCaseStages.tenantId, tenantId), eq(journeyCaseStages.caseId, row.id)));
    if (!sameIdSet(current.map((r) => r.id), ids)) throw reorderMismatch();
    await this.db.transaction(async (tx) => {
      for (const [i, id] of ids.entries()) {
        await tx.update(journeyCaseStages).set({ order: i }).where(and(eq(journeyCaseStages.tenantId, tenantId), eq(journeyCaseStages.id, id)));
      }
    });
    await this.afterChange(tenantId, row);
  }

  // ---------------------------------------------------------------------------------------------- tasks

  async addTask(tenantId: string, row: JourneyCaseRow, input: TaskCreate): Promise<void> {
    const orders = await this.domain.nextOrders(this.db, tenantId, row.id);
    const manual = input.dueAt !== undefined && input.dueAt !== null;
    await this.db.insert(journeyCaseTasks).values({
      tenantId,
      caseId: row.id,
      phase: input.phase,
      order: input.phase === 'pre' ? orders.pre : orders.post,
      kind: input.kind,
      title: input.title,
      description: text(input.description),
      content: text(input.content),
      estimatedMinutes: input.estimatedMinutes ?? null,
      dueOffsetDays: input.dueOffsetDays ?? null,
      manualDate: manual,
      dueAt: manual ? new Date(input.dueAt!) : await this.autoDue(tenantId, row, input.dueOffsetDays),
      required: input.required ?? false,
      uploadCategory: input.kind === 'upload' ? text(input.uploadCategory) : null,
    });
    await this.afterChange(tenantId, row);
  }

  async updateTask(tenantId: string, row: JourneyCaseRow, taskId: string, patch: TaskUpdate, actor: Actor): Promise<void> {
    const task = await this.domain.findTask(tenantId, row.id, taskId);
    const set: Partial<typeof journeyCaseTasks.$inferInsert> = {};
    if (patch.phase !== undefined && patch.phase !== task.phase) {
      const orders = await this.domain.nextOrders(this.db, tenantId, row.id);
      set.phase = patch.phase;
      set.order = patch.phase === 'pre' ? orders.pre : orders.post;
    }
    if (patch.kind !== undefined) set.kind = patch.kind;
    if (patch.title !== undefined) set.title = patch.title;
    if (patch.description !== undefined) set.description = text(patch.description);
    if (patch.content !== undefined) set.content = text(patch.content);
    if (patch.estimatedMinutes !== undefined) set.estimatedMinutes = patch.estimatedMinutes;
    if (patch.required !== undefined) set.required = patch.required;
    if (patch.uploadCategory !== undefined) set.uploadCategory = text(patch.uploadCategory);
    if ((patch.kind ?? task.kind) !== 'upload' && (patch.kind !== undefined || patch.uploadCategory !== undefined)) set.uploadCategory = null;
    const offset = patch.dueOffsetDays !== undefined ? patch.dueOffsetDays : task.dueOffsetDays;
    if (patch.dueOffsetDays !== undefined) set.dueOffsetDays = patch.dueOffsetDays;
    if (patch.dueAt !== undefined) {
      if (patch.dueAt === null) {
        set.manualDate = false;
        set.dueAt = await this.autoDue(tenantId, row, offset);
      } else {
        set.manualDate = true;
        set.dueAt = new Date(patch.dueAt);
      }
    } else if (patch.dueOffsetDays !== undefined && !task.manualDate) {
      set.dueAt = await this.autoDue(tenantId, row, offset);
    }
    if (set.dueAt !== undefined && (set.dueAt?.getTime() ?? null) !== (task.dueAt?.getTime() ?? null)) set.reminderSentAt = null;
    if (patch.completed !== undefined) {
      if (patch.completed && !task.completedAt) {
        set.completedAt = new Date();
        set.completedBy = actor.id;
      } else if (!patch.completed && task.completedAt) {
        set.completedAt = null;
        set.completedBy = null;
      }
    }
    if (Object.keys(set).length > 0) {
      await this.db.update(journeyCaseTasks).set(set).where(and(eq(journeyCaseTasks.tenantId, tenantId), eq(journeyCaseTasks.id, task.id)));
    }
    await this.afterChange(tenantId, row);
  }

  async deleteTask(tenantId: string, row: JourneyCaseRow, taskId: string): Promise<void> {
    const task = await this.domain.findTask(tenantId, row.id, taskId);
    await this.db.delete(journeyCaseTasks).where(and(eq(journeyCaseTasks.tenantId, tenantId), eq(journeyCaseTasks.id, task.id)));
    await this.afterChange(tenantId, row);
  }

  async reorderTasks(tenantId: string, row: JourneyCaseRow, phase: JourneyTaskPhase, ids: string[]): Promise<void> {
    const current = await this.db
      .select({ id: journeyCaseTasks.id })
      .from(journeyCaseTasks)
      .where(and(eq(journeyCaseTasks.tenantId, tenantId), eq(journeyCaseTasks.caseId, row.id), eq(journeyCaseTasks.phase, phase)));
    if (!sameIdSet(current.map((r) => r.id), ids)) throw reorderMismatch();
    await this.db.transaction(async (tx) => {
      for (const [i, id] of ids.entries()) {
        await tx.update(journeyCaseTasks).set({ order: i }).where(and(eq(journeyCaseTasks.tenantId, tenantId), eq(journeyCaseTasks.id, id)));
      }
    });
    await this.afterChange(tenantId, row);
  }

  // ---------------------------------------------------------------------------------------------- exams

  async addExam(tenantId: string, row: JourneyCaseRow, input: ExamCreate): Promise<void> {
    const orders = await this.domain.nextOrders(this.db, tenantId, row.id);
    await this.db.insert(journeyCaseExams).values({
      tenantId,
      caseId: row.id,
      order: orders.exam,
      name: input.name,
      instructions: text(input.instructions),
      required: input.required ?? true,
    });
    await this.afterChange(tenantId, row);
  }

  async updateExam(tenantId: string, row: JourneyCaseRow, examId: string, patch: ExamUpdate): Promise<{ resent: boolean }> {
    const exam = await this.domain.findExam(tenantId, row.id, examId);
    const set: Partial<typeof journeyCaseExams.$inferInsert> = {};
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.instructions !== undefined) set.instructions = text(patch.instructions);
    if (patch.required !== undefined) set.required = patch.required;
    const resent = patch.status === 'pending' && exam.status !== 'pending';
    if (resent) {
      set.status = 'pending';
      set.rejectionReason = null;
      set.reviewedAt = null;
      set.reviewedBy = null;
      set.submittedAt = null;
    }
    if (Object.keys(set).length > 0) {
      await this.db.update(journeyCaseExams).set(set).where(and(eq(journeyCaseExams.tenantId, tenantId), eq(journeyCaseExams.id, exam.id)));
    }
    await this.afterChange(tenantId, row);
    if (resent) {
      await this.domain.ctx.notify.notify({
        tenantId,
        userIds: [row.patientId],
        type: 'journey.exam.resend',
        ...messages.examResend(patch.name ?? exam.name),
        url: PATIENT_URLS.exams,
        data: { caseId: row.id, examId: exam.id },
        tag: `journey-exam-${exam.id}`,
      });
    }
    return { resent };
  }

  async deleteExam(tenantId: string, row: JourneyCaseRow, examId: string): Promise<void> {
    const exam = await this.domain.findExam(tenantId, row.id, examId);
    await this.db.delete(journeyCaseExams).where(and(eq(journeyCaseExams.tenantId, tenantId), eq(journeyCaseExams.id, exam.id)));
    await this.afterChange(tenantId, row);
  }

  async reorderExams(tenantId: string, row: JourneyCaseRow, ids: string[]): Promise<void> {
    const current = await this.db
      .select({ id: journeyCaseExams.id })
      .from(journeyCaseExams)
      .where(and(eq(journeyCaseExams.tenantId, tenantId), eq(journeyCaseExams.caseId, row.id)));
    if (!sameIdSet(current.map((r) => r.id), ids)) throw reorderMismatch();
    await this.db.transaction(async (tx) => {
      for (const [i, id] of ids.entries()) {
        await tx
          .update(journeyCaseExams)
          .set({ order: i })
          .where(and(eq(journeyCaseExams.tenantId, tenantId), eq(journeyCaseExams.id, id)));
      }
    });
    await this.afterChange(tenantId, row);
  }
}
