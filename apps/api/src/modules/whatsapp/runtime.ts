import { and, eq } from 'drizzle-orm';
import type { WhatsAppSettings } from '@jornada/shared';
import { decrypt } from '../../core/crypto/index.js';
import type { ModuleContext } from '../../core/modules/types.js';
import { FakeWhatsAppGateway } from './fake-gateway.js';
import type { WhatsAppCredentials, WhatsAppGateway } from './gateway.js';
import { RealWhatsAppGateway } from './real-gateway.js';
import { type WhatsAppAccountRow, whatsappAccounts } from './schema.js';

/** Queues of the module (pg-boss; prefix `whatsapp.`). */
export const WHATSAPP_JOBS = {
  /** One webhook change (`{ tenantId, accountId, field, value }`). */
  webhook: 'whatsapp.webhook',
  /** Free-text delivery of one chat message (singleton per chat message). */
  send: 'whatsapp.send',
  /** One template message (staff, reminders, invite). */
  templateSend: 'whatsapp.template.send',
  /** Daily + on connect: templates of the WABA. */
  templatesSync: 'whatsapp.templates.sync',
  /** Daily: token, number quality and tier. */
  accountHealth: 'whatsapp.account.health',
  /** Fake gateway: simulated status webhook (sent → delivered → read). */
  fakeStatus: 'whatsapp.fake.status',
  /** Blue ticks when the team reads the conversation. */
  markRead: 'whatsapp.mark.read',
} as const;

/** Webhook fields to subscribe in the Meta app (Webhooks → WhatsApp Business Account). */
export const WHATSAPP_WEBHOOK_FIELDS = [
  'messages',
  'message_template_status_update',
  'template_category_update',
  'phone_number_quality_update',
  'account_update',
] as const;

/** Seconds a finished job (with message content) stays in the pg-boss archive. */
export const CONTENT_JOB_RETENTION_SECONDS = 3600;

export interface WhatsAppModuleOptions {
  /** Real gateway factory (tests point it at a local Graph mock). Default: `fetch` + env. */
  realGateway?: (ctx: ModuleContext) => WhatsAppGateway;
  /** Fake gateway instance (tests share one to inspect sends). Default: one per core. */
  fakeGateway?: FakeWhatsAppGateway;
  /**
   * Delays (seconds) of the simulated `sent`, `delivered` and `read` statuses after a fake send;
   * null disables them (tests that check intermediate states).
   */
  fakeStatusDelays?: [number, number, number] | null;
}

/** Everything the routes and jobs of the module share inside one core (app or script). */
export interface WhatsAppRuntime {
  ctx: ModuleContext;
  real: WhatsAppGateway;
  fake: FakeWhatsAppGateway;
  fakeStatusDelays: [number, number, number] | null;
  /** Bootstrap `publicState` cache (tenantId → value), invalidated on account changes. */
  publicCache: Map<string, { at: number; value: { connected: boolean; displayPhone: string | null } }>;
}

export function createWhatsAppRuntime(ctx: ModuleContext, opts: WhatsAppModuleOptions = {}): WhatsAppRuntime {
  return {
    ctx,
    real:
      opts.realGateway?.(ctx) ??
      new RealWhatsAppGateway({ baseUrl: ctx.env.WHATSAPP_GRAPH_BASE_URL, version: ctx.env.WHATSAPP_GRAPH_VERSION }),
    fake: opts.fakeGateway ?? new FakeWhatsAppGateway(),
    fakeStatusDelays: opts.fakeStatusDelays === undefined ? [2, 6, 15] : opts.fakeStatusDelays,
    publicCache: new Map(),
  };
}

/**
 * One runtime per core: `routes`, `publicRoutes`, `onReady` and `seedDemo` receive different
 * ModuleContext objects that share the same core services, so the cache is keyed by the core's
 * ServiceRegistry (unique per core).
 */
export function runtimeCache(opts: WhatsAppModuleOptions): (ctx: ModuleContext) => WhatsAppRuntime {
  const runtimes = new WeakMap<object, WhatsAppRuntime>();
  return (ctx) => {
    let rt = runtimes.get(ctx.services);
    if (!rt) {
      rt = createWhatsAppRuntime(ctx, opts);
      runtimes.set(ctx.services, rt);
    }
    return rt;
  };
}

/** Demo accounts ALWAYS use the fake; WHATSAPP_FAKE_GATEWAY=true forces it for every account (dev/test). */
export function gatewayFor(rt: WhatsAppRuntime, account: Pick<WhatsAppAccountRow, 'mode'>): WhatsAppGateway {
  if (account.mode === 'demo' || rt.ctx.env.WHATSAPP_FAKE_GATEWAY) return rt.fake;
  return rt.real;
}

/** Decrypted credentials (only inside the request/worker that needs them). Null when missing/undecryptable. */
export function credsFor(rt: WhatsAppRuntime, account: Pick<WhatsAppAccountRow, 'mode' | 'accessTokenEnc'>): WhatsAppCredentials | null {
  if (account.mode === 'demo') return { accessToken: 'demo-account-token' };
  if (!account.accessTokenEnc) return null;
  try {
    return { accessToken: decrypt(account.accessTokenEnc, rt.ctx.env.APP_ENCRYPTION_KEY) };
  } catch (err) {
    rt.ctx.logger.error({ err }, 'whatsapp: could not decrypt the access token');
    return null;
  }
}

export function appSecretFor(rt: WhatsAppRuntime, account: Pick<WhatsAppAccountRow, 'appSecretEnc'>): string | null {
  if (!account.appSecretEnc) return null;
  try {
    return decrypt(account.appSecretEnc, rt.ctx.env.APP_ENCRYPTION_KEY);
  } catch (err) {
    rt.ctx.logger.error({ err }, 'whatsapp: could not decrypt the app secret');
    return null;
  }
}

/** The account can send/receive: demo, or manual + active/restricted (restricted = limited by Meta, still delivers). */
export function isAccountUsable(account: Pick<WhatsAppAccountRow, 'mode' | 'status'> | null | undefined): account is WhatsAppAccountRow {
  if (!account) return false;
  if (account.mode === 'demo') return account.status === 'active';
  return account.status === 'active' || account.status === 'restricted';
}

export async function loadAccount(rt: WhatsAppRuntime, tenantId: string): Promise<WhatsAppAccountRow | null> {
  const [row] = await rt.ctx.db.select().from(whatsappAccounts).where(eq(whatsappAccounts.tenantId, tenantId)).limit(1);
  return row ?? null;
}

export async function loadAccountById(rt: WhatsAppRuntime, tenantId: string, accountId: string): Promise<WhatsAppAccountRow | null> {
  const [row] = await rt.ctx.db
    .select()
    .from(whatsappAccounts)
    .where(and(eq(whatsappAccounts.tenantId, tenantId), eq(whatsappAccounts.id, accountId)))
    .limit(1);
  return row ?? null;
}

export async function settingsOf(rt: WhatsAppRuntime, tenantId: string): Promise<WhatsAppSettings> {
  return rt.ctx.modules.getSettings<WhatsAppSettings>(tenantId, 'whatsapp');
}

/** Module enabled for the tenant (every job/handler checks it first). */
export async function isEnabled(rt: WhatsAppRuntime, tenantId: string): Promise<boolean> {
  return rt.ctx.modules.isEnabled(tenantId, 'whatsapp');
}

/** Digits only (`wa_id` / `to` of the Cloud API). */
export function digits(phone: string | null | undefined): string {
  return (phone ?? '').replace(/\D/g, '');
}

/** Clips a free text for storage/logs (never message content in logs). */
export function clip(value: string | null | undefined, max: number): string | null {
  if (value === null || value === undefined) return null;
  const v = String(value);
  return v.length > max ? v.slice(0, max) : v;
}
