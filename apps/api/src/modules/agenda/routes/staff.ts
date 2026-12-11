import { z } from 'zod';
import {
  AgendaAppointmentDetailSchema,
  AgendaAppointmentDtoSchema,
  AgendaAppointmentListQuerySchema,
  AgendaAppointmentListResponseSchema,
  AgendaAvailabilityQuerySchema,
  AgendaAvailabilityResponseSchema,
  AgendaCancelBodySchema,
  AgendaCatalogQuerySchema,
  AgendaCreateAppointmentBodySchema,
  AgendaExternalEventListResponseSchema,
  AgendaExternalEventsQuerySchema,
  AgendaLocationListResponseSchema,
  AgendaPatientAppointmentsStaffResponseSchema,
  AgendaProfessionalListResponseSchema,
  AgendaRemindBodySchema,
  AgendaRemindResponseSchema,
  AgendaRescheduleListQuerySchema,
  AgendaRescheduleListResponseSchema,
  AgendaRescheduleRequestDtoSchema,
  AgendaResolveRescheduleBodySchema,
  AgendaStatsDtoSchema,
  AgendaTodayQuerySchema,
  AgendaTodayResponseSchema,
  AgendaTypeListResponseSchema,
  AgendaUpdateAppointmentBodySchema,
} from '@jornada/shared';
import { auditActor, auditPatientRead } from '../../../core/audit/index.js';
import { requirePermission } from '../../../core/http/guards.js';
import type { ZodFastifyInstance } from '../../../core/modules/types.js';
import { type AgendaRuntime, actorOf } from '../runtime.js';

const IdParams = z.object({ id: z.uuid() });
const PatientParams = z.object({ patientId: z.uuid() });

/** Team side: `agenda.read` for reads, `agenda.write` for changes. Everything scoped to the session tenant. */
export async function registerStaffRoutes(app: ZodFastifyInstance, rt: AgendaRuntime): Promise<void> {
  const read = requirePermission('agenda.read');
  const write = requirePermission('agenda.write');
  const svc = rt.appointments;

  app.get(
    '/appointments',
    { onRequest: read, schema: { querystring: AgendaAppointmentListQuerySchema, response: { 200: AgendaAppointmentListResponseSchema } } },
    async (request) => ({ items: await svc.list(request.user.tenantId, request.query) }),
  );

  app.post(
    '/appointments',
    { onRequest: write, schema: { body: AgendaCreateAppointmentBodySchema, response: { 201: AgendaAppointmentDtoSchema } } },
    async (request, reply) => {
      const dto = await svc.create(request.user.tenantId, actorOf(request), request.body, auditActor(request));
      return reply.status(201).send(dto);
    },
  );

  app.get(
    '/appointments/:id',
    { onRequest: read, schema: { params: IdParams, response: { 200: AgendaAppointmentDetailSchema } } },
    async (request) => {
      const { tenantId } = request.user;
      const detail = await svc.detail(tenantId, request.params.id);
      await rt.ctx.audit.log({
        ...auditActor(request),
        action: 'agenda.appointment.view',
        entity: 'agenda_appointment',
        entityId: detail.id,
        metadata: { patientId: detail.patient?.id ?? null },
      });
      return detail;
    },
  );

  app.patch(
    '/appointments/:id',
    { onRequest: write, schema: { params: IdParams, body: AgendaUpdateAppointmentBodySchema, response: { 200: AgendaAppointmentDtoSchema } } },
    async (request) => svc.update(request.user.tenantId, actorOf(request), request.params.id, request.body, auditActor(request)),
  );

  app.post(
    '/appointments/:id/cancel',
    { onRequest: write, schema: { params: IdParams, body: AgendaCancelBodySchema, response: { 200: AgendaAppointmentDtoSchema } } },
    async (request) => svc.cancel(request.user.tenantId, actorOf(request), request.params.id, request.body, auditActor(request)),
  );

  app.post(
    '/appointments/:id/remind',
    { onRequest: write, schema: { params: IdParams, body: AgendaRemindBodySchema, response: { 200: AgendaRemindResponseSchema } } },
    async (request) => svc.remind(request.user.tenantId, actorOf(request), request.params.id, request.body.via, auditActor(request)),
  );

  app.get('/appointments/:id/ics', { onRequest: read, schema: { params: IdParams } }, async (request, reply) => {
    const { tenantId } = request.user;
    const view = await svc.getView(tenantId, request.params.id);
    const ics = await svc.buildIcsFor(tenantId, view);
    await auditPatientRead(rt.ctx.audit, request, {
      action: 'agenda.appointment.ics',
      entity: 'agenda_appointment',
      entityId: view.row.id,
      patientId: view.patient?.id ?? null,
    });
    return reply
      .header('content-type', 'text/calendar; charset=utf-8')
      .header('content-disposition', `attachment; filename="${ics.filename}"`)
      .header('cache-control', 'private, no-store')
      .send(ics.body);
  });

  app.get(
    '/patients/:patientId/appointments',
    { onRequest: read, schema: { params: PatientParams, response: { 200: AgendaPatientAppointmentsStaffResponseSchema } } },
    async (request) => {
      const { tenantId } = request.user;
      const result = await svc.forPatientStaff(tenantId, request.params.patientId);
      await rt.ctx.audit.log({
        ...auditActor(request),
        action: 'agenda.patient_appointments.view',
        entity: 'user',
        entityId: request.params.patientId,
      });
      return result;
    },
  );

  app.get(
    '/availability',
    { onRequest: read, schema: { querystring: AgendaAvailabilityQuerySchema, response: { 200: AgendaAvailabilityResponseSchema } } },
    async (request) => svc.availability(request.user.tenantId, request.query),
  );

  app.get('/professionals', { onRequest: read, schema: { response: { 200: AgendaProfessionalListResponseSchema } } }, async (request) => ({
    items: await svc.professionals(request.user.tenantId),
  }));

  app.get(
    '/types',
    { onRequest: read, schema: { querystring: AgendaCatalogQuerySchema, response: { 200: AgendaTypeListResponseSchema } } },
    async (request) => ({ items: await rt.catalog.listTypes(request.user.tenantId, request.query.includeInactive ?? false) }),
  );

  app.get(
    '/locations',
    { onRequest: read, schema: { querystring: AgendaCatalogQuerySchema, response: { 200: AgendaLocationListResponseSchema } } },
    async (request) => ({ items: await rt.catalog.listLocations(request.user.tenantId, request.query.includeInactive ?? false) }),
  );

  app.get(
    '/external-events',
    { onRequest: read, schema: { querystring: AgendaExternalEventsQuerySchema, response: { 200: AgendaExternalEventListResponseSchema } } },
    async (request) => ({ items: await svc.externalEvents(request.user.tenantId, request.query) }),
  );

  app.get(
    '/today',
    { onRequest: read, schema: { querystring: AgendaTodayQuerySchema, response: { 200: AgendaTodayResponseSchema } } },
    async (request) => svc.today(request.user.tenantId, request.query.professionalId),
  );

  app.get('/stats', { onRequest: read, schema: { response: { 200: AgendaStatsDtoSchema } } }, async (request) => svc.stats(request.user.tenantId));

  app.get(
    '/reschedule-requests',
    { onRequest: read, schema: { querystring: AgendaRescheduleListQuerySchema, response: { 200: AgendaRescheduleListResponseSchema } } },
    async (request) => ({ items: await svc.listRescheduleRequests(request.user.tenantId, request.query.status) }),
  );

  app.post(
    '/reschedule-requests/:id/resolve',
    {
      onRequest: write,
      schema: { params: IdParams, body: AgendaResolveRescheduleBodySchema, response: { 200: AgendaRescheduleRequestDtoSchema } },
    },
    async (request) => svc.resolveReschedule(request.user.tenantId, actorOf(request), request.params.id, request.body, auditActor(request)),
  );
}
