/**
 * Test helpers of the whatsapp module (not a test file: imported by `*.test.ts`).
 */
import { createHmac } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { WHATSAPP_TEMPLATE_KEYS } from '@jornada/shared';
import { encrypt, sha256 } from '../../core/crypto/index.js';
import type { ApiModuleDefinition } from '../../core/modules/types.js';
import { initialTheme } from '../../core/platform/tenants.js';
import { type BuildTestAppOptions, type TestApp, type TestTenant, type TestUser, buildTestApp } from '../../test/helpers.js';
import { multipart } from '../../test/multipart.js';
import { agendaModule } from '../agenda/index.js';
import { chatModule } from '../chat/index.js';
import { chatConversations, chatMessages } from '../chat/schema.js';
import { journeyModule } from '../journey/index.js';
import { FakeWhatsAppGateway } from './fake-gateway.js';
import type { WhatsAppGateway } from './gateway.js';
import { createWhatsAppModule } from './index.js';
import type { WhatsAppModuleOptions } from './runtime.js';
import { type WhatsAppAccountRow, whatsappAccounts, whatsappContacts, whatsappTemplates } from './schema.js';
import { TEMPLATE_LANGUAGE, templateDefinition } from './templates.js';

/**
 * Chat settings of the world unless `chatSettings` overrides them: no out-of-hours auto-reply, so a
 * patient message never adds a system message (and an extra Meta send) just because the suite runs
 * after 18h or on a weekend (same as `chatWorld`).
 */
const TEST_NO_AUTO_REPLY = { outOfHoursAutoReply: null } as const;

export const BASE = '/api/m/whatsapp';
export const APP_SECRET = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
export const ACCESS_TOKEN = 'EAAG-test-token-0000000000000000000000001234';
export const VERIFY_TOKEN = 'verify-token-de-teste-123';

export interface WaTestApp extends TestApp {
  fake: FakeWhatsAppGateway;
}

/**
 * App with journey + chat + agenda + whatsapp. The fake gateway is shared (inspect `fake.sent`);
 * `realGateway` replaces the real one (e.g. a RealWhatsAppGateway pointed at a local Graph mock).
 * Fake statuses are off by default (`fakeStatusDelays: null`).
 */
export async function buildWaApp(
  opts: Omit<BuildTestAppOptions, 'modules'> & {
    realGateway?: (fake: FakeWhatsAppGateway) => WhatsAppGateway;
    /** Use the module's own RealWhatsAppGateway built from env (WHATSAPP_GRAPH_BASE_URL → local Graph mock). */
    envGateway?: boolean;
    fakeStatusDelays?: WhatsAppModuleOptions['fakeStatusDelays'];
  } = {},
): Promise<WaTestApp> {
  const fake = new FakeWhatsAppGateway();
  const realGateway = opts.realGateway;
  const wa = createWhatsAppModule({
    fakeGateway: fake,
    fakeStatusDelays: opts.fakeStatusDelays === undefined ? null : opts.fakeStatusDelays,
    // Manual accounts talk to the shared fake unless a test plugs a real gateway (local Graph mock).
    ...(opts.envGateway ? {} : { realGateway: () => (realGateway ? realGateway(fake) : fake) }),
  });
  const modules: readonly ApiModuleDefinition[] = [journeyModule, chatModule, agendaModule, wa];
  const { realGateway: _r, envGateway: _e, fakeStatusDelays: _f, ...appOpts } = opts;
  const t = await buildTestApp({ ...appOpts, modules });
  return Object.assign(t, { fake });
}

export interface WaWorld {
  tenant: TestTenant;
  admin: TestUser;
  staff: TestUser;
  patient: TestUser;
  account: WhatsAppAccountRow;
}

let seq = 0;
/** Unique 13-digit-ish Graph ids (phone_number_id is globally unique). */
export function graphId(prefix = '1'): string {
  seq += 1;
  return `${prefix}${Date.now().toString().slice(-8)}${String(seq).padStart(4, '0')}`;
}

/**
 * Clinic with journey/chat/agenda/whatsapp on, admin + staff + patient (phone `11991110003`) and an
 * active WhatsApp account (`manual` with encrypted token/secret and verify token, or `demo`) whose
 * catalog templates are APPROVED.
 */
export async function waWorld(
  t: TestApp,
  opts: {
    mode?: 'manual' | 'demo' | 'none';
    settings?: Record<string, unknown>;
    chatSettings?: Record<string, unknown>;
    patientPhone?: string | null;
    name?: string;
    domains?: string[];
    templates?: boolean;
  } = {},
): Promise<WaWorld> {
  const name = opts.name ?? 'Fadel Clinic';
  const tenant = await t.factory.tenant({
    name,
    theme: initialTheme(name),
    ...(opts.domains ? { domains: opts.domains } : {}),
    modules: {
      journey: true,
      chat: { enabled: true, settings: { ...TEST_NO_AUTO_REPLY, ...opts.chatSettings } },
      agenda: true,
      whatsapp: { enabled: true, settings: opts.settings ?? {} },
    },
  });
  const admin = await t.factory.admin(tenant, { name: 'Marta Admin' });
  const staff = await t.factory.staff(tenant, { name: 'Ana Souza', jobTitle: 'Atendimento' });
  const patient = await t.factory.patient(tenant, { name: 'Carla Mendes', phone: opts.patientPhone === undefined ? '11991110003' : opts.patientPhone });
  let account: WhatsAppAccountRow | undefined;
  if (opts.mode !== 'none') {
    const key = t.env.APP_ENCRYPTION_KEY;
    const manual = (opts.mode ?? 'manual') === 'manual';
    [account] = await t.db
      .insert(whatsappAccounts)
      .values({
        tenantId: tenant.id,
        mode: manual ? 'manual' : 'demo',
        wabaId: graphId('8'),
        phoneNumberId: graphId('1'),
        displayPhoneNumber: '+55 11 4000-0000',
        verifiedName: name,
        qualityRating: 'GREEN',
        status: 'active',
        ...(manual
          ? { accessTokenEnc: encrypt(ACCESS_TOKEN, key), tokenLast4: ACCESS_TOKEN.slice(-4), appSecretEnc: encrypt(APP_SECRET, key), verifyTokenHash: sha256(VERIFY_TOKEN) }
          : {}),
        connectedAt: new Date(),
      })
      .returning();
    if (opts.templates !== false) {
      await t.db.insert(whatsappTemplates).values(
        WHATSAPP_TEMPLATE_KEYS.map((k) => ({
          tenantId: tenant.id,
          accountId: account!.id,
          key: k,
          name: k,
          language: TEMPLATE_LANGUAGE,
          components: templateDefinition(k, `https://${tenant.host}`).components,
          status: 'APPROVED',
        })),
      );
    }
  }
  return { tenant, admin, staff, patient, account: account! };
}

export function sign(raw: string | Buffer, secret = APP_SECRET): string {
  return `sha256=${createHmac('sha256', secret).update(raw).digest('hex')}`;
}

export interface InboundMessageInput {
  from: string;
  id?: string;
  text?: string;
  type?: string;
  extra?: Record<string, unknown>;
  profileName?: string;
  timestamp?: Date;
}

let wamidSeq = 0;
export function wamid(): string {
  wamidSeq += 1;
  return `wamid.TEST${Date.now()}${wamidSeq}`;
}

/** Webhook body (`object: whatsapp_business_account`) with inbound messages and/or statuses. */
export function webhookPayload(
  account: Pick<WhatsAppAccountRow, 'wabaId' | 'phoneNumberId'>,
  input: { messages?: InboundMessageInput[]; statuses?: Record<string, unknown>[]; field?: string; value?: Record<string, unknown> },
): Record<string, unknown> {
  if (input.field && input.field !== 'messages') {
    return { object: 'whatsapp_business_account', entry: [{ id: account.wabaId, changes: [{ field: input.field, value: input.value ?? {} }] }] };
  }
  const messages = (input.messages ?? []).map((m) => ({
    from: m.from,
    id: m.id ?? wamid(),
    timestamp: String(Math.floor((m.timestamp ?? new Date()).getTime() / 1000)),
    type: m.type ?? 'text',
    ...(m.type && m.type !== 'text' ? {} : { text: { body: m.text ?? 'Olá' } }),
    ...(m.extra ?? {}),
  }));
  const contacts = (input.messages ?? []).map((m) => ({ profile: { name: m.profileName ?? 'Contato' }, wa_id: m.from }));
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        id: account.wabaId,
        changes: [
          {
            field: 'messages',
            value: {
              messaging_product: 'whatsapp',
              metadata: { display_phone_number: '551140000000', phone_number_id: account.phoneNumberId },
              ...(contacts.length ? { contacts } : {}),
              ...(messages.length ? { messages } : {}),
              ...(input.statuses ? { statuses: input.statuses } : {}),
            },
          },
        ],
      },
    ],
  };
}

/** Signed POST to the account webhook (`secret: null` = no signature header). */
export async function postWebhook(t: TestApp, account: Pick<WhatsAppAccountRow, 'id'>, payload: unknown, opts: { secret?: string | null; host?: string } = {}) {
  const raw = JSON.stringify(payload);
  const headers: Record<string, string> = { 'content-type': 'application/json', host: opts.host ?? 'graph-callback.test' };
  if (opts.secret !== null) headers['x-hub-signature-256'] = sign(raw, opts.secret ?? APP_SECRET);
  return t.app.inject({ method: 'POST', url: `${BASE}/public/webhook/${account.id}`, headers, payload: raw });
}

/** Simulates a WhatsApp message from `from` (webhook + jobs drained). */
export async function receive(t: WaTestApp, w: WaWorld, input: InboundMessageInput): Promise<string> {
  const id = input.id ?? wamid();
  const res = await postWebhook(t, w.account, webhookPayload(w.account, { messages: [{ ...input, id }] }));
  if (res.statusCode !== 200) throw new Error(`webhook failed: ${res.statusCode} ${res.body}`);
  await t.jobs.drain();
  return id;
}

export async function conversationOf(t: TestApp, w: WaWorld, patientId = w.patient.id) {
  const [row] = await t.db
    .select()
    .from(chatConversations)
    .where(and(eq(chatConversations.tenantId, w.tenant.id), eq(chatConversations.patientId, patientId)))
    .limit(1);
  return row ?? null;
}

export async function messagesOf(t: TestApp, conversationId: string) {
  return t.db.select().from(chatMessages).where(eq(chatMessages.conversationId, conversationId)).orderBy(chatMessages.createdAt);
}

export async function chatMessage(t: TestApp, id: string) {
  const [row] = await t.db.select().from(chatMessages).where(eq(chatMessages.id, id));
  return row!;
}

export async function contactOf(t: TestApp, w: WaWorld, patientId = w.patient.id) {
  const [row] = await t.db
    .select()
    .from(whatsappContacts)
    .where(and(eq(whatsappContacts.tenantId, w.tenant.id), eq(whatsappContacts.patientId, patientId)))
    .limit(1);
  return row ?? null;
}

/** The patient wrote on WhatsApp (window open) — contact + conversation on the whatsapp channel. */
export async function openWindow(t: WaTestApp, w: WaWorld, text = 'Oi, tudo bem?'): Promise<string> {
  await receive(t, w, { from: '5511991110003', text });
  const conv = await conversationOf(t, w);
  return conv!.id;
}

/** Staff reply through the chat API (follows the conversation channel). */
export async function staffReply(t: TestApp, user: TestUser, conversationId: string, body: string | Record<string, unknown>) {
  return t.app.inject({
    method: 'POST',
    url: `/api/m/chat/conversations/${conversationId}/messages`,
    headers: await t.login(user),
    payload: typeof body === 'string' ? { body } : body,
  });
}

/** Uploads a chat attachment as `user` (`POST /api/files`) and returns the file id. */
export async function uploadAttachment(t: TestApp, user: TestUser, file: { name: string; content: Buffer; mime: string; patientId?: string }): Promise<string> {
  const form = await multipart([
    { name: 'purpose', value: 'chat.attachment' },
    ...(file.patientId ? [{ name: 'patientId', value: file.patientId }] : []),
    { name: 'file', filename: file.name, content: file.content, contentType: file.mime },
  ]);
  const res = await t.app.inject({ method: 'POST', url: '/api/files', headers: { ...(await t.login(user)), ...form.headers }, payload: form.payload });
  if (res.statusCode !== 201) throw new Error(`upload failed: ${res.statusCode} ${res.body}`);
  return (res.json() as { id: string }).id;
}

/** Delivery status webhook (`statuses[]`) for `wamid`. */
export async function deliverStatus(t: WaTestApp, w: WaWorld, wamidValue: string, status: string, extra: Record<string, unknown> = {}) {
  const res = await postWebhook(
    t,
    w.account,
    webhookPayload(w.account, { statuses: [{ id: wamidValue, status, timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: '5511991110003', ...extra }] }),
  );
  if (res.statusCode !== 200) throw new Error(`webhook failed: ${res.statusCode} ${res.body}`);
  await t.jobs.drain();
}
