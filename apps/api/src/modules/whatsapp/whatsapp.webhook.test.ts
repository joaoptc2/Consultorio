import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { tenants } from '../../core/db/schema.js';
import { chatMessages } from '../chat/schema.js';
import { verifySignature } from './routes/public.js';
import { whatsappAccounts, whatsappMessages, whatsappUnmatched } from './schema.js';
import {
  APP_SECRET,
  BASE,
  VERIFY_TOKEN,
  type WaTestApp,
  buildWaApp,
  conversationOf,
  messagesOf,
  postWebhook,
  sign,
  waWorld,
  wamid,
  webhookPayload,
} from './test-utils.js';

describe('whatsapp — webhook (per-account URL, verify token, HMAC, cross-checks, dedupe)', () => {
  let t: WaTestApp;

  beforeAll(async () => {
    t = await buildWaApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(() => {
    t.fake.reset();
  });

  it('verifySignature: sha256=<hex HMAC of the raw body>, constant time, rejects other prefixes', () => {
    const raw = Buffer.from('{"a":1}');
    expect(verifySignature(raw, sign(raw), APP_SECRET)).toBe(true);
    expect(verifySignature(raw, sign(raw).toUpperCase().replace('SHA256=', 'sha256='), APP_SECRET)).toBe(true);
    expect(verifySignature(raw, sign(raw, 'outro-segredo-qualquer-123456'), APP_SECRET)).toBe(false);
    expect(verifySignature(raw, sign(Buffer.from('{"a":2}')), APP_SECRET)).toBe(false);
    expect(verifySignature(raw, undefined, APP_SECRET)).toBe(false);
    expect(verifySignature(raw, `sha1=${'0'.repeat(40)}`, APP_SECRET)).toBe(false);
  });

  it('GET handshake: echoes hub.challenge only with the account verify token (hash), marks the webhook as verified', async () => {
    const w = await waWorld(t);
    const url = `${BASE}/public/webhook/${w.account.id}`;
    const ok = await t.app.inject({ method: 'GET', url: `${url}?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=1158201444`, headers: { host: 'qualquer.test' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe('1158201444');
    expect(ok.headers['content-type']).toContain('text/plain');
    const [row] = await t.db.select().from(whatsappAccounts).where(eq(whatsappAccounts.id, w.account.id));
    expect(row!.webhookVerifiedAt).not.toBeNull();

    const wrong = await t.app.inject({ method: 'GET', url: `${url}?hub.mode=subscribe&hub.verify_token=errado&hub.challenge=1`, headers: { host: 'qualquer.test' } });
    expect(wrong.statusCode).toBe(403);
    const noMode = await t.app.inject({ method: 'GET', url: `${url}?hub.verify_token=${VERIFY_TOKEN}&hub.challenge=1`, headers: { host: 'qualquer.test' } });
    expect(noMode.statusCode).toBe(403);
    const xss = await t.app.inject({ method: 'GET', url: `${url}?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=%3Cscript%3E`, headers: { host: 'qualquer.test' } });
    expect(xss.statusCode).toBe(403);
    const unknown = await t.app.inject({ method: 'GET', url: `${BASE}/public/webhook/00000000-0000-4000-8000-000000000000?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1` });
    expect(unknown.statusCode).toBe(404);
    const notUuid = await t.app.inject({ method: 'GET', url: `${BASE}/public/webhook/abc?hub.mode=subscribe` });
    expect(notUuid.statusCode).toBe(404);
  });

  it('POST: valid signature → 200 and one job per change; invalid or missing signature → 401 without processing', async () => {
    const w = await waWorld(t);
    const payload = webhookPayload(w.account, { messages: [{ from: '5511991110003', text: 'Oi!' }] });
    const bad = await postWebhook(t, w.account, payload, { secret: 'segredo-errado-0000000000000000' });
    expect(bad.statusCode).toBe(401);
    const missing = await postWebhook(t, w.account, payload, { secret: null });
    expect(missing.statusCode).toBe(401);
    expect(t.jobs.pending('whatsapp.webhook')).toHaveLength(0);

    const ok = await postWebhook(t, w.account, payload);
    expect(ok.statusCode).toBe(200);
    expect(t.jobs.pending('whatsapp.webhook')).toHaveLength(1);
    await t.jobs.drain();
    const conv = await conversationOf(t, w);
    expect(conv?.channel).toBe('whatsapp');
    const [row] = await t.db.select().from(whatsappAccounts).where(eq(whatsappAccounts.id, w.account.id));
    expect(row!.lastWebhookAt).not.toBeNull();
  });

  it('the HMAC is computed over the raw bytes (re-serialized JSON with other spacing fails)', async () => {
    const w = await waWorld(t);
    const payload = webhookPayload(w.account, { messages: [{ from: '5511991110003', text: 'Oi!' }] });
    const raw = JSON.stringify(payload, null, 2);
    const res = await t.app.inject({
      method: 'POST',
      url: `${BASE}/public/webhook/${w.account.id}`,
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(JSON.stringify(payload)) },
      payload: raw,
    });
    expect(res.statusCode).toBe(401);
  });

  it('tenant isolation: a phone_number_id / WABA of clinic B posted to the URL of clinic A is dropped and never written in B', async () => {
    const a = await waWorld(t, { name: 'Clínica A' });
    const b = await waWorld(t, { name: 'Clínica B' });
    // Signed with A's secret, but the change says it is B's number.
    const payload = webhookPayload(b.account, { messages: [{ from: '5511991110003', text: 'Mensagem para B' }] });
    (payload.entry as { id: string }[])[0]!.id = a.account.wabaId;
    const res = await postWebhook(t, a.account, payload);
    expect(res.statusCode).toBe(200);
    expect(t.jobs.pending('whatsapp.webhook')).toHaveLength(0);
    // Wrong WABA in entry.id is dropped too.
    const wrongWaba = webhookPayload(a.account, { messages: [{ from: '5511991110003', text: 'x' }] });
    (wrongWaba.entry as { id: string }[])[0]!.id = b.account.wabaId;
    await postWebhook(t, a.account, wrongWaba);
    expect(t.jobs.pending('whatsapp.webhook')).toHaveLength(0);
    // B's secret on A's URL fails the signature.
    const forged = await postWebhook(t, a.account, webhookPayload(a.account, { messages: [{ from: '5511991110003' }] }), { secret: 'b'.repeat(32) });
    expect(forged.statusCode).toBe(401);
    // A's legit message lands in A only.
    await postWebhook(t, a.account, webhookPayload(a.account, { messages: [{ from: '5511991110003', text: 'Para A' }] }));
    await t.jobs.drain();
    expect(await conversationOf(t, a)).not.toBeNull();
    expect(await conversationOf(t, b)).toBeNull();
    const bRows = await t.db.select().from(whatsappMessages).where(eq(whatsappMessages.tenantId, b.tenant.id));
    expect(bRows).toHaveLength(0);
  });

  it('a Host that is the domain of another clinic is refused (404); platform/unknown hosts work', async () => {
    const a = await waWorld(t, { name: 'Clínica A' });
    const b = await waWorld(t, { name: 'Clínica B' });
    const payload = webhookPayload(a.account, { messages: [{ from: '5511991110003' }] });
    expect((await postWebhook(t, a.account, payload, { host: b.tenant.host })).statusCode).toBe(404);
    const get = await t.app.inject({ method: 'GET', url: `${BASE}/public/webhook/${a.account.id}?hub.mode=subscribe&hub.verify_token=${VERIFY_TOKEN}&hub.challenge=9`, headers: { host: b.tenant.host } });
    expect(get.statusCode).toBe(404);
    expect((await postWebhook(t, a.account, payload, { host: a.tenant.host })).statusCode).toBe(200);
    expect((await postWebhook(t, a.account, payload, { host: 'ops.plataforma.test' })).statusCode).toBe(200);
  });

  it('dedupe by wamid: Meta retries deliver one chat message', async () => {
    const w = await waWorld(t);
    const id = wamid();
    const payload = webhookPayload(w.account, { messages: [{ from: '5511991110003', id, text: 'Uma vez só' }] });
    await postWebhook(t, w.account, payload);
    await postWebhook(t, w.account, payload);
    await t.jobs.drain();
    await postWebhook(t, w.account, payload);
    await t.jobs.drain();
    const conv = await conversationOf(t, w);
    const msgs = await messagesOf(t, conv!.id);
    expect(msgs.filter((m) => m.senderType === 'patient')).toHaveLength(1);
    expect(msgs[0]!.externalId).toBe(id);
    expect(msgs[0]!.clientId).toBe(`wa:${id}`);
    const rows = await t.db.select().from(whatsappMessages).where(eq(whatsappMessages.wamid, id));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.processedAt).not.toBeNull();
    expect(rows[0]!.content).toBeNull();
  });

  it('suspended clinic, module off or disconnected account: 200 without processing', async () => {
    const w = await waWorld(t);
    const payload = () => webhookPayload(w.account, { messages: [{ from: '5511991110003' }] });
    await t.factory.disableModule(w.tenant.id, 'whatsapp');
    expect((await postWebhook(t, w.account, payload())).statusCode).toBe(200);
    expect(t.jobs.pending('whatsapp.webhook')).toHaveLength(0);
    await t.factory.enableModule(w.tenant.id, 'whatsapp');
    await t.db.update(tenants).set({ status: 'suspended' }).where(eq(tenants.id, w.tenant.id));
    t.core.tenants.invalidate();
    expect((await postWebhook(t, w.account, payload())).statusCode).toBe(200);
    expect(t.jobs.pending('whatsapp.webhook')).toHaveLength(0);
    await t.db.update(tenants).set({ status: 'active' }).where(eq(tenants.id, w.tenant.id));
    // A job queued before the module was turned off does nothing.
    await postWebhook(t, w.account, payload());
    await t.factory.disableModule(w.tenant.id, 'whatsapp');
    await t.jobs.drain();
    expect(await conversationOf(t, w)).toBeNull();
  });

  it('non-whatsapp objects and unknown fields are ignored; invalid JSON with a valid signature → 400', async () => {
    const w = await waWorld(t);
    const res = await postWebhook(t, w.account, { object: 'page', entry: [] });
    expect(res.statusCode).toBe(200);
    expect(t.jobs.pending('whatsapp.webhook')).toHaveLength(0);
    await postWebhook(t, w.account, webhookPayload(w.account, { field: 'some_future_field', value: { foo: 1 } }));
    await t.jobs.drain();
    const raw = '{not json';
    const bad = await t.app.inject({
      method: 'POST',
      url: `${BASE}/public/webhook/${w.account.id}`,
      headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(raw) },
      payload: raw,
    });
    expect(bad.statusCode).toBe(400);
    const unmatched = await t.db.select().from(whatsappUnmatched).where(eq(whatsappUnmatched.tenantId, w.tenant.id));
    expect(unmatched).toHaveLength(0);
    const msgs = await t.db.select().from(chatMessages).where(and(eq(chatMessages.tenantId, w.tenant.id)));
    expect(msgs).toHaveLength(0);
  });
});
