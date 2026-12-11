import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CHAT_SOCKET_EVENTS, type ChatMessage, type ChatMessageEvent } from '@jornada/shared';
import { notifications } from '../../core/db/schema.js';
import type { DomainEvents } from '../../core/events/types.js';
import type { ChannelOutboundMessage, ChannelSendResult } from '../../core/services/contracts.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { chatModule } from './index.js';
import { chatConversations, chatMessages } from './schema.js';
import type { ChatServiceImpl } from './service.js';
import { BASE, type ChatWorld, chatWorld, staffSend } from './test-utils.js';

const CLOSED_ALL_WEEK = { sun: [], mon: [], tue: [], wed: [], thu: [], fri: [], sat: [] };

describe('chat — external channels (ChannelAdapter, receiveInbound, setDeliveryStatus)', () => {
  let t: TestApp;
  let chat: ChatServiceImpl;
  let sent: ChannelOutboundMessage[];
  let nextResult: (m: ChannelOutboundMessage) => Promise<ChannelSendResult>;

  beforeAll(async () => {
    t = await buildTestApp({ modules: [chatModule] });
    chat = t.core.services.require('chat') as ChatServiceImpl;
  });
  afterAll(async () => {
    await t.close();
  });
  afterEach(() => {
    chat.channels.unregister('whatsapp');
  });

  function registerFake(result: (m: ChannelOutboundMessage) => Promise<ChannelSendResult> = async (m) => ({ status: 'queued', externalId: `wamid.${m.message.id}` })) {
    sent = [];
    nextResult = result;
    chat.registerChannel({
      channel: 'whatsapp',
      send: async (m) => {
        sent.push(m);
        return nextResult(m);
      },
    });
  }

  async function whatsappConversation(w: ChatWorld): Promise<string> {
    const inbound = await chat.receiveInbound(w.tenant.id, { patientId: w.patient.id, body: 'Oi, pelo WhatsApp', channel: 'whatsapp', externalId: `wamid.in.${w.patient.id}` });
    await t.jobs.drain();
    return inbound.conversationId;
  }

  async function patientBells(w: ChatWorld) {
    return t.db
      .select()
      .from(notifications)
      .where(and(eq(notifications.tenantId, w.tenant.id), eq(notifications.userId, w.patient.id), eq(notifications.type, 'chat.message')));
  }

  async function messageRow(id: string) {
    const [row] = await t.db.select().from(chatMessages).where(eq(chatMessages.id, id));
    return row!;
  }

  it('registerChannel cannot replace the app adapter', () => {
    expect(() => chat.registerChannel({ channel: 'app', send: async () => ({}) })).toThrow();
  });

  it('receiveInbound stores the message once per external id / client id and rejects disabled patients', async () => {
    const w = await chatWorld(t);
    const created: DomainEvents['chat.message.created'][] = [];
    const off = t.core.events.on('chat.message.created', (e) => {
      created.push(e);
    });
    const first = await chat.receiveInbound(w.tenant.id, { patientId: w.patient.id, body: 'Olá', channel: 'whatsapp', externalId: 'wamid.A', clientId: 'wa:wamid.A' });
    expect(first.created).toBe(true);
    const again = await chat.receiveInbound(w.tenant.id, { patientId: w.patient.id, body: 'Olá', channel: 'whatsapp', externalId: 'wamid.A', clientId: 'wa:wamid.A' });
    expect(again).toEqual({ ...first, created: false });
    // Same provider id with another client id is still the same message (unique per tenant + channel).
    const sameExternal = await chat.receiveInbound(w.tenant.id, { patientId: w.patient.id, body: 'Olá', channel: 'whatsapp', externalId: 'wamid.A' });
    expect(sameExternal.messageId).toBe(first.messageId);
    expect(created).toHaveLength(1);
    off();

    const [conv] = await t.db.select().from(chatConversations).where(eq(chatConversations.id, first.conversationId));
    expect(conv).toMatchObject({ channel: 'whatsapp', status: 'open' });
    const row = await messageRow(first.messageId);
    expect(row).toMatchObject({ senderType: 'patient', channel: 'whatsapp', externalId: 'wamid.A', clientId: 'wa:wamid.A', deliveryStatus: null });

    await t.db.update(chatConversations).set({ channel: 'app' }).where(eq(chatConversations.id, first.conversationId));
    const disabled = await t.factory.patient(w.tenant, { status: 'disabled' });
    await expect(chat.receiveInbound(w.tenant.id, { patientId: disabled.id, body: 'x', channel: 'whatsapp' })).rejects.toMatchObject({ statusCode: 409, code: 'PATIENT_DISABLED' });
    await expect(chat.receiveInbound(w.tenant.id, { patientId: w.staff.id, body: 'x', channel: 'whatsapp' })).rejects.toMatchObject({ statusCode: 404 });
    const other = await t.factory.tenant({ modules: { chat: false } });
    const otherPatient = await t.factory.patient(other);
    await expect(chat.receiveInbound(other.id, { patientId: otherPatient.id, body: 'x', channel: 'whatsapp' })).rejects.toMatchObject({ code: 'MODULE_DISABLED' });
  });

  it('delivers through the app AND the external adapter once; via=app keeps the reply in the app', async () => {
    registerFake();
    const w = await chatWorld(t);
    const conversationId = await whatsappConversation(w);
    const headers = await t.login(w.staff);

    const reply = (await staffSend(t, w.staff, conversationId, 'Olá! Tudo certo?')).json() as ChatMessage;
    expect(reply).toMatchObject({ channel: 'whatsapp', delivery: null });
    await t.jobs.drain();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.patient).toEqual({ id: w.patient.id, name: 'Mariana Costa', phone: '11991110001', phoneE164: '+5511991110001' });
    expect(await patientBells(w)).toHaveLength(1);
    const row = await messageRow(reply.id);
    expect(row).toMatchObject({ deliveryStatus: 'queued', externalId: `wamid.${reply.id}` });

    // A retry of the delivery job (e.g. the push failed) does not call the external adapter again.
    await chat.deliverNotifications({ tenantId: w.tenant.id, kind: 'message', messageId: reply.id });
    expect(sent).toHaveLength(1);
    expect(await patientBells(w)).toHaveLength(2);

    // The thread exposes the delivery.
    const page = (await t.app.inject({ method: 'GET', url: `${BASE}/conversations/${conversationId}/messages`, headers })).json();
    const listed = page.items.find((m: ChatMessage) => m.id === reply.id);
    expect(listed.delivery).toMatchObject({ status: 'queued', reason: null, error: null });

    // "Responder pelo app": app message, no external send, bell + push still delivered.
    const appOnly = (await staffSend(t, w.staff, conversationId, { body: 'Só no app', via: 'app' })).json() as ChatMessage;
    expect(appOnly.channel).toBe('app');
    await t.jobs.drain();
    expect(sent).toHaveLength(1);
    expect(await patientBells(w)).toHaveLength(3);
    expect((await messageRow(appOnly.id)).deliveryStatus).toBeNull();
    // The conversation stays a WhatsApp conversation.
    const [conv] = await t.db.select().from(chatConversations).where(eq(chatConversations.id, conversationId));
    expect(conv!.channel).toBe('whatsapp');
  });

  it('records skipped / failed deliveries without losing the app notification', async () => {
    const w = await chatWorld(t);
    const conversationId = await whatsappConversation(w);

    // No adapter installed for the channel.
    const noAdapter = (await staffSend(t, w.staff, conversationId, 'Sem adaptador')).json() as ChatMessage;
    await t.jobs.drain();
    expect(await messageRow(noAdapter.id)).toMatchObject({ deliveryStatus: 'skipped', deliveryError: { reason: 'no_adapter', code: null, title: null, detail: null } });
    expect(await patientBells(w)).toHaveLength(1);

    // Adapter error → failed (never thrown to the job).
    registerFake(async () => {
      throw new Error('boom');
    });
    const boom = (await staffSend(t, w.staff, conversationId, 'Erro')).json() as ChatMessage;
    await t.jobs.drain();
    expect((await messageRow(boom.id)).deliveryStatus).toBe('failed');
    expect(await patientBells(w)).toHaveLength(2);

    // Adapter says skipped (window closed) and asks to keep the bell.
    nextResult = async () => ({ status: 'skipped', reason: 'window_closed' });
    const skipped = (await staffSend(t, w.staff, conversationId, 'Fora da janela')).json() as ChatMessage;
    await t.jobs.drain();
    const dto = (await chat.getMessage(w.tenant.id, skipped.id))!;
    expect(dto.delivery).toMatchObject({ status: 'skipped', reason: 'window_closed', error: null });
    expect(await patientBells(w)).toHaveLength(3);

    // The adapter may suppress the in-app bell (WhatsApp-only clinics).
    nextResult = async () => ({ status: 'queued', suppressAppNotification: true });
    await staffSend(t, w.staff, conversationId, 'Só WhatsApp');
    await t.jobs.drain();
    expect(await patientBells(w)).toHaveLength(3);
  });

  it('setDeliveryStatus only advances, stores errors and broadcasts chat:message:updated', async () => {
    registerFake(async () => ({ status: 'queued' }));
    const w = await chatWorld(t);
    const conversationId = await whatsappConversation(w);
    const reply = (await staffSend(t, w.staff, conversationId, 'Olá')).json() as ChatMessage;
    await t.jobs.drain();
    t.realtime.emitted.length = 0;

    const sentStatus = await chat.setDeliveryStatus(w.tenant.id, { channel: 'whatsapp', messageId: reply.id, externalId: 'wamid.out1', status: 'sent', at: '2026-12-11T12:00:00.000Z' });
    expect(sentStatus).toEqual({ messageId: reply.id, conversationId, status: 'sent', changed: true });
    expect(await messageRow(reply.id)).toMatchObject({ externalId: 'wamid.out1', deliveryStatus: 'sent' });
    const updates = t.realtime.emitted.filter((e) => e.event === CHAT_SOCKET_EVENTS.messageUpdated);
    expect(updates.map((e) => e.room).sort()).toEqual([`t:${w.tenant.id}:staff`, `t:${w.tenant.id}:u:${w.patient.id}`].sort());
    expect((updates[0]!.payload as ChatMessageEvent).message.delivery).toEqual({ status: 'sent', updatedAt: '2026-12-11T12:00:00.000Z', reason: null, error: null });

    // By provider id.
    expect(await chat.setDeliveryStatus(w.tenant.id, { channel: 'whatsapp', externalId: 'wamid.out1', status: 'read' })).toMatchObject({ status: 'read', changed: true });
    // Out of order: delivered after read is ignored.
    t.realtime.emitted.length = 0;
    expect(await chat.setDeliveryStatus(w.tenant.id, { channel: 'whatsapp', externalId: 'wamid.out1', status: 'delivered' })).toEqual({
      messageId: reply.id,
      conversationId,
      status: 'read',
      changed: false,
    });
    expect(t.realtime.emitted.filter((e) => e.event === CHAT_SOCKET_EVENTS.messageUpdated)).toHaveLength(0);

    // failed is terminal and keeps the provider error (no content).
    const other = (await staffSend(t, w.staff, conversationId, 'Outra')).json() as ChatMessage;
    await t.jobs.drain();
    await chat.setDeliveryStatus(w.tenant.id, {
      channel: 'whatsapp',
      messageId: other.id,
      status: 'failed',
      reason: 'provider_error',
      error: { code: 131047, title: 'Re-engagement message', detail: 'More than 24 hours have passed' },
    });
    expect((await chat.getMessage(w.tenant.id, other.id))!.delivery).toMatchObject({
      status: 'failed',
      reason: 'provider_error',
      error: { code: '131047', title: 'Re-engagement message', detail: 'More than 24 hours have passed' },
    });
    expect(await chat.setDeliveryStatus(w.tenant.id, { channel: 'whatsapp', messageId: other.id, status: 'read' })).toMatchObject({ status: 'failed', changed: false });

    // Unknown message, patient message, other tenant, invalid channel.
    expect(await chat.setDeliveryStatus(w.tenant.id, { channel: 'whatsapp', externalId: 'wamid.nope', status: 'sent' })).toBeNull();
    const inbound = await chat.receiveInbound(w.tenant.id, { patientId: w.patient.id, body: 'oi', channel: 'whatsapp', externalId: 'wamid.in2' });
    expect(await chat.setDeliveryStatus(w.tenant.id, { channel: 'whatsapp', messageId: inbound.messageId, status: 'read' })).toBeNull();
    const w2 = await chatWorld(t);
    expect(await chat.setDeliveryStatus(w2.tenant.id, { channel: 'whatsapp', messageId: reply.id, status: 'read' })).toBeNull();
    await expect(chat.setDeliveryStatus(w.tenant.id, { channel: 'app', messageId: reply.id, status: 'read' })).rejects.toMatchObject({ statusCode: 400 });
    // The provider id is unique per tenant + channel.
    await expect(chat.setDeliveryStatus(w.tenant.id, { channel: 'whatsapp', messageId: other.id, externalId: 'wamid.out1', status: 'failed' })).resolves.toMatchObject({ changed: false });
  });

  it('postMessage: notify:false stays in the app (linkable later), notify:true also goes external', async () => {
    registerFake();
    const w = await chatWorld(t);
    await whatsappConversation(w);

    const silent = await chat.postMessage(w.tenant.id, { patientId: w.patient.id, senderType: 'system', body: 'Lembrete: consulta amanhã.', notify: false });
    await t.jobs.drain();
    expect(sent).toHaveLength(0);
    expect(await messageRow(silent.messageId)).toMatchObject({ channel: 'app', deliveryStatus: null });
    // A module that sent its own WhatsApp copy (template) links it to the chat message.
    await chat.setDeliveryStatus(w.tenant.id, { channel: 'whatsapp', messageId: silent.messageId, externalId: 'wamid.tpl', status: 'sent' });
    expect(await messageRow(silent.messageId)).toMatchObject({ channel: 'whatsapp', externalId: 'wamid.tpl', deliveryStatus: 'sent' });

    const loud = await chat.postMessage(w.tenant.id, { patientId: w.patient.id, senderType: 'system', body: 'Seu exame foi avaliado.' });
    await t.jobs.drain();
    expect(sent.map((m) => m.message.id)).toEqual([loud.messageId]);
    expect(await messageRow(loud.messageId)).toMatchObject({ channel: 'whatsapp', deliveryStatus: 'queued' });

    const appOnly = await chat.postMessage(w.tenant.id, { patientId: w.patient.id, senderType: 'system', body: 'Só no app.', external: false });
    await t.jobs.drain();
    expect(sent).toHaveLength(1);
    expect(await messageRow(appOnly.messageId)).toMatchObject({ channel: 'app' });
  });

  it('sends the out-of-hours auto reply through the external channel only', async () => {
    registerFake();
    const w = await chatWorld(t, { settings: { businessHours: CLOSED_ALL_WEEK, outOfHoursAutoReply: 'Respondemos em horário comercial.' } });
    const inbound = await chat.receiveInbound(w.tenant.id, { patientId: w.patient.id, body: 'Oi', channel: 'whatsapp', externalId: 'wamid.night' });
    await t.jobs.drain();
    const rows = await t.db.select().from(chatMessages).where(and(eq(chatMessages.conversationId, inbound.conversationId), eq(chatMessages.kind, 'auto_reply')));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ channel: 'whatsapp', senderType: 'system', deliveryStatus: 'queued' });
    expect(sent.map((m) => m.message.id)).toEqual([rows[0]!.id]);
    expect(await patientBells(w)).toHaveLength(0);

    // App conversations: no job at all for the auto reply (nothing to deliver).
    const w2 = await chatWorld(t, { settings: { businessHours: CLOSED_ALL_WEEK, outOfHoursAutoReply: 'Respondemos em horário comercial.' } });
    await chat.receivePatientMessage(w2.tenant.id, { patientId: w2.patient.id, body: 'Oi pelo app', channel: 'app' });
    await t.jobs.drain();
    expect(sent).toHaveLength(1);
    expect(await patientBells(w2)).toHaveLength(0);
  });

  it('emits chat.conversation.read when a staff member reads the conversation', async () => {
    const w = await chatWorld(t);
    const reads: DomainEvents['chat.conversation.read'][] = [];
    const off = t.core.events.on('chat.conversation.read', (e) => {
      reads.push(e);
    });
    const inbound = await chat.receiveInbound(w.tenant.id, { patientId: w.patient.id, body: 'Oi', channel: 'whatsapp', externalId: 'wamid.r1' });
    const res = await t.app.inject({ method: 'POST', url: `${BASE}/conversations/${inbound.conversationId}/read`, headers: await t.login(w.doctor) });
    expect(res.statusCode).toBe(200);
    expect(reads).toEqual([{ tenantId: w.tenant.id, conversationId: inbound.conversationId, patientId: w.patient.id, readBy: w.doctor.id, at: expect.any(String) }]);
    // Nothing new: no event.
    await t.app.inject({ method: 'POST', url: `${BASE}/conversations/${inbound.conversationId}/read`, headers: await t.login(w.doctor) });
    // Patient reads do not emit it.
    await t.app.inject({ method: 'POST', url: `${BASE}/me/read`, headers: await t.login(w.patient) });
    expect(reads).toHaveLength(1);
    off();
  });
});
