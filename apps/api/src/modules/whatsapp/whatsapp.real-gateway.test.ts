/**
 * RealWhatsAppGateway against a local HTTP server that mimics the Graph API (WHATSAPP_GRAPH_BASE_URL).
 * Meta itself is not reachable from the test environment: these tests pin the request shapes we
 * rely on (paths, Bearer header, JSON/multipart bodies, pagination, error bodies).
 */
import { type IncomingMessage, type Server, type ServerResponse, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WHATSAPP_ERROR_CODES, WHATSAPP_TEMPLATE_KEYS } from '@jornada/shared';
import { files } from '../../core/db/schema.js';
import { chatMessageFiles } from '../chat/schema.js';
import { WhatsAppApiError } from './gateway.js';
import { RealWhatsAppGateway } from './real-gateway.js';
import { whatsappAccounts, whatsappTemplates } from './schema.js';
import { BASE, type WaTestApp, buildWaApp, chatMessage, conversationOf, graphId, messagesOf, sign, staffReply, waWorld, webhookPayload, wamid } from './test-utils.js';

const VERSION = 'v25.0';
const TOKEN = 'EAAGmockSystemUserToken0000000000000000000wxyz';
const SECRET = '0123456789abcdef0123456789abcdef';
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

interface MockRequest {
  method: string;
  path: string;
  query: URLSearchParams;
  auth: string | null;
  contentType: string | null;
  body: Buffer;
}

/** Minimal Graph API: phone numbers, subscribed_apps, messages, media, templates (2 pages). */
class GraphMock {
  server!: Server;
  base = '';
  requests: MockRequest[] = [];
  wabaPhones = new Map<string, string[]>();
  templates: Record<string, unknown>[] = [];
  noLimitTier = false;
  failNext: { status: number; body: unknown } | null = null;
  delayMs = 0;
  media = new Map<string, { data: Buffer; mime: string }>();
  seq = 0;

  async start(): Promise<void> {
    this.server = createServer((req, res) => {
      void this.handle(req, res);
    });
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.base = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  reset(): void {
    this.requests = [];
    this.templates = [];
    this.noLimitTier = false;
    this.failNext = null;
    this.delayMs = 0;
  }

  of(method: string, suffix: string): MockRequest[] {
    return this.requests.filter((r) => r.method === method && r.path.endsWith(suffix));
  }

  private send(res: ServerResponse, status: number, body: unknown): void {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(body));
  }

  private oauthError(res: ServerResponse): void {
    this.send(res, 401, { error: { message: 'Invalid OAuth access token - Cannot parse access token', type: 'OAuthException', code: 190, fbtrace_id: 'AbCdEf' } });
  }

  private async handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const url = new URL(req.url ?? '/', this.base);
    const r: MockRequest = {
      method: req.method ?? 'GET',
      path: url.pathname,
      query: url.searchParams,
      auth: req.headers.authorization ?? null,
      contentType: req.headers['content-type'] ?? null,
      body: Buffer.concat(chunks),
    };
    this.requests.push(r);
    if (this.delayMs) await new Promise((resolve) => setTimeout(resolve, this.delayMs));
    if (r.auth !== `Bearer ${TOKEN}`) return this.oauthError(res);
    if (this.failNext) {
      const f = this.failNext;
      this.failNext = null;
      return this.send(res, f.status, f.body);
    }
    // Media download URL (not versioned, like lookaside.fbsbx.com).
    const download = /^\/media-bytes\/(.+)$/.exec(r.path);
    if (download) {
      const item = this.media.get(download[1]!);
      if (!item) return this.send(res, 404, { error: { message: 'Not found', code: 100 } });
      res.writeHead(200, { 'content-type': item.mime, 'content-length': String(item.data.length) });
      return void res.end(item.data);
    }
    const prefix = `/${VERSION}/`;
    if (!r.path.startsWith(prefix)) return this.send(res, 404, { error: { message: 'Unknown path', code: 803 } });
    const parts = r.path.slice(prefix.length).split('/');
    const [id, edge] = parts;
    if (!edge && r.method === 'GET' && this.media.has(id!)) {
      const item = this.media.get(id!)!;
      return this.send(res, 200, { messaging_product: 'whatsapp', url: `${this.base}/media-bytes/${id}`, mime_type: item.mime, sha256: 'abc', file_size: item.data.length, id });
    }
    if (!edge && r.method === 'GET') {
      const known = [...this.wabaPhones.values()].some((list) => list.includes(id!));
      if (!known) return this.send(res, 400, { error: { message: `Unsupported get request. Object with ID '${id}' does not exist`, type: 'GraphMethodException', code: 100, error_subcode: 33 } });
      const fields = r.query.get('fields') ?? '';
      if (this.noLimitTier && fields.includes('messaging_limit_tier')) {
        return this.send(res, 400, { error: { message: '(#100) Tried accessing nonexisting field (messaging_limit_tier) on node type (WhatsAppBusinessPhoneNumber)', type: 'OAuthException', code: 100 } });
      }
      return this.send(res, 200, {
        id,
        display_phone_number: '+55 11 4000-1234',
        verified_name: 'Clínica Mock',
        quality_rating: 'GREEN',
        name_status: 'APPROVED',
        ...(fields.includes('messaging_limit_tier') ? { messaging_limit_tier: 'TIER_1K' } : {}),
      });
    }
    if (edge === 'phone_numbers' && r.method === 'GET') {
      return this.send(res, 200, { data: (this.wabaPhones.get(id!) ?? []).map((p) => ({ id: p, display_phone_number: '+55 11 4000-1234' })), paging: { cursors: { before: 'a', after: 'b' } } });
    }
    if (edge === 'subscribed_apps') return this.send(res, 200, { success: true });
    if (edge === 'messages' && r.method === 'POST') {
      const body = JSON.parse(r.body.toString('utf8')) as { to?: string; status?: string };
      if (body.status === 'read') return this.send(res, 200, { success: true });
      this.seq += 1;
      return this.send(res, 200, { messaging_product: 'whatsapp', contacts: [{ input: body.to, wa_id: body.to }], messages: [{ id: `wamid.MOCK${this.seq}` }] });
    }
    if (edge === 'media' && r.method === 'POST') {
      this.seq += 1;
      return this.send(res, 200, { id: `mock-media-${this.seq}` });
    }
    if (edge === 'message_templates' && r.method === 'POST') {
      const def = JSON.parse(r.body.toString('utf8')) as { name: string; language: string; category: string; components: unknown[] };
      this.seq += 1;
      this.templates.push({ id: String(1000 + this.seq), name: def.name, language: def.language, status: 'PENDING', category: def.category, components: def.components });
      return this.send(res, 200, { id: String(1000 + this.seq), status: 'PENDING', category: def.category });
    }
    if (edge === 'message_templates' && r.method === 'GET') {
      const after = r.query.get('after');
      const half = Math.ceil(this.templates.length / 2);
      if (!after) {
        return this.send(res, 200, { data: this.templates.slice(0, half), paging: { cursors: { before: 'x', after: 'PAGE2' }, next: `${this.base}${r.path}?after=PAGE2` } });
      }
      return this.send(res, 200, { data: this.templates.slice(half), paging: { cursors: { before: 'PAGE2', after: 'END' } } });
    }
    return this.send(res, 404, { error: { message: 'Unknown path', code: 803 } });
  }
}

describe('whatsapp — RealWhatsAppGateway against a local Graph API mock', () => {
  const mock = new GraphMock();
  let gw: RealWhatsAppGateway;
  const creds = { accessToken: TOKEN };

  beforeAll(async () => {
    await mock.start();
    gw = new RealWhatsAppGateway({ baseUrl: mock.base, version: VERSION, timeoutMs: 2000, mediaTimeoutMs: 2000 });
  });
  afterAll(async () => {
    await mock.stop();
  });
  beforeEach(() => {
    mock.reset();
  });

  it('getPhoneNumber sends the Bearer token (never in the URL) and retries without messaging_limit_tier when the field is unknown', async () => {
    mock.wabaPhones.set('800001', ['100001']);
    expect(await gw.getPhoneNumber(creds, '100001')).toEqual({
      id: '100001',
      displayPhoneNumber: '+55 11 4000-1234',
      verifiedName: 'Clínica Mock',
      qualityRating: 'GREEN',
      nameStatus: 'APPROVED',
      messagingLimitTier: 'TIER_1K',
    });
    expect(mock.requests[0]!.auth).toBe(`Bearer ${TOKEN}`);
    expect(mock.requests[0]!.path).toBe(`/${VERSION}/100001`);
    expect(mock.requests[0]!.query.has('access_token')).toBe(false);
    mock.reset();
    mock.noLimitTier = true;
    expect((await gw.getPhoneNumber(creds, '100001')).messagingLimitTier).toBeNull();
    expect(mock.requests).toHaveLength(2);
    expect(mock.requests[1]!.query.get('fields')).not.toContain('messaging_limit_tier');
  });

  it('maps Graph error bodies (code, subcode, type, fbtrace) and classifies token / retryable errors', async () => {
    const bad = new RealWhatsAppGateway({ baseUrl: mock.base, version: VERSION, timeoutMs: 2000 });
    const err = await bad.getPhoneNumber({ accessToken: 'EAAGwrong' }, '1').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(WhatsAppApiError);
    expect(err).toMatchObject({ status: 401, code: '190', fbtraceId: 'AbCdEf', isTokenError: true, isRetryable: false });

    const missing = await gw.getPhoneNumber(creds, '999').catch((e: unknown) => e);
    expect(missing).toMatchObject({ status: 400, code: '100', subcode: '33', isTokenError: false });

    mock.failNext = { status: 400, body: { error: { message: '(#131030) Recipient phone number not in allowed list', type: 'OAuthException', code: 131030, error_data: { messaging_product: 'whatsapp', details: 'Recipient phone number not in allowed list: Add recipient phone number to recipient list and try again.' }, fbtrace_id: 'Zz' } } };
    const notAllowed = await gw.sendMessage(creds, '100001', '5511991110003', { type: 'text', text: { body: 'oi' } }).catch((e: unknown) => e);
    expect(notAllowed).toMatchObject({ code: '131030', details: expect.stringContaining('allowed list') });

    mock.failNext = { status: 500, body: { error: { message: 'An unknown error occurred', code: 1, is_transient: true } } };
    expect(await gw.subscribeApp(creds, '800001').catch((e: unknown) => e)).toMatchObject({ status: 500, isRetryable: true });

    mock.failNext = { status: 200, body: { error: { message: '(#4) Application request limit reached', code: 4 } } };
    expect(await gw.listPhoneNumbers(creds, '800001').catch((e: unknown) => e)).toMatchObject({ code: '4', isRetryable: true });

    // Timeout → status 0 (retryable).
    mock.delayMs = 500;
    const slow = new RealWhatsAppGateway({ baseUrl: mock.base, version: VERSION, timeoutMs: 100 });
    expect(await slow.listPhoneNumbers(creds, '800001').catch((e: unknown) => e)).toMatchObject({ status: 0, title: 'timeout', isRetryable: true });
  });

  it('sendMessage / markRead / uploadMedia request shapes', async () => {
    const sent = await gw.sendMessage(creds, '100001', '5511991110003', { type: 'text', text: { body: 'Olá', preview_url: true } });
    expect(sent).toEqual({ wamid: expect.stringMatching(/^wamid\.MOCK/), waId: '5511991110003' });
    const [req] = mock.of('POST', '/messages');
    expect(req!.contentType).toBe('application/json');
    expect(JSON.parse(req!.body.toString())).toEqual({ messaging_product: 'whatsapp', recipient_type: 'individual', to: '5511991110003', type: 'text', text: { body: 'Olá', preview_url: true } });

    await gw.markRead(creds, '100001', 'wamid.IN1');
    expect(JSON.parse(mock.of('POST', '/messages')[1]!.body.toString())).toEqual({ messaging_product: 'whatsapp', status: 'read', message_id: 'wamid.IN1' });

    const id = await gw.uploadMedia(creds, '100001', { data: PNG_1X1, mime: 'image/png', filename: 'foto.png' });
    expect(id).toMatch(/^mock-media-/);
    const upload = mock.of('POST', '/media')[0]!;
    expect(upload.contentType).toMatch(/^multipart\/form-data; boundary=/);
    const raw = upload.body.toString('latin1');
    expect(raw).toContain('name="messaging_product"');
    expect(raw).toContain('whatsapp');
    expect(raw).toContain('name="type"');
    expect(raw).toContain('filename="foto.png"');
  });

  it('getMedia + downloadMedia (Bearer, size cap); refuses plain-http URLs outside the Graph base', async () => {
    mock.media.set('m-1', { data: PNG_1X1, mime: 'image/png' });
    const info = await gw.getMedia(creds, 'm-1');
    expect(info).toMatchObject({ mimeType: 'image/png', fileSize: PNG_1X1.length });
    const data = await gw.downloadMedia(creds, info.url, 1024);
    expect(data.equals(PNG_1X1)).toBe(true);
    expect(mock.requests.at(-1)!.auth).toBe(`Bearer ${TOKEN}`);
    expect(await gw.downloadMedia(creds, info.url, 10).catch((e: unknown) => e)).toMatchObject({ status: 413 });
    expect(await gw.downloadMedia(creds, 'http://169.254.169.254/latest/meta-data', 1024).catch((e: unknown) => e)).toMatchObject({ title: 'invalid_media_url' });
    expect(await gw.downloadMedia(creds, 'not a url', 1024).catch((e: unknown) => e)).toMatchObject({ title: 'invalid_media_url' });
  });

  it('createTemplate + listTemplates follows paging.cursors.after', async () => {
    for (const name of ['a_um', 'b_dois', 'c_tres']) {
      await gw.createTemplate(creds, '800001', { name, language: 'pt_BR', category: 'UTILITY', components: [{ type: 'BODY', text: 'Olá {{1}}', example: { body_text: [['Carla']] } }] });
    }
    const list = await gw.listTemplates(creds, '800001');
    expect(list.map((x) => x.name)).toEqual(['a_um', 'b_dois', 'c_tres']);
    expect(list[0]).toMatchObject({ language: 'pt_BR', status: 'PENDING', category: 'UTILITY', rejectedReason: null });
    const gets = mock.of('GET', '/message_templates');
    expect(gets).toHaveLength(2);
    expect(gets[1]!.query.get('after')).toBe('PAGE2');
  });
});

describe('whatsapp — end to end with WHATSAPP_GRAPH_BASE_URL pointing at the mock', () => {
  const mock = new GraphMock();
  let t: WaTestApp;

  beforeAll(async () => {
    await mock.start();
    t = await buildWaApp({ envGateway: true, env: { WHATSAPP_GRAPH_BASE_URL: mock.base, WHATSAPP_GRAPH_VERSION: VERSION } });
  });
  afterAll(async () => {
    await t.close();
    await mock.stop();
  });
  beforeEach(() => {
    mock.reset();
  });

  it('connect → templates created on the WABA → inbound media downloaded → staff reply sent through the Graph API', async () => {
    const w = await waWorld(t, { mode: 'none' });
    const wabaId = graphId('8');
    const phoneNumberId = graphId('1');
    mock.wabaPhones.set(wabaId, [phoneNumberId]);
    const headers = await t.login(w.admin);

    const wrong = await t.app.inject({ method: 'PUT', url: `${BASE}/account`, headers, payload: { wabaId, phoneNumberId, accessToken: 'EAAGerradoMasComTamanhoSuficiente000', appSecret: SECRET } });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error.code).toBe(WHATSAPP_ERROR_CODES.invalidToken);

    const res = await t.app.inject({ method: 'PUT', url: `${BASE}/account`, headers, payload: { wabaId, phoneNumberId, accessToken: TOKEN, appSecret: SECRET } });
    expect(res.statusCode).toBe(200);
    expect(res.json().account).toMatchObject({ displayPhoneNumber: '+55 11 4000-1234', verifiedName: 'Clínica Mock', messagingLimitTier: 'TIER_1K', tokenLast4: 'wxyz' });
    expect(mock.of('POST', `/${wabaId}/subscribed_apps`)).toHaveLength(1);
    await t.jobs.drain();
    expect(mock.of('POST', '/message_templates')).toHaveLength(WHATSAPP_TEMPLATE_KEYS.length);
    const created = JSON.parse(mock.of('POST', '/message_templates')[0]!.body.toString()) as { name: string; category: string; components: { type: string }[] };
    expect(created).toMatchObject({ language: 'pt_BR', category: 'UTILITY' });
    const rows = await t.db.select().from(whatsappTemplates).where(eq(whatsappTemplates.tenantId, w.tenant.id));
    expect(rows.every((r) => r.status === 'PENDING' && r.metaTemplateId)).toBe(true);

    // Meta approves everything; the patient sends a photo (signed with the app secret).
    for (const tpl of mock.templates) tpl.status = 'APPROVED';
    mock.media.set('wa-photo-1', { data: PNG_1X1, mime: 'image/png' });
    const [account] = await t.db.select().from(whatsappAccounts).where(eq(whatsappAccounts.tenantId, w.tenant.id));
    const payload = webhookPayload(account!, { messages: [{ from: '5511991110003', id: wamid(), type: 'image', extra: { image: { id: 'wa-photo-1', mime_type: 'image/png', caption: 'Foto do curativo' } } }] });
    const raw = JSON.stringify(payload);
    const hook = await t.app.inject({ method: 'POST', url: `/api/m/whatsapp/public/webhook/${account!.id}`, headers: { 'content-type': 'application/json', 'x-hub-signature-256': sign(raw, SECRET) }, payload: raw });
    expect(hook.statusCode).toBe(200);
    await t.jobs.drain();
    const conv = await conversationOf(t, w);
    const [msg] = await messagesOf(t, conv!.id);
    expect(msg!.body).toBe('Foto do curativo');
    const links = await t.db.select().from(chatMessageFiles).where(eq(chatMessageFiles.messageId, msg!.id));
    const [file] = await t.db.select().from(files).where(and(eq(files.id, links[0]!.fileId), eq(files.tenantId, w.tenant.id)));
    expect(file).toMatchObject({ mime: 'image/png', size: PNG_1X1.length });
    expect(mock.of('GET', '/media-bytes/wa-photo-1')).toHaveLength(1);

    // Staff reply inside the window → POST /{phone_number_id}/messages with the stored token.
    const reply = await staffReply(t, w.staff, conv!.id, 'Recebemos, obrigada!');
    await t.jobs.drain();
    const sends = mock.of('POST', `/${phoneNumberId}/messages`).filter((r) => !r.body.toString().includes('"status":"read"'));
    expect(sends).toHaveLength(1);
    expect(sends[0]!.auth).toBe(`Bearer ${TOKEN}`);
    expect(JSON.parse(sends[0]!.body.toString())).toMatchObject({ to: '5511991110003', type: 'text', text: { body: 'Recebemos, obrigada!' } });
    expect(await chatMessage(t, reply.json().id)).toMatchObject({ deliveryStatus: 'sent', externalId: expect.stringMatching(/^wamid\.MOCK/) });

    // Daily sync reads the paginated list.
    await t.app.inject({ method: 'POST', url: `${BASE}/templates/sync`, headers });
    const synced = await t.db.select().from(whatsappTemplates).where(eq(whatsappTemplates.tenantId, w.tenant.id));
    expect(synced.every((r) => r.status === 'APPROVED')).toBe(true);
  });

  it('connecting over a demo account (stale template rows of another WABA) creates the catalog on the new WABA, skipping what is already there', async () => {
    const w = await waWorld(t, { mode: 'demo' });
    const before = await t.db.select().from(whatsappTemplates).where(eq(whatsappTemplates.tenantId, w.tenant.id));
    expect(before).toHaveLength(WHATSAPP_TEMPLATE_KEYS.length);
    const wabaId = graphId('8');
    const phoneNumberId = graphId('1');
    mock.wabaPhones.set(wabaId, [phoneNumberId]);
    // The new WABA already has one catalog template (e.g. created by hand in the WhatsApp Manager).
    mock.templates.push({ id: '777', name: 'jr_convite', language: 'pt_BR', status: 'APPROVED', category: 'UTILITY', components: [] });
    const headers = await t.login(w.admin);
    const res = await t.app.inject({ method: 'PUT', url: `${BASE}/account`, headers, payload: { wabaId, phoneNumberId, accessToken: TOKEN, appSecret: SECRET } });
    expect(res.statusCode).toBe(200);
    await t.jobs.drain();
    const posted = mock.of('POST', `/${wabaId}/message_templates`).map((r) => (JSON.parse(r.body.toString()) as { name: string }).name);
    expect(posted.sort()).toEqual(WHATSAPP_TEMPLATE_KEYS.filter((k) => k !== 'jr_convite').sort());
    const rows = await t.db.select().from(whatsappTemplates).where(eq(whatsappTemplates.tenantId, w.tenant.id));
    expect(rows).toHaveLength(WHATSAPP_TEMPLATE_KEYS.length);
    expect(rows.find((r) => r.name === 'jr_convite')).toMatchObject({ status: 'APPROVED', metaTemplateId: '777' });
    expect(rows.filter((r) => r.name !== 'jr_convite').every((r) => r.status === 'PENDING' && r.metaTemplateId)).toBe(true);

    // "Criar modelos" again: nothing is duplicated on the WABA.
    mock.requests = [];
    const again = await t.app.inject({ method: 'POST', url: `${BASE}/templates/create`, headers: { ...headers, 'x-requested-with': 'jornada' } });
    expect(again.statusCode).toBe(200);
    expect(again.json().created).toEqual([]);
    expect(mock.of('POST', '/message_templates')).toHaveLength(0);
  });

  it('"Criar modelos" after the WABA lost its templates (stale local rows) re-creates them', async () => {
    const w = await waWorld(t, { mode: 'none' });
    const wabaId = graphId('8');
    const phoneNumberId = graphId('1');
    mock.wabaPhones.set(wabaId, [phoneNumberId]);
    const headers = await t.login(w.admin);
    const res = await t.app.inject({ method: 'PUT', url: `${BASE}/account`, headers, payload: { wabaId, phoneNumberId, accessToken: TOKEN, appSecret: SECRET } });
    expect(res.statusCode).toBe(200);
    await t.jobs.drain();
    expect(mock.of('POST', '/message_templates')).toHaveLength(WHATSAPP_TEMPLATE_KEYS.length);
    // Deleted in the WhatsApp Manager (no webhook reached us).
    mock.templates = [];
    mock.requests = [];
    const create = await t.app.inject({ method: 'POST', url: `${BASE}/templates/create`, headers: { ...headers, 'x-requested-with': 'jornada' } });
    expect(create.statusCode).toBe(200);
    expect(create.json().created.sort()).toEqual([...WHATSAPP_TEMPLATE_KEYS].sort());
    expect(mock.of('POST', '/message_templates')).toHaveLength(WHATSAPP_TEMPLATE_KEYS.length);
  });
});
