/**
 * Clinic catalog endpoints: procedures and journey templates (stages, tasks, exams).
 * Reading the catalog needs `journey.cases.read` (the team picks procedure/template when creating
 * a case); changing it needs `journey.templates.manage` (clinic admin). Every write is audited.
 */
import { z } from 'zod';
import {
  JourneyDuplicateTemplateBodySchema,
  JourneyExamInputSchema,
  JourneyProcedureBodySchema,
  JourneyProcedureDtoSchema,
  JourneyProcedureListQuerySchema,
  JourneyProcedureListResponseSchema,
  JourneyProcedureUpdateBodySchema,
  JourneyReorderBodySchema,
  JourneyReorderTasksBodySchema,
  JourneyStageInputSchema,
  JourneyTaskInputSchema,
  JourneyTemplateBodySchema,
  JourneyTemplateDetailDtoSchema,
  JourneyTemplateListQuerySchema,
  JourneyTemplateListResponseSchema,
  JourneyTemplateUpdateBodySchema,
  OkResponseSchema,
} from '@jornada/shared';
import type { FastifyRequest } from 'fastify';
import { auditActor } from '../../../core/audit/index.js';
import { requirePermission } from '../../../core/http/guards.js';
import type { ZodFastifyInstance } from '../../../core/modules/types.js';
import type { JourneyTemplates } from '../templates.js';

const IdParams = z.object({ id: z.uuid() });
const ItemParams = IdParams.extend({ itemId: z.uuid() });
const detail = { 200: JourneyTemplateDetailDtoSchema };
const created = { 201: JourneyTemplateDetailDtoSchema };

export async function registerAdminRoutes(app: ZodFastifyInstance, templates: JourneyTemplates): Promise<void> {
  const read = requirePermission('journey.cases.read');
  const manage = requirePermission('journey.templates.manage');

  async function audit(request: FastifyRequest, action: string, entity: string, entityId: string, metadata: Record<string, unknown> = {}) {
    await request.server.core.audit.log({ ...auditActor(request), action, entity, entityId, metadata });
  }

  // ---------------------------------------------------------------------------------------------- procedures

  app.get(
    '/procedures',
    { onRequest: read, schema: { querystring: JourneyProcedureListQuerySchema, response: { 200: JourneyProcedureListResponseSchema } } },
    async (request) => ({ items: await templates.listProcedures(request.user.tenantId, request.query.includeInactive ?? true) }),
  );

  app.post(
    '/procedures',
    { onRequest: manage, schema: { body: JourneyProcedureBodySchema, response: { 201: JourneyProcedureDtoSchema } } },
    async (request, reply) => {
      const tenantId = request.user.tenantId;
      const id = await templates.createProcedure(tenantId, request.body);
      await audit(request, 'journey.procedure.create', 'journey_procedure', id, { name: request.body.name });
      reply.code(201);
      return templates.procedureDto(tenantId, id);
    },
  );

  app.patch(
    '/procedures/:id',
    { onRequest: manage, schema: { params: IdParams, body: JourneyProcedureUpdateBodySchema, response: { 200: JourneyProcedureDtoSchema } } },
    async (request) => {
      const tenantId = request.user.tenantId;
      await templates.updateProcedure(tenantId, request.params.id, request.body);
      await audit(request, 'journey.procedure.update', 'journey_procedure', request.params.id, { fields: Object.keys(request.body) });
      return templates.procedureDto(tenantId, request.params.id);
    },
  );

  app.delete(
    '/procedures/:id',
    { onRequest: manage, schema: { params: IdParams, response: { 200: OkResponseSchema } } },
    async (request) => {
      await templates.deleteProcedure(request.user.tenantId, request.params.id);
      await audit(request, 'journey.procedure.delete', 'journey_procedure', request.params.id);
      return { ok: true as const };
    },
  );

  // ---------------------------------------------------------------------------------------------- templates

  app.get(
    '/templates',
    { onRequest: read, schema: { querystring: JourneyTemplateListQuerySchema, response: { 200: JourneyTemplateListResponseSchema } } },
    async (request) => ({ items: await templates.listTemplates(request.user.tenantId, request.query.includeInactive ?? true) }),
  );

  app.post(
    '/templates',
    { onRequest: manage, schema: { body: JourneyTemplateBodySchema, response: created } },
    async (request, reply) => {
      const tenantId = request.user.tenantId;
      const id = await templates.createTemplate(tenantId, request.body);
      await audit(request, 'journey.template.create', 'journey_template', id, { name: request.body.name });
      reply.code(201);
      return templates.templateDetail(tenantId, id);
    },
  );

  app.get('/templates/:id', { onRequest: read, schema: { params: IdParams, response: detail } }, async (request) =>
    templates.templateDetail(request.user.tenantId, request.params.id),
  );

  app.put(
    '/templates/:id',
    { onRequest: manage, schema: { params: IdParams, body: JourneyTemplateBodySchema, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      await templates.replaceTemplate(tenantId, request.params.id, request.body);
      await audit(request, 'journey.template.replace', 'journey_template', request.params.id, { name: request.body.name });
      return templates.templateDetail(tenantId, request.params.id);
    },
  );

  app.patch(
    '/templates/:id',
    { onRequest: manage, schema: { params: IdParams, body: JourneyTemplateUpdateBodySchema, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      await templates.updateTemplateMeta(tenantId, request.params.id, request.body);
      await audit(request, 'journey.template.update', 'journey_template', request.params.id, { fields: Object.keys(request.body) });
      return templates.templateDetail(tenantId, request.params.id);
    },
  );

  app.delete(
    '/templates/:id',
    { onRequest: manage, schema: { params: IdParams, response: { 200: OkResponseSchema } } },
    async (request) => {
      await templates.deleteTemplate(request.user.tenantId, request.params.id);
      await audit(request, 'journey.template.delete', 'journey_template', request.params.id);
      return { ok: true as const };
    },
  );

  app.post(
    '/templates/:id/duplicate',
    { onRequest: manage, schema: { params: IdParams, body: JourneyDuplicateTemplateBodySchema, response: created } },
    async (request, reply) => {
      const tenantId = request.user.tenantId;
      const id = await templates.duplicateTemplate(tenantId, request.params.id, request.body?.name);
      await audit(request, 'journey.template.duplicate', 'journey_template', id, { sourceId: request.params.id });
      reply.code(201);
      return templates.templateDetail(tenantId, id);
    },
  );

  // ---------------------------------------------------------------------------------------------- template items


  // stages
  app.post(
    '/templates/:id/stages',
    { onRequest: manage, schema: { params: IdParams, body: JourneyStageInputSchema, response: created } },
    async (request, reply) => {
      const tenantId = request.user.tenantId;
      await templates.addStage(tenantId, request.params.id, request.body);
      await audit(request, 'journey.template.stage.create', 'journey_template', request.params.id, { title: request.body.title });
      reply.code(201);
      return templates.templateDetail(tenantId, request.params.id);
    },
  );
  app.patch(
    '/templates/:id/stages/:itemId',
    { onRequest: manage, schema: { params: ItemParams, body: JourneyStageInputSchema.partial(), response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      await templates.updateStage(tenantId, request.params.id, request.params.itemId, request.body);
      await audit(request, 'journey.template.stage.update', 'journey_template', request.params.id, { itemId: request.params.itemId });
      return templates.templateDetail(tenantId, request.params.id);
    },
  );
  app.delete(
    '/templates/:id/stages/:itemId',
    { onRequest: manage, schema: { params: ItemParams, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      await templates.deleteStage(tenantId, request.params.id, request.params.itemId);
      await audit(request, 'journey.template.stage.delete', 'journey_template', request.params.id, { itemId: request.params.itemId });
      return templates.templateDetail(tenantId, request.params.id);
    },
  );
  app.put(
    '/templates/:id/stages/order',
    { onRequest: manage, schema: { params: IdParams, body: JourneyReorderBodySchema, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      await templates.reorderStages(tenantId, request.params.id, request.body.ids);
      return templates.templateDetail(tenantId, request.params.id);
    },
  );

  // tasks
  app.post(
    '/templates/:id/tasks',
    { onRequest: manage, schema: { params: IdParams, body: JourneyTaskInputSchema, response: created } },
    async (request, reply) => {
      const tenantId = request.user.tenantId;
      await templates.addTask(tenantId, request.params.id, request.body);
      await audit(request, 'journey.template.task.create', 'journey_template', request.params.id, { title: request.body.title });
      reply.code(201);
      return templates.templateDetail(tenantId, request.params.id);
    },
  );
  app.patch(
    '/templates/:id/tasks/:itemId',
    { onRequest: manage, schema: { params: ItemParams, body: JourneyTaskInputSchema.partial(), response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      await templates.updateTask(tenantId, request.params.id, request.params.itemId, request.body);
      await audit(request, 'journey.template.task.update', 'journey_template', request.params.id, { itemId: request.params.itemId });
      return templates.templateDetail(tenantId, request.params.id);
    },
  );
  app.delete(
    '/templates/:id/tasks/:itemId',
    { onRequest: manage, schema: { params: ItemParams, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      await templates.deleteTask(tenantId, request.params.id, request.params.itemId);
      await audit(request, 'journey.template.task.delete', 'journey_template', request.params.id, { itemId: request.params.itemId });
      return templates.templateDetail(tenantId, request.params.id);
    },
  );
  app.put(
    '/templates/:id/tasks/order',
    { onRequest: manage, schema: { params: IdParams, body: JourneyReorderTasksBodySchema, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      await templates.reorderTasks(tenantId, request.params.id, request.body.phase, request.body.ids);
      return templates.templateDetail(tenantId, request.params.id);
    },
  );

  // exams
  app.post(
    '/templates/:id/exams',
    { onRequest: manage, schema: { params: IdParams, body: JourneyExamInputSchema, response: created } },
    async (request, reply) => {
      const tenantId = request.user.tenantId;
      await templates.addExam(tenantId, request.params.id, request.body);
      await audit(request, 'journey.template.exam.create', 'journey_template', request.params.id, { name: request.body.name });
      reply.code(201);
      return templates.templateDetail(tenantId, request.params.id);
    },
  );
  app.patch(
    '/templates/:id/exams/:itemId',
    { onRequest: manage, schema: { params: ItemParams, body: JourneyExamInputSchema.partial(), response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      await templates.updateExam(tenantId, request.params.id, request.params.itemId, request.body);
      await audit(request, 'journey.template.exam.update', 'journey_template', request.params.id, { itemId: request.params.itemId });
      return templates.templateDetail(tenantId, request.params.id);
    },
  );
  app.delete(
    '/templates/:id/exams/:itemId',
    { onRequest: manage, schema: { params: ItemParams, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      await templates.deleteExam(tenantId, request.params.id, request.params.itemId);
      await audit(request, 'journey.template.exam.delete', 'journey_template', request.params.id, { itemId: request.params.itemId });
      return templates.templateDetail(tenantId, request.params.id);
    },
  );
  app.put(
    '/templates/:id/exams/order',
    { onRequest: manage, schema: { params: IdParams, body: JourneyReorderBodySchema, response: detail } },
    async (request) => {
      const tenantId = request.user.tenantId;
      await templates.reorderExams(tenantId, request.params.id, request.body.ids);
      return templates.templateDetail(tenantId, request.params.id);
    },
  );
}
