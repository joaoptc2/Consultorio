import { z } from 'zod';
import {
  AgendaAppointmentTypeDtoSchema,
  AgendaDeleteResponseSchema,
  AgendaLocationCreateBodySchema,
  AgendaLocationDtoSchema,
  AgendaLocationUpdateBodySchema,
  AgendaTypeCreateBodySchema,
  AgendaTypeUpdateBodySchema,
} from '@jornada/shared';
import { auditActor } from '../../../core/audit/index.js';
import { requirePermission } from '../../../core/http/guards.js';
import type { ZodFastifyInstance } from '../../../core/modules/types.js';
import type { AgendaRuntime } from '../runtime.js';

const IdParams = z.object({ id: z.uuid() });

/** Catalog CRUD (`agenda.manage`): appointment types and locations. Lists are in routes/staff.ts. */
export async function registerAdminRoutes(app: ZodFastifyInstance, rt: AgendaRuntime): Promise<void> {
  const manage = requirePermission('agenda.manage');
  const catalog = rt.catalog;

  app.post(
    '/types',
    { onRequest: manage, schema: { body: AgendaTypeCreateBodySchema, response: { 201: AgendaAppointmentTypeDtoSchema } } },
    async (request, reply) => reply.status(201).send(await catalog.createType(request.user.tenantId, request.body, auditActor(request))),
  );

  app.patch(
    '/types/:id',
    { onRequest: manage, schema: { params: IdParams, body: AgendaTypeUpdateBodySchema, response: { 200: AgendaAppointmentTypeDtoSchema } } },
    async (request) => catalog.updateType(request.user.tenantId, request.params.id, request.body, auditActor(request)),
  );

  app.delete(
    '/types/:id',
    { onRequest: manage, schema: { params: IdParams, response: { 200: AgendaDeleteResponseSchema } } },
    async (request) => catalog.deleteType(request.user.tenantId, request.params.id, auditActor(request)),
  );

  app.post(
    '/locations',
    { onRequest: manage, schema: { body: AgendaLocationCreateBodySchema, response: { 201: AgendaLocationDtoSchema } } },
    async (request, reply) => reply.status(201).send(await catalog.createLocation(request.user.tenantId, request.body, auditActor(request))),
  );

  app.patch(
    '/locations/:id',
    { onRequest: manage, schema: { params: IdParams, body: AgendaLocationUpdateBodySchema, response: { 200: AgendaLocationDtoSchema } } },
    async (request) => catalog.updateLocation(request.user.tenantId, request.params.id, request.body, auditActor(request)),
  );

  app.delete(
    '/locations/:id',
    { onRequest: manage, schema: { params: IdParams, response: { 200: AgendaDeleteResponseSchema } } },
    async (request) => catalog.deleteLocation(request.user.tenantId, request.params.id, auditActor(request)),
  );
}
