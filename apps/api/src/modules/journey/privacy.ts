import { and, asc, eq, inArray } from 'drizzle-orm';
import type { ModuleContext, PatientDataInput } from '../../core/modules/types.js';
import { journeyCaseExams, journeyCaseStages, journeyCaseTasks, journeyCases } from './schema.js';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/**
 * LGPD export: the patient's journeys (cases, stages, tasks, exams). Exam/task files are listed in
 * the core part of the export (`files`). Anonymization keeps all of it: it is the clinical record.
 */
export async function exportJourneyPatientData(ctx: ModuleContext, { tenantId, patientId }: PatientDataInput): Promise<Record<string, unknown>> {
  const cases = await ctx.db
    .select()
    .from(journeyCases)
    .where(and(eq(journeyCases.tenantId, tenantId), eq(journeyCases.patientId, patientId)))
    .orderBy(asc(journeyCases.startedAt));
  const ids = cases.map((c) => c.id);
  if (ids.length === 0) return { cases: [] };
  const [stages, tasks, exams] = await Promise.all([
    ctx.db
      .select()
      .from(journeyCaseStages)
      .where(and(eq(journeyCaseStages.tenantId, tenantId), inArray(journeyCaseStages.caseId, ids)))
      .orderBy(asc(journeyCaseStages.order)),
    ctx.db
      .select()
      .from(journeyCaseTasks)
      .where(and(eq(journeyCaseTasks.tenantId, tenantId), inArray(journeyCaseTasks.caseId, ids)))
      .orderBy(asc(journeyCaseTasks.order)),
    ctx.db
      .select()
      .from(journeyCaseExams)
      .where(and(eq(journeyCaseExams.tenantId, tenantId), inArray(journeyCaseExams.caseId, ids)))
      .orderBy(asc(journeyCaseExams.order)),
  ]);
  return {
    cases: cases.map((c) => ({
      id: c.id,
      procedure: c.procedureName,
      status: c.status,
      surgeryAt: iso(c.surgeryAt),
      admissionTime: c.admissionTime,
      location: c.location,
      nextStepNote: c.nextStepNote,
      startedAt: iso(c.startedAt),
      completedAt: iso(c.completedAt),
      stages: stages
        .filter((s) => s.caseId === c.id)
        .map((s) => ({ title: s.title, kind: s.kind, status: s.status, dueAt: iso(s.dueAt), completedAt: iso(s.completedAt) })),
      tasks: tasks
        .filter((t) => t.caseId === c.id)
        .map((t) => ({
          title: t.title,
          phase: t.phase,
          kind: t.kind,
          description: t.description,
          content: t.content,
          dueAt: iso(t.dueAt),
          required: t.required,
          completedAt: iso(t.completedAt),
        })),
      exams: exams
        .filter((e) => e.caseId === c.id)
        .map((e) => ({
          name: e.name,
          instructions: e.instructions,
          status: e.status,
          rejectionReason: e.rejectionReason,
          submittedAt: iso(e.submittedAt),
          reviewedAt: iso(e.reviewedAt),
        })),
    })),
  };
}
