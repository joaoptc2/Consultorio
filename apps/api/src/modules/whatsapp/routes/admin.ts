import {
  WHATSAPP_DISCONNECT_CONFIRM,
  WHATSAPP_ERROR_CODES,
  WhatsAppAccountResponseSchema,
  WhatsAppConnectResponseSchema,
  WhatsAppDisconnectQuerySchema,
  WhatsAppManualCredentialsBodySchema,
  WhatsAppTemplateActionResponseSchema,
  WhatsAppTemplateListResponseSchema,
  WhatsAppTestResponseSchema,
  WhatsAppVerifyTokenResponseSchema,
} from '@jornada/shared';
import { z } from 'zod';
import { auditActor } from '../../../core/audit/index.js';
import { AppError, Errors } from '../../../core/http/errors.js';
import { requirePermission } from '../../../core/http/guards.js';
import type { ZodFastifyInstance } from '../../../core/modules/types.js';
import { accountToDto, checkAccount, connectManual, disconnectAccount, regenerateVerifyToken, webhookUrlFor } from '../accounts.js';
import { type WhatsAppRuntime, isAccountUsable, loadAccount } from '../runtime.js';
import { ensureCatalog, listTemplates, syncTemplates } from '../templates.js';

/**
 * Clinic admin (`whatsapp.manage`): the number of the clinic (manual credentials of its own Meta
 * app), webhook verify token, connection test, disconnect and the template catalog. Secrets never
 * leave the server: the DTO shows the last 4 characters of the token and whether there is an app secret.
 */
export async function registerAdminRoutes(app: ZodFastifyInstance, rt: WhatsAppRuntime): Promise<void> {
  const manage = requirePermission('whatsapp.manage');

  app.get('/account', { onRequest: manage, schema: { response: { 200: WhatsAppAccountResponseSchema } } }, async (request) => {
    const account = await loadAccount(rt, request.user.tenantId);
    return {
      account: account ? await accountToDto(rt, account) : null,
      graphVersion: rt.ctx.env.WHATSAPP_GRAPH_VERSION,
      fakeGateway: rt.ctx.env.WHATSAPP_FAKE_GATEWAY,
    };
  });

  app.put(
    '/account',
    { onRequest: manage, schema: { body: WhatsAppManualCredentialsBodySchema, response: { 200: WhatsAppConnectResponseSchema } } },
    async (request) => {
      const tenantId = request.user.tenantId;
      const { account, verifyToken } = await connectManual(rt, tenantId, request.body, request.user.id);
      await rt.ctx.audit.log({
        ...auditActor(request),
        action: 'whatsapp.account.connect',
        entity: 'whatsapp_account',
        entityId: account.id,
        metadata: {
          mode: 'manual',
          wabaId: account.wabaId,
          phoneNumberId: account.phoneNumberId,
          tokenChanged: !!request.body.accessToken,
          appSecretChanged: !!request.body.appSecret,
          verifyTokenIssued: !!verifyToken,
        },
      });
      return { account: await accountToDto(rt, account), verifyToken };
    },
  );

  app.post('/account/verify-token', { onRequest: manage, schema: { response: { 200: WhatsAppVerifyTokenResponseSchema } } }, async (request) => {
    const tenantId = request.user.tenantId;
    const account = await loadAccount(rt, tenantId);
    if (!account || account.mode !== 'manual' || account.status === 'disconnected') {
      throw new AppError(409, WHATSAPP_ERROR_CODES.notConnected, 'Conecte o número da clínica antes de gerar o verify token.');
    }
    const verifyToken = await regenerateVerifyToken(rt, account);
    await rt.ctx.audit.log({ ...auditActor(request), action: 'whatsapp.account.verify_token', entity: 'whatsapp_account', entityId: account.id });
    return { verifyToken, webhookUrl: await webhookUrlFor(rt, tenantId, account.id) };
  });

  app.post('/account/test', { onRequest: manage, schema: { response: { 200: WhatsAppTestResponseSchema } } }, async (request) => {
    const account = await loadAccount(rt, request.user.tenantId);
    if (!account || account.status === 'disconnected') throw new AppError(409, WHATSAPP_ERROR_CODES.notConnected, 'O WhatsApp não está conectado.');
    const result = await checkAccount(rt, account);
    return { ok: result.ok, account: await accountToDto(rt, result.account), error: result.error };
  });

  app.delete(
    '/account',
    { onRequest: manage, schema: { querystring: WhatsAppDisconnectQuerySchema, response: { 200: z.object({ account: WhatsAppAccountResponseSchema.shape.account }) } } },
    async (request) => {
      if (request.query.confirm !== WHATSAPP_DISCONNECT_CONFIRM) {
        throw new AppError(400, WHATSAPP_ERROR_CODES.confirmRequired, `Para desconectar, confirme digitando ${WHATSAPP_DISCONNECT_CONFIRM}.`);
      }
      const account = await loadAccount(rt, request.user.tenantId);
      if (!account) throw Errors.notFound('O WhatsApp não está conectado.');
      const updated = await disconnectAccount(rt, account);
      await rt.ctx.audit.log({
        ...auditActor(request),
        action: 'whatsapp.account.disconnect',
        entity: 'whatsapp_account',
        entityId: account.id,
        metadata: { mode: account.mode, wabaId: account.wabaId, phoneNumberId: account.phoneNumberId },
      });
      return { account: await accountToDto(rt, updated) };
    },
  );

  app.get('/templates', { onRequest: manage, schema: { response: { 200: WhatsAppTemplateListResponseSchema } } }, async (request) => {
    const account = await loadAccount(rt, request.user.tenantId);
    return { items: await listTemplates(rt, account) };
  });

  app.post('/templates/create', { onRequest: manage, schema: { response: { 200: WhatsAppTemplateActionResponseSchema } } }, async (request) => {
    const account = await loadAccount(rt, request.user.tenantId);
    if (!isAccountUsable(account)) throw new AppError(409, WHATSAPP_ERROR_CODES.notConnected, 'O WhatsApp não está conectado.');
    const created = await ensureCatalog(rt, account);
    await rt.ctx.audit.log({ ...auditActor(request), action: 'whatsapp.templates.create', entity: 'whatsapp_account', entityId: account.id, metadata: { created: created.created } });
    return { items: await listTemplates(rt, account), created: created.created, failed: created.failed };
  });

  app.post('/templates/sync', { onRequest: manage, schema: { response: { 200: WhatsAppTemplateActionResponseSchema } } }, async (request) => {
    const account = await loadAccount(rt, request.user.tenantId);
    if (!isAccountUsable(account)) throw new AppError(409, WHATSAPP_ERROR_CODES.notConnected, 'O WhatsApp não está conectado.');
    const synced = await syncTemplates(rt, account);
    return { items: await listTemplates(rt, account), created: [], failed: synced.failed };
  });
}
