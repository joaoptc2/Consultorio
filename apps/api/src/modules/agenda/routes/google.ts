import { z } from 'zod';
import {
  AgendaGoogleCalendarListResponseSchema,
  AgendaGoogleConnectResponseSchema,
  AgendaGoogleFinishBodySchema,
  AgendaGoogleFinishResponseSchema,
  AgendaGoogleLinksBodySchema,
  AgendaGooglePrivacyBodySchema,
  AgendaGoogleStatusDtoSchema,
  AgendaGoogleSyncNowResponseSchema,
  OkResponseSchema,
} from '@jornada/shared';
import { auditActor } from '../../../core/audit/index.js';
import { requirePermission, requireStaff } from '../../../core/http/guards.js';
import type { ZodFastifyInstance } from '../../../core/modules/types.js';
import { tenantLinkBaseUrl } from '../../../core/users/service.js';
import { type AgendaRuntime, googleActorOf } from '../runtime.js';

const IdParams = z.object({ id: z.uuid() });

/**
 * Google Calendar settings. The clinic admin (`agenda.manage`) manages every connection and link;
 * a professional may connect their own account and link only their own calendar (checked in
 * GoogleSync). Status is visible to the whole team (`agenda.read`).
 */
export async function registerGoogleRoutes(app: ZodFastifyInstance, rt: AgendaRuntime): Promise<void> {
  const read = requirePermission('agenda.read');
  const google = rt.google;

  app.get('/google/status', { onRequest: read, schema: { response: { 200: AgendaGoogleStatusDtoSchema } } }, async (request) =>
    google.status(request.user.tenantId, googleActorOf(request)),
  );

  app.post('/google/connect', { onRequest: requireStaff, schema: { response: { 200: AgendaGoogleConnectResponseSchema } } }, async (request) => {
    const returnBase = await tenantLinkBaseUrl(request.server.core, request);
    const url = await google.startConnect(request.user.tenantId, googleActorOf(request), returnBase, auditActor(request));
    return { url };
  });

  app.put(
    '/google/privacy',
    {
      onRequest: requirePermission('clinic.settings.manage'),
      schema: { body: AgendaGooglePrivacyBodySchema, response: { 200: AgendaGoogleStatusDtoSchema } },
    },
    async (request) => {
      await google.setPrivacy(request.user.tenantId, googleActorOf(request), request.body, auditActor(request));
      return google.status(request.user.tenantId, googleActorOf(request));
    },
  );

  app.post(
    '/google/finish',
    { onRequest: requireStaff, schema: { body: AgendaGoogleFinishBodySchema, response: { 200: AgendaGoogleFinishResponseSchema } } },
    async (request) => google.finishConnect(request.user.tenantId, googleActorOf(request), request.body, auditActor(request)),
  );

  app.get(
    '/google/connections/:id/calendars',
    { onRequest: requireStaff, schema: { params: IdParams, response: { 200: AgendaGoogleCalendarListResponseSchema } } },
    async (request) => ({ items: await google.calendars(request.user.tenantId, googleActorOf(request), request.params.id) }),
  );

  app.put(
    '/google/links',
    { onRequest: requireStaff, schema: { body: AgendaGoogleLinksBodySchema, response: { 200: AgendaGoogleStatusDtoSchema } } },
    async (request) => {
      const actor = googleActorOf(request);
      await google.updateLinks(request.user.tenantId, actor, request.body, auditActor(request));
      return google.status(request.user.tenantId, actor);
    },
  );

  app.delete(
    '/google/connections/:id',
    { onRequest: requireStaff, schema: { params: IdParams, response: { 200: OkResponseSchema } } },
    async (request) => {
      await google.disconnect(request.user.tenantId, googleActorOf(request), request.params.id, auditActor(request));
      return { ok: true as const };
    },
  );

  app.post('/google/sync-now', { onRequest: requireStaff, schema: { response: { 200: AgendaGoogleSyncNowResponseSchema } } }, async (request) =>
    google.syncNow(request.user.tenantId, googleActorOf(request), auditActor(request)),
  );
}
