/**
 * Clinic catalog: journey templates (stages, tasks, exams) and procedures. Cases copy template
 * content on creation, so editing a template never changes existing cases.
 */
import { and, asc, count, eq, inArray, max } from 'drizzle-orm';
import type {
  JourneyExamInputSchema,
  JourneyProcedureBodySchema,
  JourneyProcedureDto,
  JourneyProcedureUpdateBodySchema,
  JourneyStageInputSchema,
  JourneyTaskInputSchema,
  JourneyTaskPhase,
  JourneyTemplateBodySchema,
  JourneyTemplateDetailDto,
  JourneyTemplateSummaryDto,
  JourneyTemplateUpdateBodySchema,
} from '@jornada/shared';
import type { z } from 'zod';
import type { Db } from '../../core/db/client.js';
import { Errors } from '../../core/http/errors.js';
import { templateExamDto, templateStageDto, templateTaskDto } from './dto.js';
import type { DbLike } from './repo.js';
import {
  type JourneyTemplateRow,
  journeyCases,
  journeyProcedures,
  journeyTemplateExams,
  journeyTemplateStages,
  journeyTemplateTasks,
  journeyTemplates,
} from './schema.js';

type TemplateBody = z.output<typeof JourneyTemplateBodySchema>;
type TemplateUpdate = z.output<typeof JourneyTemplateUpdateBodySchema>;
type StageInput = z.output<typeof JourneyStageInputSchema>;
type TaskInput = z.output<typeof JourneyTaskInputSchema>;
type ExamInput = z.output<typeof JourneyExamInputSchema>;
type ProcedureBody = z.output<typeof JourneyProcedureBodySchema>;
type ProcedureUpdate = z.output<typeof JourneyProcedureUpdateBodySchema>;

function text(value: string | null | undefined): string | null {
  if (value === undefined || value === null) return null;
  const t = value.trim();
  return t === '' ? null : t;
}

function stageValues(tenantId: string, templateId: string, s: StageInput, order: number) {
  return {
    tenantId,
    templateId,
    order,
    title: s.title,
    description: text(s.description),
    kind: s.kind,
    offsetDays: s.offsetDays ?? null,
  };
}

function taskValues(tenantId: string, templateId: string, t: TaskInput, order: number) {
  return {
    tenantId,
    templateId,
    phase: t.phase,
    order,
    kind: t.kind,
    title: t.title,
    description: text(t.description),
    content: text(t.content),
    estimatedMinutes: t.estimatedMinutes ?? null,
    dueOffsetDays: t.dueOffsetDays ?? null,
    required: t.required ?? false,
    uploadCategory: t.kind === 'upload' ? text(t.uploadCategory) : null,
  };
}

function examValues(tenantId: string, templateId: string, e: ExamInput, order: number) {
  return { tenantId, templateId, order, name: e.name, instructions: text(e.instructions), required: e.required ?? true };
}

function sameIdSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const set = new Set(a);
  return set.size === a.length && b.every((id) => set.has(id));
}

export class JourneyTemplates {
  constructor(private readonly db: Db) {}

  // ---------------------------------------------------------------------------------------------- templates

  async requireTemplate(tenantId: string, id: string): Promise<JourneyTemplateRow> {
    const [row] = await this.db
      .select()
      .from(journeyTemplates)
      .where(and(eq(journeyTemplates.tenantId, tenantId), eq(journeyTemplates.id, id)))
      .limit(1);
    if (!row) throw Errors.notFound('Modelo de jornada não encontrado.');
    return row;
  }

  private async summaries(tenantId: string, rows: JourneyTemplateRow[]): Promise<JourneyTemplateSummaryDto[]> {
    const ids = rows.map((r) => r.id);
    if (ids.length === 0) return [];
    const [stageCounts, taskCounts, examCounts, procedures] = await Promise.all([
      this.db
        .select({ templateId: journeyTemplateStages.templateId, value: count() })
        .from(journeyTemplateStages)
        .where(and(eq(journeyTemplateStages.tenantId, tenantId), inArray(journeyTemplateStages.templateId, ids)))
        .groupBy(journeyTemplateStages.templateId),
      this.db
        .select({ templateId: journeyTemplateTasks.templateId, phase: journeyTemplateTasks.phase, value: count() })
        .from(journeyTemplateTasks)
        .where(and(eq(journeyTemplateTasks.tenantId, tenantId), inArray(journeyTemplateTasks.templateId, ids)))
        .groupBy(journeyTemplateTasks.templateId, journeyTemplateTasks.phase),
      this.db
        .select({ templateId: journeyTemplateExams.templateId, value: count() })
        .from(journeyTemplateExams)
        .where(and(eq(journeyTemplateExams.tenantId, tenantId), inArray(journeyTemplateExams.templateId, ids)))
        .groupBy(journeyTemplateExams.templateId),
      this.db
        .select({ id: journeyProcedures.id, name: journeyProcedures.name, templateId: journeyProcedures.defaultTemplateId })
        .from(journeyProcedures)
        .where(and(eq(journeyProcedures.tenantId, tenantId), inArray(journeyProcedures.defaultTemplateId, ids)))
        .orderBy(asc(journeyProcedures.name)),
    ]);
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      description: r.description,
      active: r.active,
      counts: {
        stages: Number(stageCounts.find((c) => c.templateId === r.id)?.value ?? 0),
        preTasks: Number(taskCounts.find((c) => c.templateId === r.id && c.phase === 'pre')?.value ?? 0),
        postTasks: Number(taskCounts.find((c) => c.templateId === r.id && c.phase === 'post')?.value ?? 0),
        exams: Number(examCounts.find((c) => c.templateId === r.id)?.value ?? 0),
      },
      procedures: procedures.filter((p) => p.templateId === r.id).map((p) => ({ id: p.id, name: p.name })),
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  async listTemplates(tenantId: string, includeInactive = true): Promise<JourneyTemplateSummaryDto[]> {
    const rows = await this.db
      .select()
      .from(journeyTemplates)
      .where(and(eq(journeyTemplates.tenantId, tenantId), ...(includeInactive ? [] : [eq(journeyTemplates.active, true)])))
      .orderBy(asc(journeyTemplates.name));
    return this.summaries(tenantId, rows);
  }

  async templateDetail(tenantId: string, id: string): Promise<JourneyTemplateDetailDto> {
    const row = await this.requireTemplate(tenantId, id);
    const [summary] = await this.summaries(tenantId, [row]);
    const [stages, tasks, exams] = await Promise.all([
      this.db
        .select()
        .from(journeyTemplateStages)
        .where(and(eq(journeyTemplateStages.tenantId, tenantId), eq(journeyTemplateStages.templateId, id)))
        .orderBy(asc(journeyTemplateStages.order), asc(journeyTemplateStages.createdAt)),
      this.db
        .select()
        .from(journeyTemplateTasks)
        .where(and(eq(journeyTemplateTasks.tenantId, tenantId), eq(journeyTemplateTasks.templateId, id)))
        .orderBy(asc(journeyTemplateTasks.phase), asc(journeyTemplateTasks.order), asc(journeyTemplateTasks.createdAt)),
      this.db
        .select()
        .from(journeyTemplateExams)
        .where(and(eq(journeyTemplateExams.tenantId, tenantId), eq(journeyTemplateExams.templateId, id)))
        .orderBy(asc(journeyTemplateExams.order), asc(journeyTemplateExams.createdAt)),
    ]);
    return {
      ...summary!,
      stages: stages.map(templateStageDto),
      tasks: tasks.map(templateTaskDto),
      exams: exams.map(templateExamDto),
    };
  }

  private async insertContent(db: DbLike, tenantId: string, templateId: string, body: Pick<TemplateBody, 'stages' | 'tasks' | 'exams'>) {
    if (body.stages.length > 0) {
      await db.insert(journeyTemplateStages).values(body.stages.map((s, i) => stageValues(tenantId, templateId, s, i)));
    }
    if (body.tasks.length > 0) {
      const perPhase: Record<string, number> = { pre: 0, post: 0 };
      await db.insert(journeyTemplateTasks).values(
        body.tasks.map((t) => {
          const order = perPhase[t.phase] ?? 0;
          perPhase[t.phase] = order + 1;
          return taskValues(tenantId, templateId, t, order);
        }),
      );
    }
    if (body.exams.length > 0) {
      await db.insert(journeyTemplateExams).values(body.exams.map((e, i) => examValues(tenantId, templateId, e, i)));
    }
  }

  async createTemplate(tenantId: string, body: TemplateBody): Promise<string> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(journeyTemplates)
        .values({ tenantId, name: body.name, description: text(body.description), active: body.active ?? true })
        .returning({ id: journeyTemplates.id });
      await this.insertContent(tx, tenantId, row!.id, body);
      return row!.id;
    });
  }

  /** Full replacement (metadata + content). */
  async replaceTemplate(tenantId: string, id: string, body: TemplateBody): Promise<void> {
    await this.requireTemplate(tenantId, id);
    await this.db.transaction(async (tx) => {
      await tx
        .update(journeyTemplates)
        .set({ name: body.name, description: text(body.description), ...(body.active !== undefined ? { active: body.active } : {}), updatedAt: new Date() })
        .where(and(eq(journeyTemplates.tenantId, tenantId), eq(journeyTemplates.id, id)));
      await tx.delete(journeyTemplateStages).where(and(eq(journeyTemplateStages.tenantId, tenantId), eq(journeyTemplateStages.templateId, id)));
      await tx.delete(journeyTemplateTasks).where(and(eq(journeyTemplateTasks.tenantId, tenantId), eq(journeyTemplateTasks.templateId, id)));
      await tx.delete(journeyTemplateExams).where(and(eq(journeyTemplateExams.tenantId, tenantId), eq(journeyTemplateExams.templateId, id)));
      await this.insertContent(tx, tenantId, id, body);
    });
  }

  async updateTemplateMeta(tenantId: string, id: string, patch: TemplateUpdate): Promise<void> {
    await this.requireTemplate(tenantId, id);
    const set: Partial<typeof journeyTemplates.$inferInsert> = { updatedAt: new Date() };
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.description !== undefined) set.description = text(patch.description);
    if (patch.active !== undefined) set.active = patch.active;
    await this.db.update(journeyTemplates).set(set).where(and(eq(journeyTemplates.tenantId, tenantId), eq(journeyTemplates.id, id)));
  }

  async deleteTemplate(tenantId: string, id: string): Promise<void> {
    await this.requireTemplate(tenantId, id);
    await this.db.delete(journeyTemplates).where(and(eq(journeyTemplates.tenantId, tenantId), eq(journeyTemplates.id, id)));
  }

  async duplicateTemplate(tenantId: string, id: string, name?: string): Promise<string> {
    const detail = await this.templateDetail(tenantId, id);
    return this.createTemplate(tenantId, {
      name: name ?? `${detail.name} (cópia)`,
      description: detail.description,
      active: detail.active,
      stages: detail.stages.map((s) => ({ title: s.title, description: s.description, kind: s.kind, offsetDays: s.offsetDays })),
      tasks: detail.tasks.map((t) => ({
        phase: t.phase,
        kind: t.kind,
        title: t.title,
        description: t.description,
        content: t.content,
        estimatedMinutes: t.estimatedMinutes,
        dueOffsetDays: t.dueOffsetDays,
        required: t.required,
        uploadCategory: t.uploadCategory,
      })),
      exams: detail.exams.map((e) => ({ name: e.name, instructions: e.instructions, required: e.required })),
    });
  }

  private async touch(tenantId: string, id: string): Promise<void> {
    await this.db
      .update(journeyTemplates)
      .set({ updatedAt: new Date() })
      .where(and(eq(journeyTemplates.tenantId, tenantId), eq(journeyTemplates.id, id)));
  }

  // ---------------------------------------------------------------------------------------------- template items

  async addStage(tenantId: string, templateId: string, input: StageInput): Promise<void> {
    await this.requireTemplate(tenantId, templateId);
    const [m] = await this.db
      .select({ v: max(journeyTemplateStages.order) })
      .from(journeyTemplateStages)
      .where(and(eq(journeyTemplateStages.tenantId, tenantId), eq(journeyTemplateStages.templateId, templateId)));
    await this.db.insert(journeyTemplateStages).values(stageValues(tenantId, templateId, input, (m?.v ?? -1) + 1));
    await this.touch(tenantId, templateId);
  }

  async updateStage(tenantId: string, templateId: string, itemId: string, patch: Partial<StageInput>): Promise<void> {
    await this.requireTemplate(tenantId, templateId);
    const set: Partial<typeof journeyTemplateStages.$inferInsert> = {};
    if (patch.title !== undefined) set.title = patch.title;
    if (patch.description !== undefined) set.description = text(patch.description);
    if (patch.kind !== undefined) set.kind = patch.kind;
    if (patch.offsetDays !== undefined) set.offsetDays = patch.offsetDays;
    const where = and(
      eq(journeyTemplateStages.tenantId, tenantId),
      eq(journeyTemplateStages.templateId, templateId),
      eq(journeyTemplateStages.id, itemId),
    );
    const [found] = await this.db.select({ id: journeyTemplateStages.id }).from(journeyTemplateStages).where(where).limit(1);
    if (!found) throw Errors.notFound('Etapa não encontrada.');
    if (Object.keys(set).length > 0) await this.db.update(journeyTemplateStages).set(set).where(where);
    await this.touch(tenantId, templateId);
  }

  async deleteStage(tenantId: string, templateId: string, itemId: string): Promise<void> {
    await this.requireTemplate(tenantId, templateId);
    const deleted = await this.db
      .delete(journeyTemplateStages)
      .where(
        and(
          eq(journeyTemplateStages.tenantId, tenantId),
          eq(journeyTemplateStages.templateId, templateId),
          eq(journeyTemplateStages.id, itemId),
        ),
      )
      .returning({ id: journeyTemplateStages.id });
    if (deleted.length === 0) throw Errors.notFound('Etapa não encontrada.');
    await this.touch(tenantId, templateId);
  }

  async reorderStages(tenantId: string, templateId: string, ids: string[]): Promise<void> {
    await this.requireTemplate(tenantId, templateId);
    const current = await this.db
      .select({ id: journeyTemplateStages.id })
      .from(journeyTemplateStages)
      .where(and(eq(journeyTemplateStages.tenantId, tenantId), eq(journeyTemplateStages.templateId, templateId)));
    if (!sameIdSet(current.map((r) => r.id), ids)) throw this.reorderMismatch();
    await this.db.transaction(async (tx) => {
      for (const [i, id] of ids.entries()) {
        await tx
          .update(journeyTemplateStages)
          .set({ order: i })
          .where(and(eq(journeyTemplateStages.tenantId, tenantId), eq(journeyTemplateStages.id, id)));
      }
    });
    await this.touch(tenantId, templateId);
  }

  async addTask(tenantId: string, templateId: string, input: TaskInput): Promise<void> {
    await this.requireTemplate(tenantId, templateId);
    const [m] = await this.db
      .select({ v: max(journeyTemplateTasks.order) })
      .from(journeyTemplateTasks)
      .where(
        and(
          eq(journeyTemplateTasks.tenantId, tenantId),
          eq(journeyTemplateTasks.templateId, templateId),
          eq(journeyTemplateTasks.phase, input.phase),
        ),
      );
    await this.db.insert(journeyTemplateTasks).values(taskValues(tenantId, templateId, input, (m?.v ?? -1) + 1));
    await this.touch(tenantId, templateId);
  }

  async updateTask(tenantId: string, templateId: string, itemId: string, patch: Partial<TaskInput>): Promise<void> {
    await this.requireTemplate(tenantId, templateId);
    const [task] = await this.db
      .select()
      .from(journeyTemplateTasks)
      .where(
        and(eq(journeyTemplateTasks.tenantId, tenantId), eq(journeyTemplateTasks.templateId, templateId), eq(journeyTemplateTasks.id, itemId)),
      )
      .limit(1);
    if (!task) throw Errors.notFound('Orientação não encontrada.');
    const set: Partial<typeof journeyTemplateTasks.$inferInsert> = {};
    if (patch.phase !== undefined && patch.phase !== task.phase) {
      const [m] = await this.db
        .select({ v: max(journeyTemplateTasks.order) })
        .from(journeyTemplateTasks)
        .where(
          and(eq(journeyTemplateTasks.tenantId, tenantId), eq(journeyTemplateTasks.templateId, templateId), eq(journeyTemplateTasks.phase, patch.phase)),
        );
      set.phase = patch.phase;
      set.order = (m?.v ?? -1) + 1;
    }
    if (patch.kind !== undefined) set.kind = patch.kind;
    if (patch.title !== undefined) set.title = patch.title;
    if (patch.description !== undefined) set.description = text(patch.description);
    if (patch.content !== undefined) set.content = text(patch.content);
    if (patch.estimatedMinutes !== undefined) set.estimatedMinutes = patch.estimatedMinutes;
    if (patch.dueOffsetDays !== undefined) set.dueOffsetDays = patch.dueOffsetDays;
    if (patch.required !== undefined) set.required = patch.required;
    if (patch.uploadCategory !== undefined) set.uploadCategory = text(patch.uploadCategory);
    if ((patch.kind ?? task.kind) !== 'upload' && task.uploadCategory !== null) set.uploadCategory = null;
    if (Object.keys(set).length > 0) await this.db.update(journeyTemplateTasks).set(set).where(and(eq(journeyTemplateTasks.tenantId, tenantId), eq(journeyTemplateTasks.id, task.id)));
    await this.touch(tenantId, templateId);
  }

  async deleteTask(tenantId: string, templateId: string, itemId: string): Promise<void> {
    await this.requireTemplate(tenantId, templateId);
    const deleted = await this.db
      .delete(journeyTemplateTasks)
      .where(
        and(eq(journeyTemplateTasks.tenantId, tenantId), eq(journeyTemplateTasks.templateId, templateId), eq(journeyTemplateTasks.id, itemId)),
      )
      .returning({ id: journeyTemplateTasks.id });
    if (deleted.length === 0) throw Errors.notFound('Orientação não encontrada.');
    await this.touch(tenantId, templateId);
  }

  async reorderTasks(tenantId: string, templateId: string, phase: JourneyTaskPhase, ids: string[]): Promise<void> {
    await this.requireTemplate(tenantId, templateId);
    const current = await this.db
      .select({ id: journeyTemplateTasks.id })
      .from(journeyTemplateTasks)
      .where(
        and(eq(journeyTemplateTasks.tenantId, tenantId), eq(journeyTemplateTasks.templateId, templateId), eq(journeyTemplateTasks.phase, phase)),
      );
    if (!sameIdSet(current.map((r) => r.id), ids)) throw this.reorderMismatch();
    await this.db.transaction(async (tx) => {
      for (const [i, id] of ids.entries()) {
        await tx.update(journeyTemplateTasks).set({ order: i }).where(and(eq(journeyTemplateTasks.tenantId, tenantId), eq(journeyTemplateTasks.id, id)));
      }
    });
    await this.touch(tenantId, templateId);
  }

  async addExam(tenantId: string, templateId: string, input: ExamInput): Promise<void> {
    await this.requireTemplate(tenantId, templateId);
    const [m] = await this.db
      .select({ v: max(journeyTemplateExams.order) })
      .from(journeyTemplateExams)
      .where(and(eq(journeyTemplateExams.tenantId, tenantId), eq(journeyTemplateExams.templateId, templateId)));
    await this.db.insert(journeyTemplateExams).values(examValues(tenantId, templateId, input, (m?.v ?? -1) + 1));
    await this.touch(tenantId, templateId);
  }

  async updateExam(tenantId: string, templateId: string, itemId: string, patch: Partial<ExamInput>): Promise<void> {
    await this.requireTemplate(tenantId, templateId);
    const set: Partial<typeof journeyTemplateExams.$inferInsert> = {};
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.instructions !== undefined) set.instructions = text(patch.instructions);
    if (patch.required !== undefined) set.required = patch.required;
    const where = and(
      eq(journeyTemplateExams.tenantId, tenantId),
      eq(journeyTemplateExams.templateId, templateId),
      eq(journeyTemplateExams.id, itemId),
    );
    const [found] = await this.db.select({ id: journeyTemplateExams.id }).from(journeyTemplateExams).where(where).limit(1);
    if (!found) throw Errors.notFound('Exame não encontrado.');
    if (Object.keys(set).length > 0) await this.db.update(journeyTemplateExams).set(set).where(where);
    await this.touch(tenantId, templateId);
  }

  async deleteExam(tenantId: string, templateId: string, itemId: string): Promise<void> {
    await this.requireTemplate(tenantId, templateId);
    const deleted = await this.db
      .delete(journeyTemplateExams)
      .where(
        and(eq(journeyTemplateExams.tenantId, tenantId), eq(journeyTemplateExams.templateId, templateId), eq(journeyTemplateExams.id, itemId)),
      )
      .returning({ id: journeyTemplateExams.id });
    if (deleted.length === 0) throw Errors.notFound('Exame não encontrado.');
    await this.touch(tenantId, templateId);
  }

  async reorderExams(tenantId: string, templateId: string, ids: string[]): Promise<void> {
    await this.requireTemplate(tenantId, templateId);
    const current = await this.db
      .select({ id: journeyTemplateExams.id })
      .from(journeyTemplateExams)
      .where(and(eq(journeyTemplateExams.tenantId, tenantId), eq(journeyTemplateExams.templateId, templateId)));
    if (!sameIdSet(current.map((r) => r.id), ids)) throw this.reorderMismatch();
    await this.db.transaction(async (tx) => {
      for (const [i, id] of ids.entries()) {
        await tx.update(journeyTemplateExams).set({ order: i }).where(and(eq(journeyTemplateExams.tenantId, tenantId), eq(journeyTemplateExams.id, id)));
      }
    });
    await this.touch(tenantId, templateId);
  }

  private reorderMismatch() {
    return Errors.validation('A lista precisa conter todos os itens, sem repetição.', [{ path: 'body.ids', message: 'Lista incompleta ou com repetições.' }]);
  }

  // ---------------------------------------------------------------------------------------------- procedures

  async listProcedures(tenantId: string, includeInactive = true): Promise<JourneyProcedureDto[]> {
    const rows = await this.db
      .select({ p: journeyProcedures, templateName: journeyTemplates.name })
      .from(journeyProcedures)
      .leftJoin(
        journeyTemplates,
        and(eq(journeyTemplates.id, journeyProcedures.defaultTemplateId), eq(journeyTemplates.tenantId, tenantId)),
      )
      .where(and(eq(journeyProcedures.tenantId, tenantId), ...(includeInactive ? [] : [eq(journeyProcedures.active, true)])))
      .orderBy(asc(journeyProcedures.name));
    const ids = rows.map((r) => r.p.id);
    const counts = ids.length
      ? await this.db
          .select({ procedureId: journeyCases.procedureId, value: count() })
          .from(journeyCases)
          .where(and(eq(journeyCases.tenantId, tenantId), inArray(journeyCases.procedureId, ids)))
          .groupBy(journeyCases.procedureId)
      : [];
    return rows.map(({ p, templateName }) => ({
      id: p.id,
      name: p.name,
      description: p.description,
      defaultTemplateId: p.defaultTemplateId,
      defaultTemplateName: templateName ?? null,
      active: p.active,
      casesCount: Number(counts.find((c) => c.procedureId === p.id)?.value ?? 0),
      createdAt: p.createdAt.toISOString(),
      updatedAt: p.updatedAt.toISOString(),
    }));
  }

  async procedureDto(tenantId: string, id: string): Promise<JourneyProcedureDto> {
    const found = (await this.listProcedures(tenantId, true)).find((p) => p.id === id);
    if (!found) throw Errors.notFound('Procedimento não encontrado.');
    return found;
  }

  async createProcedure(tenantId: string, body: ProcedureBody): Promise<string> {
    if (body.defaultTemplateId) await this.requireTemplate(tenantId, body.defaultTemplateId);
    const [row] = await this.db
      .insert(journeyProcedures)
      .values({
        tenantId,
        name: body.name,
        description: text(body.description),
        defaultTemplateId: body.defaultTemplateId ?? null,
        active: body.active ?? true,
      })
      .returning({ id: journeyProcedures.id });
    return row!.id;
  }

  async updateProcedure(tenantId: string, id: string, patch: ProcedureUpdate): Promise<void> {
    const set: Partial<typeof journeyProcedures.$inferInsert> = { updatedAt: new Date() };
    if (patch.name !== undefined) set.name = patch.name;
    if (patch.description !== undefined) set.description = text(patch.description);
    if (patch.active !== undefined) set.active = patch.active;
    if (patch.defaultTemplateId !== undefined) {
      if (patch.defaultTemplateId) await this.requireTemplate(tenantId, patch.defaultTemplateId);
      set.defaultTemplateId = patch.defaultTemplateId;
    }
    const updated = await this.db
      .update(journeyProcedures)
      .set(set)
      .where(and(eq(journeyProcedures.tenantId, tenantId), eq(journeyProcedures.id, id)))
      .returning({ id: journeyProcedures.id });
    if (updated.length === 0) throw Errors.notFound('Procedimento não encontrado.');
  }

  /** Deletes the procedure; cases keep their copied `procedure_name` (FK set null). */
  async deleteProcedure(tenantId: string, id: string): Promise<void> {
    const deleted = await this.db
      .delete(journeyProcedures)
      .where(and(eq(journeyProcedures.tenantId, tenantId), eq(journeyProcedures.id, id)))
      .returning({ id: journeyProcedures.id });
    if (deleted.length === 0) throw Errors.notFound('Procedimento não encontrado.');
  }
}
