import { createHmac } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { WhatsAppPublicConsentTextResponseSchema } from '@jornada/shared';
import { z } from 'zod';
import { safeEqual, sha256 } from '../../../core/crypto/index.js';
import { tenantDomains, tenants } from '../../../core/db/schema.js';
import type { ZodFastifyInstance } from '../../../core/modules/types.js';
import { normalizeHost } from '../../../core/tenancy/resolver.js';
import { consentTextOf } from '../consent.js';
import type { WhatsAppWebhookJob } from '../inbound.js';
import { WHATSAPP_JOBS, type WhatsAppRuntime, appSecretFor, isEnabled } from '../runtime.js';
import { whatsappAccounts } from '../schema.js';

/** Meta retries webhooks for days and bursts on campaigns: generous per-IP limit. */
const webhookRateLimit = { max: 3000, timeWindow: '1 minute' };
const WEBHOOK_BODY_LIMIT = 3 * 1024 * 1024;

const AccountParams = z.object({ accountId: z.string().max(64) });
const VerifyQuery = z.object({
  'hub.mode': z.string().max(40).optional(),
  'hub.verify_token': z.string().max(200).optional(),
  'hub.challenge': z.string().max(200).optional(),
});
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** `X-Hub-Signature-256: sha256=<hex HMAC-SHA256(app secret, raw body)>`, compared in constant time. */
export function verifySignature(rawBody: Buffer, header: string | undefined, appSecret: string): boolean {
  if (!header) return false;
  const value = header.trim();
  if (!value.toLowerCase().startsWith('sha256=')) return false;
  const expected = `sha256=${createHmac('sha256', appSecret).update(rawBody).digest('hex')}`;
  return safeEqual(`sha256=${value.slice(7).toLowerCase()}`, expected);
}

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : {});
const arr = (v: unknown): Json[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === 'object') as Json[]) : []);
const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : typeof v === 'number' ? String(v) : null);

function header(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Unguarded routes (`/api/m/whatsapp/public`):
 * - `GET|POST /webhook/:accountId` — per-account webhook of the manual mode. The tenant comes from
 *   the ACCOUNT (random id in the URL), never from the Host; a Host that is another clinic's domain
 *   is refused (404). GET = `hub.challenge` handshake with the account's verify token (hash, constant
 *   time); POST = HMAC of the raw body with the account's App Secret, cross-checks of `entry.id`
 *   (WABA) and `metadata.phone_number_id`, then one `whatsapp.webhook` job per change and a fast 200.
 * - `GET /consent-text` — consent text of the clinic of the Host (invite page, no session).
 */
export async function registerPublicRoutes(app: ZodFastifyInstance, rt: WhatsAppRuntime): Promise<void> {
  const { db, logger } = rt.ctx;

  async function findAccount(accountId: string) {
    if (!UUID_RE.test(accountId)) return null;
    const [row] = await db
      .select({ account: whatsappAccounts, tenantStatus: tenants.status })
      .from(whatsappAccounts)
      .innerJoin(tenants, eq(tenants.id, whatsappAccounts.tenantId))
      .where(eq(whatsappAccounts.id, accountId))
      .limit(1);
    return row ?? null;
  }

  /** The Host must not be the domain of ANOTHER clinic (platform host and unknown hosts are fine). */
  async function hostAllowed(host: string | undefined, tenantId: string): Promise<boolean> {
    const domain = normalizeHost(host);
    if (!domain) return true;
    const [row] = await db.select({ tenantId: tenantDomains.tenantId }).from(tenantDomains).where(eq(tenantDomains.domain, domain)).limit(1);
    return !row || row.tenantId === tenantId;
  }

  app.get(
    '/webhook/:accountId',
    { config: { rateLimit: webhookRateLimit }, schema: { params: AccountParams, querystring: VerifyQuery } },
    async (request, reply) => {
      reply.header('cache-control', 'no-store');
      const found = await findAccount(request.params.accountId);
      if (!found || !(await hostAllowed(request.host, found.account.tenantId))) return reply.status(404).send();
      const { account } = found;
      const q = request.query;
      const challenge = q['hub.challenge'] ?? '';
      const ok =
        q['hub.mode'] === 'subscribe' &&
        !!account.verifyTokenHash &&
        !!q['hub.verify_token'] &&
        safeEqual(sha256(q['hub.verify_token']), account.verifyTokenHash) &&
        /^[A-Za-z0-9._-]{1,200}$/.test(challenge);
      if (!ok) {
        logger.warn({ tenantId: account.tenantId, accountId: account.id }, 'whatsapp: webhook verification refused');
        return reply.status(403).send();
      }
      await db.update(whatsappAccounts).set({ webhookVerifiedAt: new Date() }).where(eq(whatsappAccounts.id, account.id));
      return reply.status(200).type('text/plain; charset=utf-8').send(challenge);
    },
  );

  await app.register(async (hook) => {
    // Raw bytes for the HMAC: never parse before verifying the signature.
    hook.removeAllContentTypeParsers();
    hook.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: WEBHOOK_BODY_LIMIT }, (_request, body, done) => done(null, body));
    hook.post('/webhook/:accountId', { config: { rateLimit: webhookRateLimit }, bodyLimit: WEBHOOK_BODY_LIMIT, schema: { params: AccountParams } }, async (request, reply) => {
      const found = await findAccount((request.params as z.infer<typeof AccountParams>).accountId);
      if (!found || !(await hostAllowed(request.host, found.account.tenantId))) return reply.status(404).send();
      const { account, tenantStatus } = found;
      const raw = Buffer.isBuffer(request.body) ? request.body : Buffer.alloc(0);
      const secret = appSecretFor(rt, account);
      if (!secret || !verifySignature(raw, header(request.headers['x-hub-signature-256']), secret)) {
        logger.warn({ tenantId: account.tenantId, accountId: account.id }, 'whatsapp: webhook signature missing or invalid');
        return reply.status(401).send();
      }
      let payload: Json;
      try {
        payload = obj(JSON.parse(raw.toString('utf8')));
      } catch {
        return reply.status(400).send();
      }
      await db.update(whatsappAccounts).set({ lastWebhookAt: new Date() }).where(eq(whatsappAccounts.id, account.id));
      if (tenantStatus !== 'active' || account.status === 'disconnected' || !(await isEnabled(rt, account.tenantId))) {
        logger.info({ tenantId: account.tenantId, accountId: account.id }, 'whatsapp: webhook dropped (tenant suspended, module off or account disconnected)');
        return reply.status(200).send('OK');
      }
      if (str(payload.object) !== 'whatsapp_business_account') return reply.status(200).send('OK');
      let queued = 0;
      for (const entry of arr(payload.entry)) {
        if (str(entry.id) !== account.wabaId) {
          logger.warn({ tenantId: account.tenantId, accountId: account.id }, 'whatsapp: webhook entry of another WABA dropped');
          continue;
        }
        for (const change of arr(entry.changes)) {
          const field = str(change.field);
          const value = obj(change.value);
          if (!field) continue;
          const phoneNumberId = str(obj(value.metadata).phone_number_id);
          if (field === 'messages' && phoneNumberId !== account.phoneNumberId) {
            logger.warn({ tenantId: account.tenantId, accountId: account.id, field }, 'whatsapp: webhook change of another phone number dropped');
            continue;
          }
          await rt.ctx.jobs.send<WhatsAppWebhookJob>(WHATSAPP_JOBS.webhook, { tenantId: account.tenantId, accountId: account.id, field, value });
          queued++;
        }
      }
      logger.debug({ tenantId: account.tenantId, queued }, 'whatsapp: webhook accepted');
      return reply.status(200).send('OK');
    });
  });

  app.get('/consent-text', { schema: { response: { 200: WhatsAppPublicConsentTextResponseSchema } } }, async (request, reply) => {
    reply.header('cache-control', 'no-store');
    const tenant = await request.server.core.tenants.resolve(request.host);
    if (!tenant || tenant.status !== 'active' || !(await isEnabled(rt, tenant.id))) return { available: false, text: null };
    return { available: true, text: await consentTextOf(rt, tenant.id) };
  });
}
