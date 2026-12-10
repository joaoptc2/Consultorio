/**
 * Patient endpoints (`/api/m/journey/me/*`, permission `journey.self`). A patient only ever sees
 * and changes their own cases: every lookup joins the case with `patient_id = request.user.id`.
 */
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  JourneyAttachFilesBodySchema,
  JourneyCompleteTaskBodySchema,
  JourneyExamDtoSchema,
  JourneyMeCurrentResponseSchema,
  JourneyMeExamsResponseSchema,
  JourneyMeTasksQuerySchema,
  JourneyMeTasksResponseSchema,
  JourneyTaskDtoSchema,
} from '@jornada/shared';
import { auditActor } from '../../../core/audit/index.js';
import { Errors } from '../../../core/http/errors.js';
import { requirePermission } from '../../../core/http/guards.js';
import type { ZodFastifyInstance } from '../../../core/modules/types.js';
import type { JourneyDomain } from '../domain.js';
import { journeyCaseExams, journeyCaseTasks, journeyCases } from '../schema.js';
import { actorOf, examView, taskView } from './views.js';

const IdParams = z.object({ id: z.uuid() });

export async function registerPatientRoutes(app: ZodFastifyInstance, domain: JourneyDomain): Promise<void> {
  const self = requirePermission('journey.self');
  const db = domain.db;

  async function ownTask(tenantId: string, patientId: string, taskId: string) {
    const [hit] = await db
      .select({ task: journeyCaseTasks, c: journeyCases })
      .from(journeyCaseTasks)
      .innerJoin(journeyCases, and(eq(journeyCases.id, journeyCaseTasks.caseId), eq(journeyCases.tenantId, tenantId)))
      .where(and(eq(journeyCaseTasks.tenantId, tenantId), eq(journeyCaseTasks.id, taskId), eq(journeyCases.patientId, patientId)))
      .limit(1);
    if (!hit) throw Errors.notFound('Orientação não encontrada.');
    return hit;
  }

  async function ownExam(tenantId: string, patientId: string, examId: string) {
    const [hit] = await db
      .select({ exam: journeyCaseExams, c: journeyCases })
      .from(journeyCaseExams)
      .innerJoin(journeyCases, and(eq(journeyCases.id, journeyCaseExams.caseId), eq(journeyCases.tenantId, tenantId)))
      .where(and(eq(journeyCaseExams.tenantId, tenantId), eq(journeyCaseExams.id, examId), eq(journeyCases.patientId, patientId)))
      .limit(1);
    if (!hit) throw Errors.notFound('Exame não encontrado.');
    return hit;
  }

  app.get(
    '/me/current',
    { onRequest: self, schema: { response: { 200: JourneyMeCurrentResponseSchema } } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const row = await domain.findCurrentCase(tenantId, request.user.id);
      if (!row) return { case: null };
      const clock = await domain.clock(tenantId);
      const fresh = await domain.refreshCase(tenantId, row, clock);
      return { case: await domain.patientCaseView(tenantId, fresh, clock) };
    },
  );

  app.get(
    '/me/tasks',
    { onRequest: self, schema: { querystring: JourneyMeTasksQuerySchema, response: { 200: JourneyMeTasksResponseSchema } } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const row = await domain.findCurrentCase(tenantId, request.user.id);
      return domain.patientTasks(tenantId, row ? await domain.refreshCase(tenantId, row) : null, request.query.phase);
    },
  );

  app.get(
    '/me/tasks/:id',
    { onRequest: self, schema: { params: IdParams, response: { 200: JourneyTaskDtoSchema } } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const { task } = await ownTask(tenantId, request.user.id, request.params.id);
      return taskView(domain, tenantId, task);
    },
  );

  app.post(
    '/me/tasks/:id/complete',
    { onRequest: self, schema: { params: IdParams, body: JourneyCompleteTaskBodySchema, response: { 200: JourneyTaskDtoSchema } } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const { task, c } = await ownTask(tenantId, request.user.id, request.params.id);
      const fileIds = request.body?.fileIds;
      const updated = await domain.completeTask(tenantId, c, task, actorOf(request), fileIds);
      if (fileIds && fileIds.length > 0) {
        await domain.ctx.audit.log({
          ...auditActor(request),
          action: 'journey.task.upload',
          entity: 'journey_case_task',
          entityId: task.id,
          metadata: { caseId: c.id, fileIds },
        });
      }
      return taskView(domain, tenantId, updated);
    },
  );

  app.post(
    '/me/tasks/:id/uncomplete',
    { onRequest: self, schema: { params: IdParams, response: { 200: JourneyTaskDtoSchema } } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const { task, c } = await ownTask(tenantId, request.user.id, request.params.id);
      const updated = await domain.uncompleteTask(tenantId, c, task, { allowUpload: false });
      return taskView(domain, tenantId, updated);
    },
  );

  app.get(
    '/me/exams',
    { onRequest: self, schema: { response: { 200: JourneyMeExamsResponseSchema } } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const row = await domain.findCurrentCase(tenantId, request.user.id);
      return domain.patientExams(tenantId, row);
    },
  );

  app.post(
    '/me/exams/:id/files',
    { onRequest: self, schema: { params: IdParams, body: JourneyAttachFilesBodySchema, response: { 200: JourneyExamDtoSchema } } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const { exam, c } = await ownExam(tenantId, request.user.id, request.params.id);
      const updated = await domain.attachExamFiles(tenantId, c, exam, actorOf(request), request.body.fileIds);
      await domain.ctx.audit.log({
        ...auditActor(request),
        action: 'journey.exam.submit',
        entity: 'journey_case_exam',
        entityId: exam.id,
        metadata: { caseId: c.id, fileIds: request.body.fileIds },
      });
      return examView(domain, tenantId, updated);
    },
  );
}
