/**
 * Team endpoints (`/api/m/journey/*`): case list, case detail, case edits (fields, stages, tasks,
 * exams), exam review, dashboard stats and the patient's case history.
 * Permissions: `journey.cases.read` (read), `journey.cases.manage` (writes),
 * `journey.exams.review` (approve/reject). Every write and every case detail read is audited.
 */
import { z } from 'zod';
import {
  JOURNEY_CASE_STATUS_LABELS,
  JourneyApplyTemplateBodySchema,
  JourneyAttachFilesBodySchema,
  JourneyCaseDetailDtoSchema,
  JourneyCaseExamCreateBodySchema,
  JourneyCaseExamUpdateBodySchema,
  JourneyCaseListQuerySchema,
  JourneyCaseListResponseSchema,
  JourneyCaseStageCreateBodySchema,
  JourneyCaseStageUpdateBodySchema,
  JourneyCaseTaskCreateBodySchema,
  JourneyCaseTaskUpdateBodySchema,
  JourneyCreateCaseBodySchema,
  JourneyPatientCasesResponseSchema,
  JourneyPatientSummaryResponseSchema,
  JourneyReorderBodySchema,
  JourneyReorderTasksBodySchema,
  JourneyReviewExamBodySchema,
  JourneyStatsDtoSchema,
  JourneyUpdateCaseBodySchema,
} from '@jornada/shared';
import type { FastifyRequest } from 'fastify';
import { auditActor, auditPatientRead, searchAuditMetadata } from '../../../core/audit/index.js';
import { requirePermission } from '../../../core/http/guards.js';
import type { ZodFastifyInstance } from '../../../core/modules/types.js';
import type { JourneyCaseContent } from '../content.js';
import type { JourneyDomain } from '../domain.js';
import { actorOf } from './views.js';

const CaseParams = z.object({ id: z.uuid() });
const StageParams = CaseParams.extend({ stageId: z.uuid() });
const TaskParams = CaseParams.extend({ taskId: z.uuid() });
const ExamParams = CaseParams.extend({ examId: z.uuid() });
const PatientParams = z.object({ patientId: z.uuid() });

const detail = { 200: JourneyCaseDetailDtoSchema };
const created = { 201: JourneyCaseDetailDtoSchema };

export async function registerStaffRoutes(app: ZodFastifyInstance, domain: JourneyDomain, content: JourneyCaseContent): Promise<void> {
  const read = requirePermission('journey.cases.read');
  const manage = requirePermission('journey.cases.manage');
  const review = requirePermission('journey.exams.review');

  async function audit(request: FastifyRequest, action: string, entity: string, entityId: string, metadata: Record<string, unknown> = {}) {
    await domain.ctx.audit.log({ ...auditActor(request), action, entity, entityId, metadata });
  }

  /** Loads the case (tenant-scoped, 404 otherwise). */
  async function loadCase(request: FastifyRequest, id: string) {
    return domain.requireCase(request.user.tenantId, id);
  }

  /** Loads the case and requires it to be active (409 JOURNEY_CASE_CLOSED otherwise). */
  async function loadOpenCase(request: FastifyRequest, id: string) {
    const row = await loadCase(request, id);
    domain.assertCaseOpen(row);
    return row;
  }

  /** Fresh case detail after a change. */
  async function detailOf(tenantId: string, id: string) {
    const row = await domain.requireCase(tenantId, id);
    return domain.caseDetail(tenantId, row);
  }

  // ---------------------------------------------------------------------------------------------- dashboard & lists

  app.get('/stats', { onRequest: read, schema: { response: { 200: JourneyStatsDtoSchema } } }, async (request) =>
    domain.stats(request.user.tenantId),
  );

  app.get(
    '/cases',
    { onRequest: read, schema: { querystring: JourneyCaseListQuerySchema, response: { 200: JourneyCaseListResponseSchema } } },
    async (request) => {
      const result = await domain.listCases(request.user.tenantId, request.query);
      // A search by name is a targeted lookup of health data: audited (the dashboard list is not).
      if (request.query.q?.trim()) {
        await auditPatientRead(domain.ctx.audit, request, {
          action: 'journey.case.search',
          entity: 'journey_case',
          metadata: searchAuditMetadata(request.query.q, [...new Set(result.items.map((c) => c.patient.id))]),
        });
      }
      return result;
    },
  );

  app.get(
    '/patients/:patientId/cases',
    { onRequest: read, schema: { params: PatientParams, response: { 200: JourneyPatientCasesResponseSchema } } },
    async (request) => {
      const tenantId = request.user.tenantId;
      await domain.requirePatient(tenantId, request.params.patientId);
      const result = await domain.patientCases(tenantId, request.params.patientId);
      await auditPatientRead(domain.ctx.audit, request, { action: 'journey.patient_cases.view', patientId: request.params.patientId });
      return result;
    },
  );

  /**
   * Summary of the patient's active case for the web slot `patient.summary` (chat, agenda, patient
   * record). Same data as the `journey` service + phase key/postOpDay; `{ summary: null }` without
   * an active case. Audited (`journey.patient_summary.view`): it is health data of one patient.
   */
  app.get(
    '/patients/:patientId/summary',
    { onRequest: read, schema: { params: PatientParams, response: { 200: JourneyPatientSummaryResponseSchema } } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const { patientId } = request.params;
      const cases = await domain.patientCases(tenantId, patientId);
      await auditPatientRead(domain.ctx.audit, request, { action: 'journey.patient_summary.view', patientId });
      const current = cases.currentCaseId ? cases.items.find((c) => c.id === cases.currentCaseId) : undefined;
      const summary = current ? (await domain.summaries(tenantId, [patientId])).get(patientId) : undefined;
      if (!current || !summary || summary.caseId !== current.id) return { summary: null };
      return {
        summary: {
          ...summary,
          statusLabel: JOURNEY_CASE_STATUS_LABELS[summary.status],
          phase: current.phase,
          phaseLabel: current.phase.label,
          phaseTone: current.phase.tone,
        },
      };
    },
  );

  // ---------------------------------------------------------------------------------------------- cases

  app.post(
    '/cases',
    { onRequest: manage, schema: { body: JourneyCreateCaseBodySchema, response: created } },
    async (request, reply) => {
      const tenantId = request.user.tenantId;
      const row = await domain.createCase(tenantId, actorOf(request), request.body);
      await audit(request, 'journey.case.create', 'journey_case', row.id, {
        patientId: row.patientId,
        procedureName: row.procedureName,
        templateId: row.templateId,
        surgeryAt: row.surgeryAt?.toISOString() ?? null,
      });
      reply.code(201);
      return domain.caseDetail(tenantId, row);
    },
  );

  app.get('/cases/:id', { onRequest: read, schema: { params: CaseParams, response: detail } }, async (request) => {
    const tenantId = request.user.tenantId;
    const row = await domain.refreshCase(tenantId, await loadCase(request, request.params.id));
    await audit(request, 'journey.case.view', 'journey_case', row.id, { patientId: row.patientId });
    return domain.caseDetail(tenantId, row);
  });

  app.patch(
    '/cases/:id',
    { onRequest: manage, schema: { params: CaseParams, body: JourneyUpdateCaseBodySchema, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const row = await loadCase(request, request.params.id);
      const { row: updated, changed } = await domain.updateCase(tenantId, actorOf(request), row, request.body);
      if (changed.length > 0) {
        await audit(request, 'journey.case.update', 'journey_case', row.id, {
          patientId: row.patientId,
          changed,
          ...(changed.includes('surgeryAt')
            ? { surgeryAtFrom: row.surgeryAt?.toISOString() ?? null, surgeryAtTo: updated.surgeryAt?.toISOString() ?? null }
            : {}),
          ...(changed.includes('status') ? { statusFrom: row.status, statusTo: updated.status } : {}),
        });
      }
      return domain.caseDetail(tenantId, updated);
    },
  );

  app.post(
    '/cases/:id/template',
    { onRequest: manage, schema: { params: CaseParams, body: JourneyApplyTemplateBodySchema, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const row = await loadCase(request, request.params.id);
      domain.assertCaseOpen(row);
      const updated = await domain.applyTemplate(tenantId, row, request.body.templateId);
      await audit(request, 'journey.case.apply_template', 'journey_case', row.id, { templateId: request.body.templateId });
      return domain.caseDetail(tenantId, updated);
    },
  );

  // ---------------------------------------------------------------------------------------------- stages

  app.post(
    '/cases/:id/stages',
    { onRequest: manage, schema: { params: CaseParams, body: JourneyCaseStageCreateBodySchema, response: created } },
    async (request, reply) => {
      const tenantId = request.user.tenantId;
      const row = await loadOpenCase(request, request.params.id);
      await content.addStage(tenantId, row, request.body);
      await audit(request, 'journey.stage.create', 'journey_case', row.id, { title: request.body.title });
      reply.code(201);
      return detailOf(tenantId, row.id);
    },
  );

  app.patch(
    '/cases/:id/stages/:stageId',
    { onRequest: manage, schema: { params: StageParams, body: JourneyCaseStageUpdateBodySchema, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const row = await loadOpenCase(request, request.params.id);
      await content.updateStage(tenantId, row, request.params.stageId, request.body);
      await audit(request, 'journey.stage.update', 'journey_case_stage', request.params.stageId, {
        caseId: row.id,
        fields: Object.keys(request.body),
      });
      return detailOf(tenantId, row.id);
    },
  );

  app.delete(
    '/cases/:id/stages/:stageId',
    { onRequest: manage, schema: { params: StageParams, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const row = await loadOpenCase(request, request.params.id);
      await content.deleteStage(tenantId, row, request.params.stageId);
      await audit(request, 'journey.stage.delete', 'journey_case_stage', request.params.stageId, { caseId: row.id });
      return detailOf(tenantId, row.id);
    },
  );

  app.put(
    '/cases/:id/stages/order',
    { onRequest: manage, schema: { params: CaseParams, body: JourneyReorderBodySchema, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const row = await loadOpenCase(request, request.params.id);
      await content.reorderStages(tenantId, row, request.body.ids);
      return detailOf(tenantId, row.id);
    },
  );

  // ---------------------------------------------------------------------------------------------- tasks

  app.post(
    '/cases/:id/tasks',
    { onRequest: manage, schema: { params: CaseParams, body: JourneyCaseTaskCreateBodySchema, response: created } },
    async (request, reply) => {
      const tenantId = request.user.tenantId;
      const row = await loadOpenCase(request, request.params.id);
      await content.addTask(tenantId, row, request.body);
      await audit(request, 'journey.task.create', 'journey_case', row.id, { title: request.body.title, phase: request.body.phase });
      reply.code(201);
      return detailOf(tenantId, row.id);
    },
  );

  app.patch(
    '/cases/:id/tasks/:taskId',
    { onRequest: manage, schema: { params: TaskParams, body: JourneyCaseTaskUpdateBodySchema, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const row = await loadOpenCase(request, request.params.id);
      await content.updateTask(tenantId, row, request.params.taskId, request.body, actorOf(request));
      await audit(request, 'journey.task.update', 'journey_case_task', request.params.taskId, {
        caseId: row.id,
        fields: Object.keys(request.body),
      });
      return detailOf(tenantId, row.id);
    },
  );

  app.delete(
    '/cases/:id/tasks/:taskId',
    { onRequest: manage, schema: { params: TaskParams, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const row = await loadOpenCase(request, request.params.id);
      await content.deleteTask(tenantId, row, request.params.taskId);
      await audit(request, 'journey.task.delete', 'journey_case_task', request.params.taskId, { caseId: row.id });
      return detailOf(tenantId, row.id);
    },
  );

  app.put(
    '/cases/:id/tasks/order',
    { onRequest: manage, schema: { params: CaseParams, body: JourneyReorderTasksBodySchema, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const row = await loadOpenCase(request, request.params.id);
      await content.reorderTasks(tenantId, row, request.body.phase, request.body.ids);
      return detailOf(tenantId, row.id);
    },
  );

  // ---------------------------------------------------------------------------------------------- exams

  app.post(
    '/cases/:id/exams',
    { onRequest: manage, schema: { params: CaseParams, body: JourneyCaseExamCreateBodySchema, response: created } },
    async (request, reply) => {
      const tenantId = request.user.tenantId;
      const row = await loadOpenCase(request, request.params.id);
      await content.addExam(tenantId, row, request.body);
      await audit(request, 'journey.exam.create', 'journey_case', row.id, { name: request.body.name });
      reply.code(201);
      return detailOf(tenantId, row.id);
    },
  );

  app.patch(
    '/cases/:id/exams/:examId',
    { onRequest: manage, schema: { params: ExamParams, body: JourneyCaseExamUpdateBodySchema, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const row = await loadOpenCase(request, request.params.id);
      const { resent } = await content.updateExam(tenantId, row, request.params.examId, request.body);
      await audit(request, resent ? 'journey.exam.request_resend' : 'journey.exam.update', 'journey_case_exam', request.params.examId, {
        caseId: row.id,
        fields: Object.keys(request.body),
      });
      return detailOf(tenantId, row.id);
    },
  );

  app.delete(
    '/cases/:id/exams/:examId',
    { onRequest: manage, schema: { params: ExamParams, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const row = await loadOpenCase(request, request.params.id);
      await content.deleteExam(tenantId, row, request.params.examId);
      await audit(request, 'journey.exam.delete', 'journey_case_exam', request.params.examId, { caseId: row.id });
      return detailOf(tenantId, row.id);
    },
  );

  app.put(
    '/cases/:id/exams/order',
    { onRequest: manage, schema: { params: CaseParams, body: JourneyReorderBodySchema, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const row = await loadOpenCase(request, request.params.id);
      await content.reorderExams(tenantId, row, request.body.ids);
      return detailOf(tenantId, row.id);
    },
  );

  app.post(
    '/cases/:id/exams/:examId/review',
    { onRequest: review, schema: { params: ExamParams, body: JourneyReviewExamBodySchema, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const row = await loadCase(request, request.params.id);
      const exam = await domain.findExam(tenantId, row.id, request.params.examId);
      await domain.reviewExam(tenantId, row, exam, actorOf(request), request.body.decision, request.body.reason);
      await audit(request, request.body.decision === 'approve' ? 'journey.exam.approve' : 'journey.exam.reject', 'journey_case_exam', exam.id, {
        caseId: row.id,
        patientId: row.patientId,
        ...(request.body.reason ? { reason: request.body.reason } : {}),
      });
      return detailOf(tenantId, row.id);
    },
  );

  /** The team attaches files on the patient's behalf (uploaded with `patientId` = case patient). */
  app.post(
    '/cases/:id/exams/:examId/files',
    { onRequest: manage, schema: { params: ExamParams, body: JourneyAttachFilesBodySchema, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const row = await loadCase(request, request.params.id);
      const exam = await domain.findExam(tenantId, row.id, request.params.examId);
      await domain.attachExamFiles(tenantId, row, exam, actorOf(request), request.body.fileIds);
      await audit(request, 'journey.exam.attach', 'journey_case_exam', exam.id, {
        caseId: row.id,
        patientId: row.patientId,
        fileIds: request.body.fileIds,
      });
      return detailOf(tenantId, row.id);
    },
  );
}
