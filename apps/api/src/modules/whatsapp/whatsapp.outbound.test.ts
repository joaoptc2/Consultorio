import { and, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WHATSAPP_SOCKET_EVENTS } from '@jornada/shared';
import { notifications } from '../../core/db/schema.js';
import { planParts, prepareMedia } from './outbound.js';
import { WHATSAPP_JOBS } from './runtime.js';
import { whatsappAccounts, whatsappContacts, whatsappMessages } from './schema.js';
import {
  BASE,
  type WaTestApp,
  type WaWorld,
  buildWaApp,
  chatMessage,
  conversationOf,
  deliverStatus,
  openWindow,
  postWebhook,
  receive,
  staffReply,
  uploadAttachment,
  waWorld,
  webhookPayload,
} from './test-utils.js';

async function outRows(t: WaTestApp, chatMessageId: string) {
  return t.db
    .select()
    .from(whatsappMessages)
    .where(and(eq(whatsappMessages.chatMessageId, chatMessageId), eq(whatsappMessages.direction, 'out')))
    .orderBy(whatsappMessages.part);
}

async function patientBells(t: WaTestApp, w: WaWorld) {
  return t.db
    .select()
    .from(notifications)
    .where(and(eq(notifications.tenantId, w.tenant.id), eq(notifications.userId, w.patient.id), eq(notifications.type, 'chat.message')));
}

/** Staff reply + all jobs (chat.notify → whatsapp.send) drained. Returns the chat message id. */
async function reply(t: WaTestApp, w: WaWorld, conversationId: string, body: string | Record<string, unknown>): Promise<string> {
  const res = await staffReply(t, w.staff, conversationId, body);
  expect(res.statusCode).toBe(201);
  await t.jobs.drain();
  return (res.json() as { id: string }).id;
}

describe('whatsapp — outbound (24 h window, statuses, media, errors)', () => {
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

  it('window open: the staff reply goes as WhatsApp text (sent + wamid linked), the app bell still rings by default', async () => {
    const w = await waWorld(t);
    const conversationId = await openWindow(t, w);
    const id = await reply(t, w, conversationId, 'Olá Carla, tudo certo para amanhã?');
    expect(t.fake.sent).toHaveLength(1);
    expect(t.fake.sent[0]).toMatchObject({ phoneNumberId: w.account.phoneNumberId, to: '5511991110003', payload: { type: 'text', text: { body: 'Olá Carla, tudo certo para amanhã?' } } });
    const msg = await chatMessage(t, id);
    expect(msg).toMatchObject({ channel: 'whatsapp', deliveryStatus: 'sent', externalId: t.fake.sent[0]!.wamid });
    const rows = await outRows(t, id);
    expect(rows).toMatchObject([{ part: 0, wamid: t.fake.sent[0]!.wamid, status: 'sent', type: 'text', content: null }]);
    expect(await patientBells(t, w)).toHaveLength(1);
    const [contact] = await t.db.select().from(whatsappContacts).where(eq(whatsappContacts.patientId, w.patient.id));
    expect(contact!.lastOutboundAt).not.toBeNull();
  });

  it('alsoPushInApp=false: no app bell while WhatsApp delivers; a failed send falls back to the app bell', async () => {
    const w = await waWorld(t, { settings: { alsoPushInApp: false } });
    const conversationId = await openWindow(t, w);
    await reply(t, w, conversationId, 'Primeira');
    expect(await patientBells(t, w)).toHaveLength(0);
    t.fake.failNext('sendMessage', { status: 400, code: 131026, message: 'Message undeliverable', title: 'Message undeliverable' });
    const id = await reply(t, w, conversationId, 'Segunda');
    expect((await chatMessage(t, id)).deliveryStatus).toBe('failed');
    expect(await patientBells(t, w)).toHaveLength(1);
  });

  it('window closed (last inbound > 24 h): nothing goes to Meta, the message is "skipped: window_closed" and the app notifies', async () => {
    const w = await waWorld(t);
    const conversationId = await openWindow(t, w);
    await t.db
      .update(whatsappContacts)
      .set({ lastInboundAt: new Date(Date.now() - 25 * 3_600_000) })
      .where(eq(whatsappContacts.patientId, w.patient.id));
    const id = await reply(t, w, conversationId, 'Passou da janela');
    expect(t.fake.sent).toHaveLength(0);
    const msg = await chatMessage(t, id);
    expect(msg).toMatchObject({ channel: 'whatsapp', deliveryStatus: 'skipped' });
    expect(msg.deliveryError).toMatchObject({ reason: 'window_closed' });
    expect(await patientBells(t, w)).toHaveLength(1);
  });

  it('module disabled or account disconnected: the conversation falls back to the app (skipped: not_connected)', async () => {
    const w = await waWorld(t);
    const conversationId = await openWindow(t, w);
    await t.factory.disableModule(w.tenant.id, 'whatsapp');
    const id = await reply(t, w, conversationId, 'Módulo desligado');
    expect(t.fake.sent).toHaveLength(0);
    expect((await chatMessage(t, id)).deliveryError).toMatchObject({ reason: 'not_connected' });
    expect(await patientBells(t, w)).toHaveLength(1);

    await t.factory.enableModule(w.tenant.id, 'whatsapp');
    await t.db.update(whatsappAccounts).set({ status: 'disconnected' }).where(eq(whatsappAccounts.id, w.account.id));
    const id2 = await reply(t, w, conversationId, 'Conta desconectada');
    expect(t.fake.sent).toHaveLength(0);
    expect((await chatMessage(t, id2)).deliveryError).toMatchObject({ reason: 'not_connected' });
  });

  it('staffRepliesViaWhatsapp=false keeps replies in the app', async () => {
    const w = await waWorld(t, { settings: { staffRepliesViaWhatsapp: false } });
    const conversationId = await openWindow(t, w);
    const id = await reply(t, w, conversationId, 'Só no app');
    expect(t.fake.sent).toHaveLength(0);
    expect((await chatMessage(t, id)).deliveryError).toMatchObject({ reason: 'staff_replies_off' });
  });

  it('status webhooks advance the ticks monotonically (delivered → read; a late "delivered" does not go back) and "failed" carries the Meta code', async () => {
    const w = await waWorld(t);
    const conversationId = await openWindow(t, w);
    const id = await reply(t, w, conversationId, 'Mensagem');
    const wamidValue = t.fake.sent[0]!.wamid;
    await deliverStatus(t, w, wamidValue, 'delivered', { pricing: { category: 'service', billable: false } });
    expect((await chatMessage(t, id)).deliveryStatus).toBe('delivered');
    await deliverStatus(t, w, wamidValue, 'read');
    await deliverStatus(t, w, wamidValue, 'delivered');
    expect((await chatMessage(t, id)).deliveryStatus).toBe('read');
    const [row] = await outRows(t, id);
    expect(row).toMatchObject({ status: 'read', pricingCategory: 'service' });
    expect(row!.deliveredAt).not.toBeNull();
    expect(row!.readAt).not.toBeNull();
    const updates = t.realtime.emitted.filter((e) => e.event === 'chat:message:updated');
    expect(updates.length).toBeGreaterThanOrEqual(2);

    const id2 = await reply(t, w, conversationId, 'Outra');
    await deliverStatus(t, w, t.fake.sent[1]!.wamid, 'failed', {
      errors: [{ code: 131047, title: 'Re-engagement message', message: 'Re-engagement message', error_data: { details: 'Message failed to send because more than 24 hours have passed' } }],
    });
    const failed = await chatMessage(t, id2);
    expect(failed.deliveryStatus).toBe('failed');
    expect(failed.deliveryError).toMatchObject({ reason: 'provider_error', code: '131047' });
    // Unknown wamids (other app on the same number) are ignored.
    await deliverStatus(t, w, 'wamid.DESCONHECIDO', 'read');
  });

  it('concurrent status webhooks (worker teamSize > 1): a "delivered" processed alongside "read" never regresses the ticks', async () => {
    const w = await waWorld(t);
    const conversationId = await openWindow(t, w);
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) ids.push(await reply(t, w, conversationId, `Mensagem ${i}`));
    const wamids = t.fake.sent.map((s) => s.wamid);
    expect(wamids).toHaveLength(6);
    // Meta posts sent / delivered / read back to back: separate deliveries, separate jobs, run in parallel.
    const ts = String(Math.floor(Date.now() / 1000));
    for (const status of ['sent', 'delivered', 'read', 'delivered']) {
      for (const id of wamids) {
        const res = await postWebhook(t, w.account, webhookPayload(w.account, { statuses: [{ id, status, timestamp: ts, recipient_id: '5511991110003' }] }));
        expect(res.statusCode).toBe(200);
      }
    }
    const jobs = t.jobs.pending(WHATSAPP_JOBS.webhook);
    expect(jobs).toHaveLength(24);
    t.jobs.reset();
    await Promise.all(jobs.map((j) => t.jobs.trigger(j.name, j.data)));
    for (const id of ids) {
      expect((await chatMessage(t, id)).deliveryStatus).toBe('read');
      const [row] = await outRows(t, id);
      expect(row!.status).toBe('read');
    }
  });

  it('race: a status webhook processed BEFORE the send job stored the wamid is retried later (delayed, bounded) instead of lost', async () => {
    const w = await waWorld(t);
    const conversationId = await openWindow(t, w);
    // Meta answers the send with the wamid and, before processSendJob inserts the row, the
    // "delivered" webhook for that wamid arrives and is processed by another worker.
    const original = t.fake.sendMessage.bind(t.fake);
    let raced = false;
    t.fake.sendMessage = async (...args) => {
      const result = await original(...args);
      const ts = String(Math.floor(Date.now() / 1000));
      const res = await postWebhook(t, w.account, webhookPayload(w.account, { statuses: [{ id: result.wamid, status: 'delivered', timestamp: ts, recipient_id: '5511991110003' }] }));
      expect(res.statusCode).toBe(200);
      await t.jobs.drain({ name: WHATSAPP_JOBS.webhook, maxIterations: 1 });
      raced = true;
      return result;
    };
    let id: string;
    try {
      const res = await staffReply(t, w.staff, conversationId, 'Mensagem com corrida');
      expect(res.statusCode).toBe(201);
      id = (res.json() as { id: string }).id;
      // Runs chat.notify → whatsapp.send (with the early webhook inside), but not the delayed retry yet.
      await t.jobs.drain({ name: 'chat.notify' });
      await t.jobs.drain({ name: WHATSAPP_JOBS.send });
    } finally {
      t.fake.sendMessage = original;
    }
    expect(raced).toBe(true);
    expect((await chatMessage(t, id)).deliveryStatus).toBe('sent');
    // The status was re-queued with a delay, carrying only the statuses (no inbound messages to repeat).
    const retries = t.jobs.pending(WHATSAPP_JOBS.webhook);
    expect(retries).toHaveLength(1);
    expect(retries[0]!.opts.startAfter).toBe(3);
    expect(retries[0]!.data).toMatchObject({ statusRetry: 1, value: { statuses: [{ status: 'delivered' }] } });
    expect((retries[0]!.data as { value: Record<string, unknown> }).value.messages).toBeUndefined();
    await t.jobs.drain();
    expect((await chatMessage(t, id)).deliveryStatus).toBe('delivered');
    expect((await outRows(t, id))[0]).toMatchObject({ status: 'delivered' });
  });

  it('statuses of a wamid that never shows up are retried a bounded number of times; old ones are not retried at all', async () => {
    const w = await waWorld(t);
    t.jobs.reset();
    await postWebhook(t, w.account, webhookPayload(w.account, { statuses: [{ id: 'wamid.NUNCA', status: 'read', timestamp: String(Math.floor(Date.now() / 1000)), recipient_id: '5511991110003' }] }));
    await t.jobs.drain();
    const attempts = t.jobs.sent.filter((j) => j.name === WHATSAPP_JOBS.webhook);
    expect(attempts.map((j) => (j.data as { statusRetry?: number }).statusRetry ?? 0)).toEqual([0, 1, 2, 3]);
    expect(attempts.slice(1).map((j) => j.opts.startAfter)).toEqual([3, 15, 60]);

    t.jobs.reset();
    const old = String(Math.floor((Date.now() - 60 * 60 * 1000) / 1000));
    await postWebhook(t, w.account, webhookPayload(w.account, { statuses: [{ id: 'wamid.ANTIGO', status: 'read', timestamp: old, recipient_id: '5511991110003' }] }));
    await t.jobs.drain();
    expect(t.jobs.sent.filter((j) => j.name === WHATSAPP_JOBS.webhook)).toHaveLength(1);
  });

  it('attachments: one Meta message per file, caption on a single image, WebP converted to JPEG, PDF as document; aggregate status = least advanced part', async () => {
    const w = await waWorld(t);
    const conversationId = await openWindow(t, w);
    const webp = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#cc8844' } })
      .webp()
      .toBuffer();
    const imageId = await uploadAttachment(t, w.staff, { name: 'curativo.webp', content: webp, mime: 'image/webp', patientId: w.patient.id });
    const id = await reply(t, w, conversationId, { body: 'Veja a foto', fileIds: [imageId] });
    expect(t.fake.uploads).toHaveLength(1);
    expect(t.fake.uploads[0]).toMatchObject({ mime: 'image/jpeg', filename: 'curativo.jpg' });
    expect((await sharp(t.fake.uploads[0]!.data).metadata()).format).toBe('jpeg');
    expect(t.fake.sent[0]!.payload).toEqual({ type: 'image', image: { id: t.fake.uploads[0]!.id, caption: 'Veja a foto' } });
    expect((await chatMessage(t, id)).deliveryStatus).toBe('sent');

    t.fake.reset();
    const pdfId = await uploadAttachment(t, w.staff, { name: 'orientacoes.pdf', content: Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n'), mime: 'application/pdf', patientId: w.patient.id });
    const imageId2 = await uploadAttachment(t, w.staff, { name: 'b.webp', content: webp, mime: 'image/webp', patientId: w.patient.id });
    const id2 = await reply(t, w, conversationId, { body: 'Dois arquivos', fileIds: [pdfId, imageId2] });
    expect(t.fake.sent.map((s) => s.payload.type)).toEqual(['text', 'document', 'image']);
    expect(t.fake.sent[1]!.payload).toMatchObject({ document: { filename: 'orientacoes.pdf' } });
    const rows = await outRows(t, id2);
    expect(rows.map((r) => r.part)).toEqual([0, 1, 2]);
    expect((await chatMessage(t, id2)).externalId).toBe(rows[0]!.wamid);
    for (const r of rows) await deliverStatus(t, w, r.wamid!, 'read');
    await deliverStatus(t, w, rows[1]!.wamid!, 'delivered');
    expect((await chatMessage(t, id2)).deliveryStatus).toBe('read');
  });

  it('aggregate across parts: read + delivered → delivered; any failed part → failed', async () => {
    const w = await waWorld(t);
    const conversationId = await openWindow(t, w);
    const a = await uploadAttachment(t, w.staff, { name: 'a.pdf', content: Buffer.from('%PDF-1.4\n%%EOF\n'), mime: 'application/pdf', patientId: w.patient.id });
    const b = await uploadAttachment(t, w.staff, { name: 'b.pdf', content: Buffer.from('%PDF-1.4\n%%EOF\n'), mime: 'application/pdf', patientId: w.patient.id });
    const id = await reply(t, w, conversationId, { body: '', fileIds: [a, b] });
    const rows = await outRows(t, id);
    expect(rows).toHaveLength(2);
    await deliverStatus(t, w, rows[0]!.wamid!, 'read');
    await deliverStatus(t, w, rows[1]!.wamid!, 'delivered');
    expect((await chatMessage(t, id)).deliveryStatus).toBe('delivered');
    await deliverStatus(t, w, rows[1]!.wamid!, 'failed', { errors: [{ code: 131053, title: 'Media upload error' }] });
    expect((await chatMessage(t, id)).deliveryStatus).toBe('failed');
  });

  it('Meta error on send: failed with the code (mapped pt-BR title), stored without content, no retry of a permanent error', async () => {
    const w = await waWorld(t);
    const conversationId = await openWindow(t, w);
    t.fake.failNext('sendMessage', { status: 400, code: 131026, message: 'Message undeliverable', title: 'Message undeliverable' });
    const id = await reply(t, w, conversationId, 'Não vai chegar');
    const msg = await chatMessage(t, id);
    expect(msg.deliveryStatus).toBe('failed');
    expect(msg.deliveryError).toMatchObject({ reason: 'provider_error', code: '131026' });
    const [row] = await outRows(t, id);
    expect(row).toMatchObject({ status: 'failed', wamid: null, errorCode: '131026', content: null });
    const [account] = await t.db.select().from(whatsappAccounts).where(eq(whatsappAccounts.id, w.account.id));
    expect(account!.status).toBe('active');
  });

  it('transient error (5xx/timeout) throws so the queue retries; a later attempt skips the parts already sent', async () => {
    const w = await waWorld(t);
    const conversationId = await openWindow(t, w);
    const a = await uploadAttachment(t, w.staff, { name: 'a.pdf', content: Buffer.from('%PDF-1.4\n%%EOF\n'), mime: 'application/pdf', patientId: w.patient.id });
    // Longer than a caption → text part + document part.
    const res = await staffReply(t, w.staff, conversationId, { body: `Segue: ${'x'.repeat(1100)}`, fileIds: [a] });
    expect(res.statusCode).toBe(201);
    t.fake.failNext('uploadMedia', { status: 503, message: 'Service unavailable' });
    const first = await t.jobs.drain({ throwOnError: false });
    expect(first.failed.map((f) => f.name)).toEqual(['whatsapp.send']);
    expect(t.fake.sent.map((s) => s.payload.type)).toEqual(['text']);
    // Re-run the same job (what pg-boss does on retry).
    const job = t.jobs.sent.filter((j) => j.name === 'whatsapp.send').at(-1)!;
    await t.jobs.trigger('whatsapp.send', job.data);
    expect(t.fake.sent.map((s) => s.payload.type)).toEqual(['text', 'document']);
    const msg = await chatMessage(t, res.json().id);
    expect(msg).toMatchObject({ deliveryStatus: 'sent', externalId: t.fake.sent[0]!.wamid });
  });

  it('token error (190 / 401): the account goes to "error", admins are notified once, the message fails', async () => {
    const w = await waWorld(t);
    const conversationId = await openWindow(t, w);
    t.fake.failNext('sendMessage', { status: 401, code: 190, message: 'Error validating access token: Session has expired', title: 'OAuthException' });
    const id = await reply(t, w, conversationId, 'Token vencido');
    expect((await chatMessage(t, id)).deliveryStatus).toBe('failed');
    const [account] = await t.db.select().from(whatsappAccounts).where(eq(whatsappAccounts.id, w.account.id));
    expect(account!.status).toBe('error');
    expect(account!.lastError).toMatchObject({ code: '190' });
    const bells = await t.db.select().from(notifications).where(and(eq(notifications.tenantId, w.tenant.id), eq(notifications.type, 'whatsapp.account.error')));
    expect(bells.map((b) => b.userId)).toEqual([w.admin.id]);
    expect(t.realtime.emitted.some((e) => e.event === WHATSAPP_SOCKET_EVENTS.account)).toBe(true);
    // While in error the replies go to the app only (no second notification).
    const id2 = await reply(t, w, conversationId, 'Depois do erro');
    expect((await chatMessage(t, id2)).deliveryError).toMatchObject({ reason: 'not_connected' });
    const bells2 = await t.db.select().from(notifications).where(and(eq(notifications.tenantId, w.tenant.id), eq(notifications.type, 'whatsapp.account.error')));
    expect(bells2).toHaveLength(1);
  });

  it('opted out (keyword after the last inbound): free text is skipped', async () => {
    const w = await waWorld(t);
    const conversationId = await openWindow(t, w);
    await openWindow(t, w, 'SAIR');
    t.fake.reset();
    const id = await reply(t, w, conversationId, 'Tem certeza?');
    expect(t.fake.sent).toHaveLength(0);
    expect((await chatMessage(t, id)).deliveryError).toMatchObject({ reason: 'opted_out' });
  });

  it('the team reading the conversation sends the blue ticks (mark read) for the latest inbound wamid, once', async () => {
    const w = await waWorld(t);
    const conversationId = await openWindow(t, w, 'Primeira');
    const last = await receive(t, w, { from: '5511991110003', text: 'Segunda' });
    const headers = await t.login(w.staff);
    const res = await t.app.inject({ method: 'POST', url: `/api/m/chat/conversations/${conversationId}/read`, headers });
    expect(res.statusCode).toBe(200);
    await t.jobs.drain();
    expect(t.fake.markedRead).toEqual([last]);
    const [row] = await t.db.select().from(whatsappMessages).where(eq(whatsappMessages.wamid, last));
    expect(row!.readAt).not.toBeNull();
    await t.app.inject({ method: 'POST', url: `/api/m/chat/conversations/${conversationId}/read`, headers });
    await t.jobs.drain();
    expect(t.fake.markedRead).toEqual([last]);
  });

  it('planParts / prepareMedia units', async () => {
    const pdf = { id: 'f1', name: 'a.pdf', mime: 'application/pdf', size: 10 };
    const audio = { id: 'f2', name: 'a.ogg', mime: 'audio/ogg', size: 10 };
    expect(planParts('  ', [])).toEqual([]);
    expect(planParts('oi', [])).toEqual([{ kind: 'text', body: 'oi' }]);
    expect(planParts('legenda', [pdf])).toEqual([{ kind: 'media', attachment: pdf, caption: 'legenda' }]);
    expect(planParts('texto', [audio]).map((p) => p.kind)).toEqual(['text', 'media']);
    expect(planParts('x'.repeat(1100), [pdf]).map((p) => p.kind)).toEqual(['text', 'media']);
    const gif = await sharp({ create: { width: 2, height: 2, channels: 3, background: '#000000' } })
      .gif()
      .toBuffer();
    expect(await prepareMedia({ data: gif, mime: 'image/gif', name: 'x.gif' })).toMatchObject({ kind: 'image', mime: 'image/jpeg', name: 'x.jpg' });
    expect(await prepareMedia({ data: Buffer.from('not an image'), mime: 'image/heic', name: 'x.heic' })).toMatchObject({ kind: 'document', mime: 'image/heic' });
    expect(await prepareMedia({ data: Buffer.from('ogg'), mime: 'audio/ogg', name: 'v.ogg' })).toMatchObject({ kind: 'audio' });
    expect(await prepareMedia({ data: Buffer.from('zip'), mime: 'application/zip', name: 'a.zip' })).toMatchObject({ kind: 'document' });
  });
});

describe('whatsapp — fake gateway simulated statuses (demo)', () => {
  let t: WaTestApp;

  beforeAll(async () => {
    t = await buildWaApp({ fakeStatusDelays: [2, 6, 15] });
  });
  afterAll(async () => {
    await t.close();
  });

  it('a demo send schedules sent → delivered → read (jobs with delays) and the chat ticks follow', async () => {
    const w = await waWorld(t, { mode: 'demo' });
    // Demo accounts have no app secret: inbound messages come from POST /demo/inbound.
    const inbound = await t.app.inject({ method: 'POST', url: `${BASE}/demo/inbound`, headers: await t.login(w.staff), payload: { patientId: w.patient.id, text: 'Oi!' } });
    expect(inbound.statusCode).toBe(202);
    await t.jobs.drain();
    const conversationId = (await conversationOf(t, w))!.id;
    const res = await staffReply(t, w.staff, conversationId, 'Demonstração');
    expect(res.statusCode).toBe(201);
    await t.jobs.drain({ name: 'chat.notify' });
    await t.jobs.drain({ name: 'whatsapp.send' });
    expect((await chatMessage(t, res.json().id)).deliveryStatus).toBe('sent');
    const scheduled = t.jobs.sent.filter((j) => j.name === 'whatsapp.fake.status');
    expect(scheduled).toHaveLength(1);
    expect(scheduled[0]!.opts).toMatchObject({ startAfter: 2 });
    await t.jobs.drain({ name: 'whatsapp.fake.status', maxIterations: 1 });
    await t.jobs.drain();
    expect((await chatMessage(t, res.json().id)).deliveryStatus).toBe('read');
    expect(t.jobs.sent.filter((j) => j.name === 'whatsapp.fake.status').map((j) => (j.data as { step: number }).step)).toEqual([0, 1, 2]);
  });
});
