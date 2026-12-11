import { and, eq, ne } from 'drizzle-orm';
import {
  WHATSAPP_ERROR_CODES,
  WHATSAPP_SOCKET_EVENTS,
  type WhatsAppAccountDto,
  type WhatsAppAccountError,
  type WhatsAppAccountEvent,
  type WhatsAppManualCredentialsBody,
  type WhatsAppPublicSettings,
  whatsappErrorMessage,
} from '@jornada/shared';
import { encrypt, randomToken, sha256 } from '../../core/crypto/index.js';
import { isUniqueViolation } from '../../core/db/client.js';
import { users } from '../../core/db/schema.js';
import { AppError } from '../../core/http/errors.js';
import { tenantBaseUrl } from '../../core/tenancy/theme.js';
import { WhatsAppApiError } from './gateway.js';
import {
  WHATSAPP_JOBS,
  WHATSAPP_WEBHOOK_FIELDS,
  type WhatsAppRuntime,
  appSecretFor,
  credsFor,
  gatewayFor,
  isAccountUsable,
  loadAccount,
} from './runtime.js';
import { type WhatsAppAccountRow, type WhatsAppErrorRecord, whatsappAccounts } from './schema.js';

const PUBLIC_CACHE_TTL_MS = 30_000;

export interface TemplatesSyncJob {
  tenantId?: string;
  /** Create the catalog templates missing on the WABA (connect). */
  createMissing?: boolean;
}

/** Error record kept on the account (Meta code/subcode/title; never message content or tokens). */
export function errorRecord(err: unknown): WhatsAppErrorRecord {
  if (err instanceof WhatsAppApiError) {
    return {
      code: err.code,
      subcode: err.subcode,
      title: err.title,
      message: (whatsappErrorMessage(err.code) ?? err.message).slice(0, 500),
      at: new Date().toISOString(),
    };
  }
  return { code: null, subcode: null, title: null, message: 'Falha inesperada ao falar com a Meta.', at: new Date().toISOString() };
}

/** Public URL of the webhook of an account (primary domain of the clinic, else PLATFORM_HOST). */
export async function webhookUrlFor(rt: WhatsAppRuntime, tenantId: string, accountId: string): Promise<string> {
  const base =
    (await tenantBaseUrl(rt.ctx.db, tenantId, rt.ctx.env.PUBLIC_BASE_URL_TEMPLATE)) ??
    (rt.ctx.env.PLATFORM_HOST ? `https://${rt.ctx.env.PLATFORM_HOST}` : '');
  return `${base}/api/m/whatsapp/public/webhook/${accountId}`;
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

export async function accountToDto(rt: WhatsAppRuntime, account: WhatsAppAccountRow): Promise<WhatsAppAccountDto> {
  let connectedBy: { id: string; name: string } | null = null;
  if (account.connectedBy) {
    const [u] = await rt.ctx.db
      .select({ id: users.id, name: users.name })
      .from(users)
      .where(and(eq(users.tenantId, account.tenantId), eq(users.id, account.connectedBy)))
      .limit(1);
    connectedBy = u ?? null;
  }
  const lastError: WhatsAppAccountError | null = account.lastError
    ? {
        code: account.lastError.code ?? null,
        subcode: account.lastError.subcode ?? null,
        title: account.lastError.title ?? null,
        message: account.lastError.message ?? null,
        at: account.lastError.at,
      }
    : null;
  return {
    id: account.id,
    mode: account.mode === 'demo' ? 'demo' : 'manual',
    status: account.status as WhatsAppAccountDto['status'],
    wabaId: account.wabaId,
    phoneNumberId: account.phoneNumberId,
    displayPhoneNumber: account.displayPhoneNumber,
    verifiedName: account.verifiedName,
    nameStatus: account.nameStatus,
    qualityRating: account.qualityRating,
    messagingLimitTier: account.messagingLimitTier,
    tokenLast4: account.tokenLast4,
    hasAppSecret: !!account.appSecretEnc,
    hasVerifyToken: !!account.verifyTokenHash,
    webhookUrl: await webhookUrlFor(rt, account.tenantId, account.id),
    webhookFields: [...WHATSAPP_WEBHOOK_FIELDS],
    webhookVerifiedAt: iso(account.webhookVerifiedAt),
    lastWebhookAt: iso(account.lastWebhookAt),
    webhookSubscribedAt: iso(account.webhookSubscribedAt),
    lastError,
    connectedAt: iso(account.connectedAt),
    connectedBy,
    healthCheckedAt: iso(account.healthCheckedAt),
    updatedAt: account.updatedAt.toISOString(),
  };
}

/** Bootstrap `publicState`: connected + display number (cached ~30 s, invalidated on account changes). */
export async function publicStateOf(rt: WhatsAppRuntime, tenantId: string): Promise<WhatsAppPublicSettings> {
  const cached = rt.publicCache.get(tenantId);
  if (cached && Date.now() - cached.at < PUBLIC_CACHE_TTL_MS) return cached.value;
  const account = await loadAccount(rt, tenantId);
  const value = { connected: isAccountUsable(account), displayPhone: isAccountUsable(account) ? (account.displayPhoneNumber ?? null) : null };
  rt.publicCache.set(tenantId, { at: Date.now(), value });
  return value;
}

export function invalidatePublicState(rt: WhatsAppRuntime, tenantId: string): void {
  rt.publicCache.delete(tenantId);
}

/** `whatsapp:account` to each admin of the tenant. */
export async function emitAccountEvent(rt: WhatsAppRuntime, tenantId: string, account: Pick<WhatsAppAccountRow, 'status' | 'qualityRating'> | null): Promise<void> {
  invalidatePublicState(rt, tenantId);
  const admins = await rt.ctx.db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.role, 'admin'), eq(users.status, 'active')));
  const payload: WhatsAppAccountEvent = {
    status: (account?.status as WhatsAppAccountEvent['status']) ?? null,
    qualityRating: account?.qualityRating ?? null,
  };
  for (const a of admins) rt.ctx.realtime.toUser(tenantId, a.id, WHATSAPP_SOCKET_EVENTS.account, payload);
}

/**
 * The token stopped working (expired/revoked/missing permission): account `error`, last error kept,
 * admins notified once per transition.
 */
export async function markAccountError(rt: WhatsAppRuntime, account: WhatsAppAccountRow, err: unknown): Promise<void> {
  const record = errorRecord(err);
  const [updated] = await rt.ctx.db
    .update(whatsappAccounts)
    .set({ status: 'error', lastError: record })
    .where(and(eq(whatsappAccounts.tenantId, account.tenantId), eq(whatsappAccounts.id, account.id), ne(whatsappAccounts.status, 'disconnected')))
    .returning();
  if (!updated) return;
  if (account.status !== 'error') {
    await rt.ctx.notify.notify({
      tenantId: account.tenantId,
      roles: ['admin'],
      type: 'whatsapp.account.error',
      title: 'WhatsApp desconectado',
      body: `O WhatsApp da clínica parou de enviar mensagens: ${record.message ?? 'erro na Meta'}. Atualize as credenciais.`,
      url: '/painel/configuracoes/whatsapp',
      tag: 'whatsapp-account',
      vars: { error: record.message ?? '' },
    });
  }
  await emitAccountEvent(rt, account.tenantId, updated);
}

/** Keeps the last (non-token) error on the account for the admin card. */
export async function recordAccountError(rt: WhatsAppRuntime, account: WhatsAppAccountRow, err: unknown): Promise<void> {
  await rt.ctx.db
    .update(whatsappAccounts)
    .set({ lastError: errorRecord(err) })
    .where(and(eq(whatsappAccounts.tenantId, account.tenantId), eq(whatsappAccounts.id, account.id)));
}

function graphFailure(err: unknown, fallback: { code: string; message: string; status?: number }): AppError {
  if (err instanceof WhatsAppApiError) {
    const details = { metaCode: err.code, metaSubcode: err.subcode, metaTitle: err.title, metaMessage: err.message.slice(0, 300) };
    if (err.status === 0) return new AppError(502, WHATSAPP_ERROR_CODES.unreachable, 'Não foi possível falar com a Meta agora. Tente de novo em instantes.', details);
    if (err.isTokenError) {
      return new AppError(400, WHATSAPP_ERROR_CODES.invalidToken, 'Token inválido, expirado ou sem as permissões whatsapp_business_messaging e whatsapp_business_management.', details);
    }
    return new AppError(fallback.status ?? 400, fallback.code, `${fallback.message}${err.message ? ` (Meta: ${err.message.slice(0, 200)})` : ''}`, details);
  }
  return new AppError(502, WHATSAPP_ERROR_CODES.unreachable, 'Não foi possível falar com a Meta agora. Tente de novo em instantes.');
}

/**
 * `PUT /account` (manual mode): validates the credentials on Meta — `GET /{phone_number_id}`,
 * the number belongs to the WABA (`GET /{waba_id}/phone_numbers`) and `POST /{waba_id}/subscribed_apps`
 * — then stores them encrypted. A verify token is generated when the account has none (returned once).
 */
export async function connectManual(
  rt: WhatsAppRuntime,
  tenantId: string,
  body: WhatsAppManualCredentialsBody,
  actorId: string,
): Promise<{ account: WhatsAppAccountRow; verifyToken: string | null }> {
  const { db, env } = rt.ctx;
  const existing = await loadAccount(rt, tenantId);
  const [other] = await db
    .select({ id: whatsappAccounts.id })
    .from(whatsappAccounts)
    .where(and(eq(whatsappAccounts.phoneNumberId, body.phoneNumberId), ne(whatsappAccounts.tenantId, tenantId)))
    .limit(1);
  if (other) throw new AppError(409, WHATSAPP_ERROR_CODES.phoneInUse, 'Este Phone Number ID já está conectado a outra clínica.');

  const samePhone = !!existing && existing.mode === 'manual' && existing.phoneNumberId === body.phoneNumberId;
  const accessToken = body.accessToken ?? (samePhone ? credsFor(rt, existing)?.accessToken : null) ?? null;
  const appSecret = body.appSecret ?? (samePhone ? appSecretFor(rt, existing) : null) ?? null;
  const missing = [...(accessToken ? [] : ['accessToken']), ...(appSecret ? [] : ['appSecret'])];
  if (missing.length > 0) {
    throw new AppError(400, WHATSAPP_ERROR_CODES.secretsRequired, 'Informe o token de acesso e o App Secret.', {
      fields: missing.map((m) => ({ path: `body.${m}`, message: 'Obrigatório' })),
    });
  }

  const gateway = gatewayFor(rt, { mode: 'manual' });
  const creds = { accessToken: accessToken! };
  let info;
  try {
    info = await gateway.getPhoneNumber(creds, body.phoneNumberId);
  } catch (err) {
    throw graphFailure(err, { code: WHATSAPP_ERROR_CODES.invalidPhoneNumberId, message: 'Phone Number ID não encontrado para este token.' });
  }
  let ids: string[];
  try {
    ids = await gateway.listPhoneNumbers(creds, body.wabaId);
  } catch (err) {
    throw graphFailure(err, { code: WHATSAPP_ERROR_CODES.phoneNotInWaba, message: 'WABA ID não encontrado para este token.' });
  }
  const acceptsAny = gateway.kind === 'fake' && ids.length === 0;
  if (!acceptsAny && !ids.includes(body.phoneNumberId)) {
    throw new AppError(400, WHATSAPP_ERROR_CODES.phoneNotInWaba, 'Este Phone Number ID não pertence à WABA informada.');
  }
  try {
    await gateway.subscribeApp(creds, body.wabaId);
  } catch (err) {
    throw graphFailure(err, { code: WHATSAPP_ERROR_CODES.subscribeFailed, message: 'Não foi possível inscrever o app nos webhooks da WABA.' });
  }

  const needsVerifyToken = !existing?.verifyTokenHash || existing.mode !== 'manual';
  const verifyToken = needsVerifyToken ? randomToken(24) : null;
  const now = new Date();
  const values = {
    mode: 'manual',
    wabaId: body.wabaId,
    phoneNumberId: body.phoneNumberId,
    displayPhoneNumber: info.displayPhoneNumber,
    verifiedName: info.verifiedName,
    nameStatus: info.nameStatus,
    qualityRating: info.qualityRating,
    messagingLimitTier: info.messagingLimitTier,
    accessTokenEnc: encrypt(accessToken!, env.APP_ENCRYPTION_KEY),
    tokenLast4: accessToken!.slice(-4),
    appSecretEnc: encrypt(appSecret!, env.APP_ENCRYPTION_KEY),
    ...(verifyToken ? { verifyTokenHash: sha256(verifyToken), webhookVerifiedAt: null } : {}),
    status: 'active',
    lastError: null,
    webhookSubscribedAt: now,
    healthCheckedAt: now,
    connectedBy: actorId,
    connectedAt: now,
    disconnectedAt: null,
  } as const;
  let account: WhatsAppAccountRow;
  try {
    const [row] = await db
      .insert(whatsappAccounts)
      .values({ tenantId, ...values })
      .onConflictDoUpdate({ target: whatsappAccounts.tenantId, set: { ...values, updatedAt: now } })
      .returning();
    account = row!;
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError(409, WHATSAPP_ERROR_CODES.phoneInUse, 'Este Phone Number ID já está conectado a outra clínica.');
    throw err;
  }
  await rt.ctx.jobs.send<TemplatesSyncJob>(WHATSAPP_JOBS.templatesSync, { tenantId, createMissing: true }, { singletonKey: `sync:${tenantId}` });
  await emitAccountEvent(rt, tenantId, account);
  return { account, verifyToken };
}

/** `POST /account/verify-token`: new verify token (the previous one stops working). Shown once. */
export async function regenerateVerifyToken(rt: WhatsAppRuntime, account: WhatsAppAccountRow): Promise<string> {
  const verifyToken = randomToken(24);
  await rt.ctx.db
    .update(whatsappAccounts)
    .set({ verifyTokenHash: sha256(verifyToken), webhookVerifiedAt: null })
    .where(and(eq(whatsappAccounts.tenantId, account.tenantId), eq(whatsappAccounts.id, account.id)));
  return verifyToken;
}

/**
 * `POST /account/test` and the daily health job: `GET /{phone_number_id}` with the stored token;
 * refreshes name/quality/tier. A working token brings an `error` account back to `active`.
 */
export async function checkAccount(rt: WhatsAppRuntime, account: WhatsAppAccountRow): Promise<{ ok: boolean; account: WhatsAppAccountRow; error: WhatsAppErrorRecord | null }> {
  const creds = credsFor(rt, account);
  if (!creds) {
    const error: WhatsAppErrorRecord = { code: null, subcode: null, title: null, message: 'Credenciais ausentes: cole o token de acesso novamente.', at: new Date().toISOString() };
    return { ok: false, account, error };
  }
  try {
    const info = await gatewayFor(rt, account).getPhoneNumber(creds, account.phoneNumberId);
    const qualityDropped = info.qualityRating === 'RED' && account.qualityRating !== 'RED';
    const [updated] = await rt.ctx.db
      .update(whatsappAccounts)
      .set({
        displayPhoneNumber: info.displayPhoneNumber ?? account.displayPhoneNumber,
        verifiedName: info.verifiedName ?? account.verifiedName,
        nameStatus: info.nameStatus ?? account.nameStatus,
        qualityRating: info.qualityRating ?? account.qualityRating,
        messagingLimitTier: info.messagingLimitTier ?? account.messagingLimitTier,
        healthCheckedAt: new Date(),
        ...(account.status === 'error' ? { status: 'active', lastError: null } : {}),
      })
      .where(and(eq(whatsappAccounts.tenantId, account.tenantId), eq(whatsappAccounts.id, account.id)))
      .returning();
    if (qualityDropped) {
      await rt.ctx.notify.notify({
        tenantId: account.tenantId,
        roles: ['admin'],
        type: 'whatsapp.account.quality',
        title: 'Qualidade do WhatsApp baixa',
        body: 'A Meta classificou a qualidade do número da clínica como baixa (vermelha). Reduza mensagens iniciadas pela clínica.',
        url: '/painel/configuracoes/whatsapp',
        tag: 'whatsapp-account',
        vars: { quality: 'RED' },
      });
    }
    if (account.status === 'error' || qualityDropped) await emitAccountEvent(rt, account.tenantId, updated!);
    return { ok: true, account: updated!, error: null };
  } catch (err) {
    if (err instanceof WhatsAppApiError && err.isTokenError) await markAccountError(rt, account, err);
    else await recordAccountError(rt, account, err);
    const fresh = (await loadAccount(rt, account.tenantId)) ?? account;
    return { ok: false, account: fresh, error: errorRecord(err) };
  }
}

/**
 * `DELETE /account`: unsubscribes the app from the WABA (best effort), erases the secrets and keeps
 * the row (`disconnected`) — history and the webhook id stay.
 */
export async function disconnectAccount(rt: WhatsAppRuntime, account: WhatsAppAccountRow): Promise<WhatsAppAccountRow> {
  if (account.mode === 'manual') {
    const creds = credsFor(rt, account);
    if (creds) {
      try {
        await gatewayFor(rt, account).unsubscribeApp(creds, account.wabaId);
      } catch (err) {
        rt.ctx.logger.warn({ err: err instanceof WhatsAppApiError ? { code: err.code, status: err.status } : String(err), tenantId: account.tenantId }, 'whatsapp: unsubscribe failed on disconnect');
      }
    }
  }
  const [updated] = await rt.ctx.db
    .update(whatsappAccounts)
    .set({
      accessTokenEnc: null,
      tokenLast4: null,
      appSecretEnc: null,
      verifyTokenHash: null,
      pinEnc: null,
      status: 'disconnected',
      disconnectedAt: new Date(),
      webhookSubscribedAt: null,
    })
    .where(and(eq(whatsappAccounts.tenantId, account.tenantId), eq(whatsappAccounts.id, account.id)))
    .returning();
  await emitAccountEvent(rt, account.tenantId, updated!);
  return updated!;
}
