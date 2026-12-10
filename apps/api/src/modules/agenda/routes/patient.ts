import { z } from 'zod';
import {
  AgendaPatientAppointmentDtoSchema,
  AgendaPatientAppointmentsResponseSchema,
  AgendaPatientRescheduleBodySchema,
} from '@jornada/shared';
import type { FastifyRequest } from 'fastify';
import { auditActor } from '../../../core/audit/index.js';
import { requirePermission } from '../../../core/http/guards.js';
import type { ZodFastifyInstance } from '../../../core/modules/types.js';
import { type AgendaRuntime, actorOf } from '../runtime.js';

const IdParams = z.object({ id: z.uuid() });

/** Reschedule requests: 10 per hour per patient (each one notifies the whole team). */
const rescheduleRateLimit = {
  max: 10,
  timeWindow: '1 hour',
  hook: 'preHandler' as const,
  keyGenerator: (r: FastifyRequest) => `agenda-reschedule|${r.userOrNull?.id ?? r.ip}`,
};

/** Patient side (`agenda.self`): only the session patient's own appointments, ever. */
export async function registerPatientRoutes(app: ZodFastifyInstance, rt: AgendaRuntime): Promise<void> {
  const self = requirePermission('agenda.self');

  app.get('/me/appointments', { onRequest: self, schema: { response: { 200: AgendaPatientAppointmentsResponseSchema } } }, async (request) => {
    const { tenantId, id } = request.user;
    return rt.appointments.myAppointments(tenantId, id);
  });

  app.post(
    '/me/appointments/:id/confirm',
    { onRequest: self, schema: { params: IdParams, response: { 200: AgendaPatientAppointmentDtoSchema } } },
    async (request) => {
      const { tenantId } = request.user;
      return rt.appointments.confirm(tenantId, actorOf(request), request.params.id, auditActor(request));
    },
  );

  app.post(
    '/me/appointments/:id/reschedule',
    {
      onRequest: self,
      config: { rateLimit: rescheduleRateLimit },
      schema: { params: IdParams, body: AgendaPatientRescheduleBodySchema, response: { 200: AgendaPatientAppointmentDtoSchema } },
    },
    async (request) => {
      const { tenantId } = request.user;
      return rt.appointments.requestReschedule(tenantId, actorOf(request), request.params.id, request.body, auditActor(request));
    },
  );

  app.get('/me/appointments/:id/ics', { onRequest: self, schema: { params: IdParams } }, async (request, reply) => {
    const { tenantId, id } = request.user;
    const ics = await rt.appointments.ics(tenantId, id, request.params.id);
    return reply
      .header('content-type', 'text/calendar; charset=utf-8')
      .header('content-disposition', `attachment; filename="${ics.filename}"`)
      .header('cache-control', 'private, no-store')
      .send(ics.body);
  });
}
