import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WHATSAPP_ERROR_CODES, WHATSAPP_TEMPLATE_KEYS } from '@jornada/shared';
import { decrypt, sha256 } from '../../core/crypto/index.js';
import { auditLogs, notifications } from '../../core/db/schema.js';
import { WHATSAPP_WEBHOOK_FIELDS } from './runtime.js';
import { whatsappAccounts, whatsappTemplates } from './schema.js';
import { ACCESS_TOKEN, APP_SECRET, BASE, VERIFY_TOKEN, type WaTestApp, buildWaApp, graphId, postWebhook, waWorld, webhookPayload } from './test-utils.js';

const NEW_TOKEN = 'EAAGnovoTokenDeSistemaPermanente1234567890abcd';
const NEW_SECRET = 'f0e1d2c3b4a5968778695a4b3c2d1e0f';

describe('whatsapp — admin (manual credentials, verify token, test, disconnect, templates)', () => {
  let t: WaTestApp;

  beforeAll(async () => {
    t = await buildWaApp();
  });
  afterAll(async () => {
    await t.close();
  });
  beforeEach(() => {
    t.fake.reset();
    t.realtime.emitted.length = 0;
  });

  it('GET /account never returns secrets (only the last 4 of the token, flags, webhook URL and fields)', async () => {
    const w = await waWorld(t, { domains: ['app.clinicafadel.com.br'] });
    const res = await t.app.inject({ method: 'GET', url: `${BASE}/account`, headers: await t.login(w.admin) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.account).toMatchObject({
      id: w.account.id,
      mode: 'manual',
      status: 'active',
      tokenLast4: ACCESS_TOKEN.slice(-4),
      hasAppSecret: true,
      hasVerifyToken: true,
      webhookUrl: `https://app.clinicafadel.com.br/api/m/whatsapp/public/webhook/${w.account.id}`,
      webhookFields: [...WHATSAPP_WEBHOOK_FIELDS],
    });
    expect(body.graphVersion).toMatch(/^v\d+\.\d+$/);
    expect(res.body).not.toContain(ACCESS_TOKEN);
    expect(res.body).not.toContain(APP_SECRET);
    expect(res.body).not.toContain(VERIFY_TOKEN);
    expect(res.body).not.toContain('accessTokenEnc');
    // Staff and patients cannot see or change the account.
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/account`, headers: await t.login(w.staff) })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'PUT', url: `${BASE}/account`, headers: await t.login(w.patient), payload: {} })).statusCode).toBe(403);
  });

  it('PUT /account connects: validates on Meta, subscribes the app, stores encrypted, returns the verify token once, audits without secrets', async () => {
    const w = await waWorld(t, { mode: 'none' });
    const headers = await t.login(w.admin);
    const wabaId = graphId('8');
    const phoneNumberId = graphId('1');
    t.fake.wabaPhoneNumbers = [phoneNumberId, graphId('1')];
    const res = await t.app.inject({ method: 'PUT', url: `${BASE}/account`, headers, payload: { wabaId, phoneNumberId, accessToken: NEW_TOKEN, appSecret: NEW_SECRET } });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.verifyToken).toMatch(/^[A-Za-z0-9_-]{20,}$/);
    expect(body.account).toMatchObject({ mode: 'manual', status: 'active', wabaId, phoneNumberId, tokenLast4: NEW_TOKEN.slice(-4), hasAppSecret: true, hasVerifyToken: true });
    expect(t.fake.calls.map((c) => c.method)).toEqual(['getPhoneNumber', 'listPhoneNumbers', 'subscribeApp']);

    const [row] = await t.db.select().from(whatsappAccounts).where(eq(whatsappAccounts.tenantId, w.tenant.id));
    expect(row!.accessTokenEnc).not.toContain(NEW_TOKEN);
    expect(decrypt(row!.accessTokenEnc!, t.env.APP_ENCRYPTION_KEY)).toBe(NEW_TOKEN);
    expect(decrypt(row!.appSecretEnc!, t.env.APP_ENCRYPTION_KEY)).toBe(NEW_SECRET);
    expect(row!.verifyTokenHash).toBe(sha256(body.verifyToken));
    expect(row!.webhookSubscribedAt).not.toBeNull();

    const [audit] = await t.db.select().from(auditLogs).where(and(eq(auditLogs.tenantId, w.tenant.id), eq(auditLogs.action, 'whatsapp.account.connect')));
    expect(audit!.metadata).toMatchObject({ mode: 'manual', wabaId, phoneNumberId, tokenChanged: true, appSecretChanged: true, verifyTokenIssued: true });
    const auditText = JSON.stringify(audit);
    expect(auditText).not.toContain(NEW_TOKEN);
    expect(auditText).not.toContain(NEW_SECRET);
    expect(auditText).not.toContain(body.verifyToken);

    // The catalog is created and synced in the background.
    await t.jobs.drain();
    const templates = await t.db.select().from(whatsappTemplates).where(eq(whatsappTemplates.tenantId, w.tenant.id));
    expect(templates.map((x) => x.key).sort()).toEqual([...WHATSAPP_TEMPLATE_KEYS].sort());

    // Same number again without secrets: keeps the stored ones and the verify token (null = unchanged).
    t.fake.reset();
    t.fake.wabaPhoneNumbers = [phoneNumberId];
    const again = await t.app.inject({ method: 'PUT', url: `${BASE}/account`, headers, payload: { wabaId, phoneNumberId } });
    expect(again.statusCode).toBe(200);
    expect(again.json().verifyToken).toBeNull();
    const [row2] = await t.db.select().from(whatsappAccounts).where(eq(whatsappAccounts.tenantId, w.tenant.id));
    expect(decrypt(row2!.accessTokenEnc!, t.env.APP_ENCRYPTION_KEY)).toBe(NEW_TOKEN);
    expect(row2!.verifyTokenHash).toBe(row!.verifyTokenHash);

    // Another number without secrets: both are required.
    const other = await t.app.inject({ method: 'PUT', url: `${BASE}/account`, headers, payload: { wabaId, phoneNumberId: graphId('1') } });
    expect(other.statusCode).toBe(400);
    expect(other.json().error.code).toBe(WHATSAPP_ERROR_CODES.secretsRequired);
  });

  it('PUT /account validation: malformed ids, invalid token (190), id not found, number outside the WABA, subscribe failure, Meta unreachable, number of another clinic', async () => {
    const w = await waWorld(t, { mode: 'none' });
    const headers = await t.login(w.admin);
    const wabaId = graphId('8');
    const phoneNumberId = graphId('1');
    const put = (payload: Record<string, unknown>) => t.app.inject({ method: 'PUT', url: `${BASE}/account`, headers, payload });
    const full = { wabaId, phoneNumberId, accessToken: NEW_TOKEN, appSecret: NEW_SECRET };

    const malformed = await put({ ...full, wabaId: 'abc', appSecret: 'curto' });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json().error.code).toBe('VALIDATION_ERROR');

    t.fake.failNext('getPhoneNumber', { status: 401, code: 190, message: 'Invalid OAuth access token - Cannot parse access token' });
    const badToken = await put(full);
    expect(badToken.statusCode).toBe(400);
    expect(badToken.json().error.code).toBe(WHATSAPP_ERROR_CODES.invalidToken);
    expect(badToken.json().error.details).toMatchObject({ metaCode: '190' });

    t.fake.failNext('getPhoneNumber', { status: 400, code: 100, subcode: 33, message: 'Unsupported get request. Object with ID does not exist' });
    expect((await put(full)).json().error.code).toBe(WHATSAPP_ERROR_CODES.invalidPhoneNumberId);

    t.fake.wabaPhoneNumbers = [graphId('1')];
    expect((await put(full)).json().error.code).toBe(WHATSAPP_ERROR_CODES.phoneNotInWaba);

    t.fake.wabaPhoneNumbers = [phoneNumberId];
    t.fake.failNext('subscribeApp', { status: 400, code: 200, message: 'Permissions error' });
    // Permission errors (code 200) count as token problems: the token lacks whatsapp_business_management.
    expect((await put(full)).json().error.code).toBe(WHATSAPP_ERROR_CODES.invalidToken);
    t.fake.failNext('subscribeApp', { status: 400, code: 100, message: 'Invalid parameter' });
    expect((await put(full)).json().error.code).toBe(WHATSAPP_ERROR_CODES.subscribeFailed);

    t.fake.failNext('getPhoneNumber', { status: 0, message: 'fetch failed' });
    const down = await put(full);
    expect(down.statusCode).toBe(502);
    expect(down.json().error.code).toBe(WHATSAPP_ERROR_CODES.unreachable);

    // Nothing was stored by the failed attempts.
    expect(await t.db.select().from(whatsappAccounts).where(eq(whatsappAccounts.tenantId, w.tenant.id))).toHaveLength(0);

    // A number already connected to another clinic.
    const other = await waWorld(t, { name: 'Clínica Aurora' });
    const taken = await put({ ...full, phoneNumberId: other.account.phoneNumberId });
    expect(taken.statusCode).toBe(409);
    expect(taken.json().error.code).toBe(WHATSAPP_ERROR_CODES.phoneInUse);
  });

  it('verify token: regenerated (old one stops working), shown once, audited; handshake uses the new one', async () => {
    const w = await waWorld(t);
    const headers = await t.login(w.admin);
    const res = await t.app.inject({ method: 'POST', url: `${BASE}/account/verify-token`, headers });
    expect(res.statusCode).toBe(200);
    const { verifyToken, webhookUrl } = res.json();
    expect(webhookUrl).toContain(`/api/m/whatsapp/public/webhook/${w.account.id}`);
    const challenge = (token: string) =>
      t.app.inject({ method: 'GET', url: `/api/m/whatsapp/public/webhook/${w.account.id}?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(token)}&hub.challenge=1158201444` });
    expect((await challenge(VERIFY_TOKEN)).statusCode).toBe(403);
    const ok = await challenge(verifyToken);
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toBe('1158201444');
    const audits = await t.db.select().from(auditLogs).where(and(eq(auditLogs.tenantId, w.tenant.id), eq(auditLogs.action, 'whatsapp.account.verify_token')));
    expect(audits).toHaveLength(1);
    expect(JSON.stringify(audits[0])).not.toContain(verifyToken);
    // The account shows the handshake.
    const account = (await t.app.inject({ method: 'GET', url: `${BASE}/account`, headers })).json().account;
    expect(account.webhookVerifiedAt).not.toBeNull();
  });

  it('POST /account/test refreshes the number info, clears an error and reports token problems', async () => {
    const w = await waWorld(t);
    const headers = await t.login(w.admin);
    await t.db.update(whatsappAccounts).set({ status: 'error', lastError: { code: '190', subcode: null, title: null, message: 'x', at: new Date().toISOString() } }).where(eq(whatsappAccounts.id, w.account.id));
    const ok = await t.app.inject({ method: 'POST', url: `${BASE}/account/test`, headers });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toMatchObject({ ok: true, error: null, account: { status: 'active', lastError: null, qualityRating: 'GREEN' } });

    t.fake.failNext('getPhoneNumber', { status: 401, code: 190, subcode: 463, message: 'Error validating access token: Session has expired' });
    const bad = await t.app.inject({ method: 'POST', url: `${BASE}/account/test`, headers });
    expect(bad.json()).toMatchObject({ ok: false, account: { status: 'error' }, error: { code: '190' } });
    const bells = await t.db.select().from(notifications).where(and(eq(notifications.tenantId, w.tenant.id), eq(notifications.type, 'whatsapp.account.error')));
    expect(bells).toHaveLength(1);
  });

  it('DELETE /account requires the confirmation word, unsubscribes, erases the secrets and audits', async () => {
    const w = await waWorld(t);
    const headers = await t.login(w.admin);
    const noConfirm = await t.app.inject({ method: 'DELETE', url: `${BASE}/account`, headers });
    expect(noConfirm.statusCode).toBe(400);
    expect(noConfirm.json().error.code).toBe(WHATSAPP_ERROR_CODES.confirmRequired);
    const res = await t.app.inject({ method: 'DELETE', url: `${BASE}/account?confirm=DESCONECTAR`, headers });
    expect(res.statusCode).toBe(200);
    expect(res.json().account).toMatchObject({ status: 'disconnected', tokenLast4: null, hasAppSecret: false, hasVerifyToken: false });
    expect(t.fake.calls.map((c) => c.method)).toEqual(['unsubscribeApp']);
    const [row] = await t.db.select().from(whatsappAccounts).where(eq(whatsappAccounts.id, w.account.id));
    expect(row).toMatchObject({ accessTokenEnc: null, appSecretEnc: null, verifyTokenHash: null, status: 'disconnected' });
    expect(await t.db.select().from(auditLogs).where(and(eq(auditLogs.tenantId, w.tenant.id), eq(auditLogs.action, 'whatsapp.account.disconnect')))).toHaveLength(1);
    // Webhooks for a disconnected account: signature can no longer be checked → 401 (nothing processed).
    const hook = await postWebhook(t, w.account, webhookPayload(w.account, { messages: [{ from: '5511991110003', text: 'Oi' }] }));
    expect([200, 401]).toContain(hook.statusCode);
    expect(t.jobs.pending('whatsapp.webhook')).toHaveLength(0);
    // Verify token / test need a connected account.
    expect((await t.app.inject({ method: 'POST', url: `${BASE}/account/verify-token`, headers })).statusCode).toBe(409);
    expect((await t.app.inject({ method: 'POST', url: `${BASE}/account/test`, headers })).statusCode).toBe(409);
  });

  it('templates: list shows the catalog (NOT_CREATED before creation), create submits the missing ones, sync reads Meta statuses (custom ones too)', async () => {
    const w = await waWorld(t, { templates: false });
    const headers = await t.login(w.admin);
    const before = await t.app.inject({ method: 'GET', url: `${BASE}/templates`, headers });
    expect(before.statusCode).toBe(200);
    expect(before.json().items.map((i: { status: string }) => i.status)).toEqual(WHATSAPP_TEMPLATE_KEYS.map(() => 'NOT_CREATED'));
    const lembrete = before.json().items.find((i: { key: string }) => i.key === 'jr_lembrete_compromisso');
    expect(lembrete).toMatchObject({ language: 'pt_BR', category: 'UTILITY', staffSendable: true });
    expect(before.json().items.find((i: { key: string }) => i.key === 'jr_convite').staffSendable).toBe(false);
    expect(lembrete.body).toContain('{{1}}');

    t.fake.templateStatusOnCreate = 'PENDING';
    const created = await t.app.inject({ method: 'POST', url: `${BASE}/templates/create`, headers });
    expect(created.statusCode).toBe(200);
    expect(created.json().created.sort()).toEqual([...WHATSAPP_TEMPLATE_KEYS].sort());
    expect(created.json().items.every((i: { status: string }) => i.status === 'PENDING')).toBe(true);
    const createCalls = t.fake.calls.filter((c) => c.method === 'createTemplate');
    expect(createCalls).toHaveLength(WHATSAPP_TEMPLATE_KEYS.length);
    const def = createCalls[0]!.args[1] as { name: string; language: string; category: string; components: { type: string; buttons?: { type: string; url?: string }[] }[] };
    expect(def).toMatchObject({ language: 'pt_BR', category: 'UTILITY' });
    expect(await t.db.select().from(auditLogs).where(and(eq(auditLogs.tenantId, w.tenant.id), eq(auditLogs.action, 'whatsapp.templates.create')))).toHaveLength(1);

    // Meta approves one and the WABA has a template made elsewhere.
    t.fake.templates.set('jr_nova_mensagem', { ...t.fake.templates.get('jr_nova_mensagem')!, status: 'APPROVED' });
    t.fake.templates.set('promo_natal', { id: '99', name: 'promo_natal', language: 'pt_BR', status: 'APPROVED', category: 'MARKETING', components: [], rejectedReason: null });
    const synced = await t.app.inject({ method: 'POST', url: `${BASE}/templates/sync`, headers });
    expect(synced.statusCode).toBe(200);
    const items = synced.json().items as { key: string; name: string; status: string; staffSendable: boolean }[];
    expect(items.find((i) => i.key === 'jr_nova_mensagem')).toMatchObject({ status: 'APPROVED', staffSendable: true });
    expect(items.find((i) => i.name === 'promo_natal')).toMatchObject({ key: 'custom', status: 'APPROVED', staffSendable: false });

    // Creating again skips what already exists.
    t.fake.reset();
    const again = await t.app.inject({ method: 'POST', url: `${BASE}/templates/create`, headers });
    expect(again.json().created).toEqual([]);
    // Staff cannot manage templates.
    expect((await t.app.inject({ method: 'POST', url: `${BASE}/templates/sync`, headers: await t.login(w.staff) })).statusCode).toBe(403);
  });

  it('template / quality / account webhooks: REJECTED notifies the admins; RED quality notifies; account restriction flags the account', async () => {
    const w = await waWorld(t);
    const [tpl] = await t.db
      .select()
      .from(whatsappTemplates)
      .where(and(eq(whatsappTemplates.tenantId, w.tenant.id), eq(whatsappTemplates.key, 'jr_nova_mensagem')));
    await t.db.update(whatsappTemplates).set({ metaTemplateId: '4455' }).where(eq(whatsappTemplates.id, tpl!.id));
    const send = async (field: string, value: Record<string, unknown>) => {
      const res = await postWebhook(t, w.account, webhookPayload(w.account, { field, value }));
      expect(res.statusCode).toBe(200);
      await t.jobs.drain();
    };
    await send('message_template_status_update', { event: 'REJECTED', message_template_id: 4455, message_template_name: 'jr_nova_mensagem', message_template_language: 'pt_BR', reason: 'INVALID_FORMAT' });
    const [rejected] = await t.db.select().from(whatsappTemplates).where(eq(whatsappTemplates.id, tpl!.id));
    expect(rejected).toMatchObject({ status: 'REJECTED', rejectedReason: 'INVALID_FORMAT' });
    const bell = async (type: string) => t.db.select().from(notifications).where(and(eq(notifications.tenantId, w.tenant.id), eq(notifications.type, type)));
    expect((await bell('whatsapp.template.rejected')).map((b) => b.userId)).toEqual([w.admin.id]);

    await send('template_category_update', { message_template_id: 4455, message_template_name: 'jr_nova_mensagem', message_template_language: 'pt_BR', previous_category: 'UTILITY', new_category: 'MARKETING' });
    expect((await t.db.select().from(whatsappTemplates).where(eq(whatsappTemplates.id, tpl!.id)))[0]!.category).toBe('MARKETING');

    await send('phone_number_quality_update', { display_phone_number: '551140000000', event: 'DOWNGRADE', current_limit: 'TIER_250', quality_rating: 'RED' });
    expect((await t.db.select().from(whatsappAccounts).where(eq(whatsappAccounts.id, w.account.id)))[0]!.qualityRating).toBe('RED');
    expect(await bell('whatsapp.account.quality')).toHaveLength(1);

    await send('account_update', { event: 'ACCOUNT_RESTRICTION', restriction_info: [{ restriction_type: 'RESTRICTED_ADD_PHONE_NUMBER_ACTION', expiration: 1765000000 }] });
    expect((await t.db.select().from(whatsappAccounts).where(eq(whatsappAccounts.id, w.account.id)))[0]!.status).toBe('restricted');
    expect(await bell('whatsapp.account.restricted')).toHaveLength(1);
  });
});
