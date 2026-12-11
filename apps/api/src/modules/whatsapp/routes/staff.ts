import { and, eq } from 'drizzle-orm';
import {
  WHATSAPP_ERROR_CODES,
  WhatsAppConsentHistoryResponseSchema,
  WhatsAppDemoInboundBodySchema,
  WhatsAppDemoInboundResponseSchema,
  WhatsAppInviteResponseSchema,
  WhatsAppPatientStatusSchema,
  WhatsAppStaffConsentBodySchema,
  WhatsAppTemplateSendBodySchema,
  WhatsAppTemplateSendResponseSchema,
  WhatsAppUnmatchedCountSchema,
  WhatsAppUnmatchedLinkBodySchema,
  WhatsAppUnmatchedLinkResponseSchema,
  WhatsAppUnmatchedListQuerySchema,
  WhatsAppUnmatchedListResponseSchema,
  hasPermission,
  toE164,
} from '@jornada/shared';
import { z } from 'zod';
import { auditActor, auditPatientRead } from '../../../core/audit/index.js';
import { users } from '../../../core/db/schema.js';
import { AppError, Errors } from '../../../core/http/errors.js';
import { requirePermission, requireStaff } from '../../../core/http/guards.js';
import type { ZodFastifyInstance } from '../../../core/modules/types.js';
import { consentHistory, consentTextOf, recordConsent } from '../consent.js';
import type { WhatsAppWebhookJob } from '../inbound.js';
import { type TemplateBuild, enqueueTemplate, resolveTemplate } from '../outbound.js';
import { deliveryContext, loadPatient, patientStatus } from '../patients.js';
import { WHATSAPP_JOBS, type WhatsAppRuntime, digits, isAccountUsable, loadAccount } from '../runtime.js';
import { templateRow } from '../templates.js';
import { ignoreUnmatched, linkUnmatched, listUnmatched, openUnmatchedCount, saveInboundMedia, unmatchedToDtos } from '../unmatched.js';

const IdParams = z.object({ id: z.uuid() });

function blockedError(reason: string): AppError {
  switch (reason) {
    case 'not_connected':
      return new AppError(409, WHATSAPP_ERROR_CODES.notConnected, 'O WhatsApp da clínica não está conectado.');
    case 'no_phone':
      return new AppError(409, WHATSAPP_ERROR_CODES.noPhone, 'Este paciente não tem um celular cadastrado.');
    case 'patient_unavailable':
      return new AppError(409, WHATSAPP_ERROR_CODES.patientUnavailable, 'Este paciente está desativado.');
    default:
      return new AppError(409, WHATSAPP_ERROR_CODES.consentRequired, 'O paciente ainda não autorizou mensagens da clínica pelo WhatsApp.');
  }
}

/**
 * Team routes: WhatsApp state of a patient (24 h window, consent, templates), consent records,
 * template sends, the invite template, the unmatched queue and the demo simulator.
 */
export async function registerStaffRoutes(app: ZodFastifyInstance, rt: WhatsAppRuntime): Promise<void> {
  const read = requirePermission('whatsapp.read');
  const manageConsent = requirePermission('whatsapp.consent.manage');
  const sendTemplates = requirePermission('whatsapp.templates.send');
  const manageUnmatched = requirePermission('whatsapp.unmatched.manage');

  async function requirePatient(tenantId: string, patientId: string) {
    const patient = await loadPatient(rt, tenantId, patientId);
    if (!patient) throw Errors.notFound('Paciente não encontrado.');
    return patient;
  }

  app.get('/patients/:id', { onRequest: read, schema: { params: IdParams, response: { 200: WhatsAppPatientStatusSchema } } }, async (request) => {
    await requirePatient(request.user.tenantId, request.params.id);
    return patientStatus(rt, request.user.tenantId, request.params.id);
  });

  app.get('/patients/:id/consents', { onRequest: read, schema: { params: IdParams, response: { 200: WhatsAppConsentHistoryResponseSchema } } }, async (request) => {
    const tenantId = request.user.tenantId;
    await requirePatient(tenantId, request.params.id);
    const d = await deliveryContext(rt, tenantId, request.params.id);
    await auditPatientRead(rt.ctx.audit, request, { action: 'whatsapp.consent.view', patientId: request.params.id });
    return { consent: d.consent.summary, items: await consentHistory(rt, tenantId, request.params.id) };
  });

  app.post(
    '/patients/:id/consent',
    { onRequest: manageConsent, schema: { params: IdParams, body: WhatsAppStaffConsentBodySchema, response: { 200: WhatsAppConsentHistoryResponseSchema } } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const patientId = request.params.id;
      await requirePatient(tenantId, patientId);
      const d = await deliveryContext(rt, tenantId, patientId);
      if (!d.patient || d.patient.status === 'disabled' || d.patient.anonymized) throw blockedError('patient_unavailable');
      if (!d.phoneE164) throw blockedError('no_phone');
      const text = await consentTextOf(rt, tenantId);
      const row = await recordConsent(rt, {
        tenantId,
        patientId,
        action: request.body.action,
        source: 'staff',
        phoneE164: d.phoneE164,
        text,
        ip: request.ip,
        userAgent: request.headers['user-agent'] ?? null,
        recordedBy: request.user.id,
        method: request.body.method,
        note: request.body.note ?? null,
      });
      await rt.ctx.audit.log({
        ...auditActor(request),
        action: request.body.action === 'opt_in' ? 'whatsapp.consent.record' : 'whatsapp.consent.revoke',
        entity: 'user',
        entityId: patientId,
        metadata: { patientId, consentId: row.id, method: request.body.method, textVersion: text.version },
      });
      const fresh = await deliveryContext(rt, tenantId, patientId);
      return { consent: fresh.consent.summary, items: await consentHistory(rt, tenantId, patientId) };
    },
  );

  app.post(
    '/patients/:id/templates/send',
    { onRequest: sendTemplates, schema: { params: IdParams, body: WhatsAppTemplateSendBodySchema, response: { 202: WhatsAppTemplateSendResponseSchema } } },
    async (request, reply) => {
      const tenantId = request.user.tenantId;
      const patientId = request.params.id;
      await requirePatient(tenantId, patientId);
      const { key, params } = request.body;
      const d = await deliveryContext(rt, tenantId, patientId);
      if (d.templateBlocked) throw blockedError(d.templateBlocked);
      const row = await templateRow(rt, d.account!, key);
      if (!row || row.status !== 'APPROVED') {
        throw new AppError(409, WHATSAPP_ERROR_CODES.templateNotApproved, 'Este modelo ainda não foi aprovado pela Meta para o número da clínica.');
      }
      let build: TemplateBuild;
      if (key === 'jr_lembrete_compromisso') {
        const agenda = rt.ctx.services.get('agenda');
        if (!params.appointmentId || !agenda || !(await rt.ctx.modules.isEnabled(tenantId, 'agenda'))) {
          throw new AppError(400, WHATSAPP_ERROR_CODES.templateParams, 'Escolha um compromisso futuro do paciente.', {
            fields: [{ path: 'body.params.appointmentId', message: 'Obrigatório' }],
          });
        }
        const upcoming = await agenda.getUpcomingForPatient(tenantId, patientId, 50);
        const appt = upcoming.find((a) => a.id === params.appointmentId);
        if (!appt) throw new AppError(400, WHATSAPP_ERROR_CODES.templateParams, 'Compromisso não encontrado entre os próximos do paciente.');
        build = { kind: 'appointment', appointmentId: appt.id, startsAt: appt.startsAt };
      } else if (key === 'jr_orientacoes_pendentes') {
        build = { kind: 'journey' };
      } else {
        build = { kind: 'reopen' };
      }
      const resolved = await resolveTemplate(rt, tenantId, d.patient!, key, build);
      let chatMessageId: string | null = null;
      const chat = rt.ctx.services.get('chat');
      if (chat) {
        // Copy in the conversation (no bell: the patient gets the WhatsApp itself), linked to the wamid by the job.
        const posted = await chat.postMessage(tenantId, { patientId, body: resolved.text, senderType: 'system', notify: false, external: false });
        chatMessageId = posted.messageId;
      }
      await enqueueTemplate(rt, { tenantId, patientId, key, build, chatMessageId, source: 'staff' });
      await rt.ctx.audit.log({
        ...auditActor(request),
        action: 'whatsapp.template.send',
        entity: 'user',
        entityId: patientId,
        metadata: { patientId, key, chatMessageId },
      });
      return reply.status(202).send({ chatMessageId, status: 'queued' as const });
    },
  );

  app.post('/patients/:id/invite', { onRequest: sendTemplates, schema: { params: IdParams, response: { 202: WhatsAppInviteResponseSchema } } }, async (request, reply) => {
    const tenantId = request.user.tenantId;
    const patientId = request.params.id;
    if (!hasPermission(request.user.role, 'patients.invite')) throw Errors.forbidden();
    await requirePatient(tenantId, patientId);
    const settings = await rt.ctx.modules.getSettings<{ inviteViaWhatsapp: boolean }>(tenantId, 'whatsapp');
    if (!settings.inviteViaWhatsapp) throw new AppError(409, WHATSAPP_ERROR_CODES.inviteDisabled, 'O envio de convites pelo WhatsApp está desligado nas configurações.');
    const [user] = await rt.ctx.db
      .select({ id: users.id, passwordHash: users.passwordHash, status: users.status })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.id, patientId)))
      .limit(1);
    if (user?.passwordHash || user?.status === 'active') throw new AppError(409, WHATSAPP_ERROR_CODES.patientActive, 'Este paciente já criou o acesso ao app.');
    const d = await deliveryContext(rt, tenantId, patientId);
    if (d.templateBlocked) throw blockedError(d.templateBlocked);
    const row = await templateRow(rt, d.account!, 'jr_convite');
    if (!row || row.status !== 'APPROVED') throw new AppError(409, WHATSAPP_ERROR_CODES.templateNotApproved, 'O modelo de convite ainda não foi aprovado pela Meta.');
    const { token, expiresAt } = await request.server.core.auth.createUserToken({ tenantId, userId: patientId, kind: 'invite', createdBy: request.user.id });
    await enqueueTemplate(rt, { tenantId, patientId, key: 'jr_convite', build: { kind: 'invite', token }, chatMessageId: null, source: 'invite' });
    await rt.ctx.audit.log({ ...auditActor(request), action: 'whatsapp.template.send', entity: 'user', entityId: patientId, metadata: { patientId, key: 'jr_convite' } });
    return reply.status(202).send({ status: 'queued' as const, expiresAt: expiresAt.toISOString() });
  });

  app.get('/unmatched', { onRequest: manageUnmatched, schema: { querystring: WhatsAppUnmatchedListQuerySchema, response: { 200: WhatsAppUnmatchedListResponseSchema } } }, async (request) =>
    listUnmatched(rt, request.user.tenantId, request.query.status, request.query.limit),
  );

  app.get('/unmatched/count', { onRequest: read, schema: { response: { 200: WhatsAppUnmatchedCountSchema } } }, async (request) => ({
    count: await openUnmatchedCount(rt, request.user.tenantId),
  }));

  app.post(
    '/unmatched/:id/link',
    { onRequest: manageUnmatched, schema: { params: IdParams, body: WhatsAppUnmatchedLinkBodySchema, response: { 200: WhatsAppUnmatchedLinkResponseSchema } } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const result = await linkUnmatched(rt, tenantId, request.params.id, request.body.patientId, request.user.id, {
        saveMedia: (account, patientId, media, type) => saveInboundMedia(rt, account, patientId, media, type),
      });
      await rt.ctx.audit.log({
        ...auditActor(request),
        action: 'whatsapp.unmatched.link',
        entity: 'user',
        entityId: request.body.patientId,
        metadata: { patientId: request.body.patientId, unmatchedId: request.params.id, replayed: result.replayed },
      });
      const [item] = await unmatchedToDtos(rt, tenantId, [result.row]);
      return { item: item!, replayed: result.replayed, conversationId: result.conversationId };
    },
  );

  app.post('/unmatched/:id/ignore', { onRequest: manageUnmatched, schema: { params: IdParams, response: { 200: z.object({ item: WhatsAppUnmatchedLinkResponseSchema.shape.item }) } } }, async (request) => {
    const tenantId = request.user.tenantId;
    const row = await ignoreUnmatched(rt, tenantId, request.params.id, request.user.id);
    await rt.ctx.audit.log({ ...auditActor(request), action: 'whatsapp.unmatched.ignore', entity: 'whatsapp_unmatched', entityId: row.id });
    const [item] = await unmatchedToDtos(rt, tenantId, [row]);
    return { item: item! };
  });

  app.post(
    '/demo/inbound',
    { onRequest: requireStaff, schema: { body: WhatsAppDemoInboundBodySchema, response: { 202: WhatsAppDemoInboundResponseSchema } } },
    async (request, reply) => {
      const tenantId = request.user.tenantId;
      const account = await loadAccount(rt, tenantId);
      if (!account || account.mode !== 'demo' || !isAccountUsable(account)) {
        throw new AppError(409, WHATSAPP_ERROR_CODES.demoOnly, 'A simulação só está disponível para a conta de demonstração.');
      }
      const body = request.body;
      let from: string | null = null;
      let profileName = body.profileName ?? null;
      if (body.patientId) {
        const d = await deliveryContext(rt, tenantId, body.patientId);
        if (!d.patient) throw Errors.notFound('Paciente não encontrado.');
        from = d.contact?.waId ?? digits(d.patient.phoneE164) ?? null;
        profileName = profileName ?? d.contact?.profileName ?? d.patient.name;
      } else {
        from = digits(toE164(body.phone ?? '') ?? body.phone ?? '');
      }
      if (!from) throw new AppError(400, WHATSAPP_ERROR_CODES.noPhone, 'Número inválido para a simulação.', { fields: [{ path: 'body.phone', message: 'Inválido' }] });
      const wamid = rt.fake.newWamid();
      const message: Record<string, unknown> = { from, id: wamid, timestamp: String(Math.floor(Date.now() / 1000)) };
      if (body.buttonPayload) Object.assign(message, { type: 'button', button: { payload: body.buttonPayload, text: body.buttonText ?? body.text ?? body.buttonPayload } });
      else Object.assign(message, { type: 'text', text: { body: body.text ?? '' } });
      await rt.ctx.jobs.send<WhatsAppWebhookJob>(WHATSAPP_JOBS.webhook, {
        tenantId,
        accountId: account.id,
        field: 'messages',
        value: {
          messaging_product: 'whatsapp',
          metadata: { phone_number_id: account.phoneNumberId, display_phone_number: account.displayPhoneNumber ?? '' },
          contacts: [{ profile: { name: profileName ?? '' }, wa_id: from }],
          messages: [message],
        },
      });
      return reply.status(202).send({ wamid, queued: true as const });
    },
  );
}
