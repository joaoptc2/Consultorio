import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CHAT_DEFAULT_AUTO_REPLY, type ChatMessage } from '@jornada/shared';
import { notifications, users } from '../../core/db/schema.js';
import { defineModule } from '../../core/modules/types.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import type { ChannelAdapter, ChannelOutboundMessage } from './channels.js';
import { chatModule } from './index.js';
import { chatConversations, chatMessages } from './schema.js';
import { CHAT_JOBS, type ChatServiceImpl } from './service.js';
import { BASE, chatWorld, patientSend, staffSend, startConversation } from './test-utils.js';

const CLOSED_ALL_WEEK = { sun: [], mon: [], tue: [], wed: [], thu: [], fri: [], sat: [] };

/** A consumer module (stands in for agenda) that posts reminders through the chat service. */
const consumerModule = defineModule({
  key: 'agenda',
  settingsSchema: z.object({}).default({}),
  onReady: async (ctx) => {
    ctx.events.on('agenda.appointment.changed', async (e) => {
      if (!e.patientId || e.change !== 'created') return;
      if (!(await ctx.modules.isEnabled(e.tenantId, 'chat'))) return;
      const chat = ctx.services.get('chat');
      if (!chat) return;
      await chat.postMessage(e.tenantId, { patientId: e.patientId, senderType: 'system', body: 'Seu agendamento foi criado. Confirme pelo app.' });
    });
  },
});

describe('chat — service contract, jobs and events', () => {
  let t: TestApp;
  let chat: ChatServiceImpl;
  beforeAll(async () => {
    t = await buildTestApp({ modules: [chatModule, consumerModule] });
    chat = t.core.services.require('chat') as ChatServiceImpl;
  });
  afterAll(async () => {
    await t.close();
  });

  it('postMessage (system and staff) creates the conversation, broadcasts and notifies the patient', async () => {
    const w = await chatWorld(t);
    const events: string[] = [];
    const off = t.core.events.on('chat.message.created', (e) => {
      events.push(e.senderType);
    });
    try {
      const sys = await chat.postMessage(w.tenant.id, { patientId: w.patient.id, senderType: 'system', body: 'Lembrete: consulta amanhã às 14:00.' });
      expect(sys).toEqual({ conversationId: expect.any(String), messageId: expect.any(String) });
      const staffMsg = await chat.postMessage(w.tenant.id, { patientId: w.patient.id, senderType: 'staff', senderId: w.staff.id, body: 'Qualquer dúvida, chame!' });
      expect(staffMsg.conversationId).toBe(sys.conversationId);
      expect(await chat.getConversationIdForPatient(w.tenant.id, w.patient.id)).toBe(sys.conversationId);
      expect(await chat.getConversationIdForPatient(w.tenant.id, w.otherPatient.id)).toBeNull();
      expect(await chat.getUnreadForPatient(w.tenant.id, w.patient.id)).toBe(2);
      expect(await chat.getUnreadForPatient(w.tenant.id, w.otherPatient.id)).toBe(0);
      expect(events).toEqual(['system', 'staff']);

      await t.jobs.drain();
      const pushes = t.push.forUser(w.patient.id);
      expect(pushes.map((p) => p.message.title)).toEqual(['Equipe Fadel Clinic', 'Ana · Atendimento']);

      const page = await t.app.inject({ method: 'GET', url: `${BASE}/me/messages`, headers: await t.login(w.patient) });
      expect(page.json().items.map((m: ChatMessage) => [m.senderType, m.senderLabel])).toEqual([
        ['system', 'Equipe Fadel Clinic'],
        ['staff', 'Ana · Atendimento'],
      ]);
      // System messages do not answer the patient (not "awaiting" either way), staff ones do.
      const [conv] = await t.db.select().from(chatConversations).where(eq(chatConversations.id, sys.conversationId));
      expect(conv!.lastStaffMessageAt).not.toBeNull();
    } finally {
      off();
    }
  });

  it('postMessage rejects disabled modules, foreign patients, invalid senders and disabled patients', async () => {
    const w = await chatWorld(t);
    const other = await chatWorld(t);
    await expect(chat.postMessage(w.tenant.id, { patientId: other.patient.id, senderType: 'system', body: 'x' })).rejects.toMatchObject({ statusCode: 404 });
    await expect(chat.postMessage(w.tenant.id, { patientId: w.staff.id, senderType: 'system', body: 'x' })).rejects.toMatchObject({ statusCode: 404 });
    await expect(chat.postMessage(w.tenant.id, { patientId: w.patient.id, senderType: 'staff', body: 'x' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(chat.postMessage(w.tenant.id, { patientId: w.patient.id, senderType: 'staff', senderId: other.staff.id, body: 'x' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(chat.postMessage(w.tenant.id, { patientId: w.patient.id, senderType: 'staff', senderId: w.otherPatient.id, body: 'x' })).rejects.toMatchObject({ statusCode: 400 });
    await expect(chat.postMessage(w.tenant.id, { patientId: w.patient.id, senderType: 'system', body: '   ' })).rejects.toMatchObject({ statusCode: 400 });
    await t.db.update(users).set({ status: 'disabled' }).where(eq(users.id, w.otherPatient.id));
    await expect(chat.postMessage(w.tenant.id, { patientId: w.otherPatient.id, senderType: 'system', body: 'x' })).rejects.toMatchObject({ code: 'PATIENT_DISABLED' });
    await t.factory.disableModule(w.tenant.id, 'chat');
    await expect(chat.postMessage(w.tenant.id, { patientId: w.patient.id, senderType: 'system', body: 'x' })).rejects.toMatchObject({ code: 'MODULE_DISABLED' });
    // Long bodies from other modules are truncated to the limit.
    const long = await chat.postMessage(other.tenant.id, { patientId: other.patient.id, senderType: 'system', body: 'a'.repeat(5000) });
    const [row] = await t.db.select().from(chatMessages).where(eq(chatMessages.id, long.messageId));
    expect(row!.body).toHaveLength(4000);
  });

  it('another module posts through ctx.services when its event fires (only where chat is enabled)', async () => {
    const w = await chatWorld(t, { modules: ['agenda'] });
    const base = {
      appointmentId: crypto.randomUUID(),
      change: 'created' as const,
      fromGoogle: false,
      kind: 'consultation' as const,
      status: 'pending_confirmation' as const,
      startsAt: new Date().toISOString(),
      endsAt: new Date().toISOString(),
      admissionAt: null,
      locationName: null,
      professionalId: null,
      caseId: null,
    };
    await t.core.events.emit('agenda.appointment.changed', { ...base, tenantId: w.tenant.id, patientId: w.patient.id });
    expect(await chat.getUnreadForPatient(w.tenant.id, w.patient.id)).toBe(1);

    await t.factory.disableModule(w.tenant.id, 'chat');
    await t.core.events.emit('agenda.appointment.changed', { ...base, tenantId: w.tenant.id, patientId: w.otherPatient.id });
    expect(await chat.getConversationIdForPatient(w.tenant.id, w.otherPatient.id)).toBeNull();
  });

  it('auto reply: out of hours only, once every 12h, with placeholders', async () => {
    const w = await chatWorld(t, {
      settings: { businessHours: CLOSED_ALL_WEEK, teamName: 'Equipe Fadel', outOfHoursAutoReply: 'Olá! A {equipe} responde em {horario}.' },
    });
    const { conversationId } = await startConversation(t, w.patient, 'Oi, alguém aí?');
    await t.jobs.drain({ name: CHAT_JOBS.autoReply });
    let page = await t.app.inject({ method: 'GET', url: `${BASE}/me/messages`, headers: await t.login(w.patient) });
    const items = page.json().items as ChatMessage[];
    expect(items).toHaveLength(2);
    expect(items[1]).toMatchObject({ senderType: 'system', kind: 'auto_reply', senderLabel: 'Equipe Fadel', body: 'Olá! A Equipe Fadel responde em horário comercial.' });
    // No push for the auto reply, and it does not count as an answer.
    await t.jobs.drain();
    expect(t.push.forUser(w.patient.id)).toHaveLength(0);
    const summary = (await t.app.inject({ method: 'GET', url: `${BASE}/conversations/${conversationId}`, headers: await t.login(w.staff) })).json();
    expect(summary).toMatchObject({ awaitingReply: true, lastMessageSenderType: 'system' });

    // Second patient message inside the 12h window → no new reply.
    await patientSend(t, w.patient, 'Oi de novo');
    await t.jobs.drain();
    page = await t.app.inject({ method: 'GET', url: `${BASE}/me/messages`, headers: await t.login(w.patient) });
    expect(page.json().items.filter((m: ChatMessage) => m.kind === 'auto_reply')).toHaveLength(1);

    // 13h later → replies again.
    await t.db.update(chatConversations).set({ autoReplyAt: new Date(Date.now() - 13 * 3_600_000) }).where(eq(chatConversations.id, conversationId));
    await patientSend(t, w.patient, 'Bom dia?');
    await t.jobs.drain();
    page = await t.app.inject({ method: 'GET', url: `${BASE}/me/messages`, headers: await t.login(w.patient) });
    expect(page.json().items.filter((m: ChatMessage) => m.kind === 'auto_reply')).toHaveLength(2);
  });

  it('auto reply respects business hours in the tenant time zone, the setting and staff answers', async () => {
    // The worlds have the auto-reply off by default (TEST_NO_AUTO_REPLY): turn the default text on.
    const defaultReply = { settings: { outOfHoursAutoReply: CHAT_DEFAULT_AUTO_REPLY } };
    const w = await chatWorld(t, defaultReply);
    const { conversationId, message } = await startConversation(t, w.patient, 'Oi');
    t.jobs.reset();
    const job = { tenantId: w.tenant.id, conversationId, messageId: message.id };
    // Wednesday 2026-12-09 11:00 in São Paulo (14:00Z) → inside the default hours (Mon–Fri 8–18).
    expect(await chat.autoReply({ ...job, receivedAt: '2026-12-09T14:00:00.000Z' })).toBeNull();
    // 18:30 local (21:30Z) → outside; the {horario} placeholder uses the generated label.
    await t.db.update(chatConversations).set({ lastStaffMessageAt: null }).where(eq(chatConversations.id, conversationId));
    const reply = await chat.autoReply({ ...job, receivedAt: '2026-12-09T21:30:00.000Z' });
    expect(reply?.body).toContain('(Seg a sex, 8h às 18h)');
    // Saturday → outside, but within 12h of the previous auto reply.
    expect(await chat.autoReply({ ...job, receivedAt: '2026-12-12T15:00:00.000Z' })).toBeNull();

    // Disabled setting.
    await t.db.update(chatConversations).set({ autoReplyAt: null }).where(eq(chatConversations.id, conversationId));
    await t.core.modules.updateSettings(w.tenant.id, 'chat', { outOfHoursAutoReply: '' });
    expect(await chat.autoReply({ ...job, receivedAt: '2026-12-12T15:00:00.000Z' })).toBeNull();
    await t.core.modules.updateSettings(w.tenant.id, 'chat', { outOfHoursAutoReply: 'Fora do horário.' });

    // A staff answer after the patient message cancels the auto reply.
    await staffSend(t, w.staff, conversationId, 'Oi! Estou por aqui.');
    expect(await chat.autoReply({ ...job, receivedAt: '2026-12-01T03:00:00.000Z' })).toBeNull();

    // Different time zone: 21:30Z is 13:30 in Los Angeles (Wednesday) → inside.
    await t.db.update(chatConversations).set({ lastStaffMessageAt: null, autoReplyAt: null }).where(eq(chatConversations.id, conversationId));
    const la = await chatWorld(t, { ...defaultReply, timezone: 'America/Los_Angeles' });
    const laConv = await startConversation(t, la.patient);
    const laJob = { tenantId: la.tenant.id, conversationId: laConv.conversationId, messageId: laConv.message.id };
    expect(await chat.autoReply({ ...laJob, receivedAt: '2026-12-09T21:30:00.000Z' })).toBeNull();
    expect(await chat.autoReply({ ...laJob, receivedAt: '2026-12-10T04:00:00.000Z' })).not.toBeNull();

    // Module disabled when the job runs → nothing.
    await t.factory.disableModule(w.tenant.id, 'chat');
    expect(await chat.autoReply({ ...job, receivedAt: '2026-12-12T15:00:00.000Z' })).toBeNull();
  });

  it('notification jobs do nothing once the module is disabled or the message was deleted', async () => {
    const w = await chatWorld(t);
    const { conversationId } = await startConversation(t, w.patient, 'Oi');
    await t.factory.disableModule(w.tenant.id, 'chat');
    await t.jobs.drain();
    expect(await t.db.select().from(notifications).where(eq(notifications.tenantId, w.tenant.id))).toHaveLength(0);

    await t.factory.enableModule(w.tenant.id, 'chat');
    const sent = (await staffSend(t, w.staff, conversationId, 'ops')).json() as ChatMessage;
    await t.app.inject({ method: 'DELETE', url: `${BASE}/conversations/${conversationId}/messages/${sent.id}`, headers: await t.login(w.staff) });
    await t.jobs.drain();
    expect(t.push.forUser(w.patient.id)).toHaveLength(0);
  });

  it('skips the bell/push when the other side read the message before the job ran', async () => {
    const w = await chatWorld(t);
    const { conversationId } = await startConversation(t, w.patient, 'Oi');
    // The staff had the conversation open: read before the notify job is processed.
    await t.app.inject({ method: 'POST', url: `${BASE}/conversations/${conversationId}/read`, headers: await t.login(w.staff) });
    await staffSend(t, w.staff, conversationId, 'Oi, Mariana!');
    await t.app.inject({ method: 'POST', url: `${BASE}/me/read`, headers: await t.login(w.patient) });
    await t.jobs.drain();
    expect(await t.db.select().from(notifications).where(eq(notifications.tenantId, w.tenant.id))).toHaveLength(0);
    expect(t.push.sent.filter((p) => p.tenantId === w.tenant.id)).toHaveLength(0);

    // Unread messages still notify.
    await patientSend(t, w.patient, 'Mais uma dúvida');
    await t.jobs.drain();
    await staffSend(t, w.doctor, conversationId, 'Pode falar.');
    await t.jobs.drain();
    const rows = await t.db.select().from(notifications).where(eq(notifications.tenantId, w.tenant.id));
    expect(rows.map((n) => [n.userId, n.type]).sort()).toEqual(
      [
        [w.admin.id, 'chat.message'],
        [w.staff.id, 'chat.message'],
        [w.patient.id, 'chat.message'],
      ].sort(),
    );

    // A staff answer before the job runs also counts as "read" for the team.
    await patientSend(t, w.patient, 'Obrigada!');
    await staffSend(t, w.staff, conversationId, 'Por nada!');
    await t.jobs.drain();
    const after = await t.db.select().from(notifications).where(eq(notifications.tenantId, w.tenant.id));
    expect(after.filter((n) => n.userId !== w.patient.id)).toHaveLength(2);
    expect(after.filter((n) => n.userId === w.patient.id)).toHaveLength(2);
  });

  it('delivers staff messages through the conversation channel adapter AND the app (WhatsApp seam)', async () => {
    const w = await chatWorld(t);
    const delivered: ChannelOutboundMessage[] = [];
    const fakeWhatsapp: ChannelAdapter = {
      channel: 'whatsapp',
      async send(m) {
        delivered.push(m);
        return { status: 'queued', externalId: 'wamid.123' };
      },
    };
    chat.registerChannel(fakeWhatsapp);
    try {
      const inbound = await chat.receiveInbound(w.tenant.id, { patientId: w.patient.id, body: 'Oi pelo WhatsApp', channel: 'whatsapp', externalId: 'wamid.in' });
      expect(inbound.created).toBe(true);
      const [stored] = await t.db.select().from(chatMessages).where(eq(chatMessages.id, inbound.messageId));
      expect(stored!.channel).toBe('whatsapp');
      const [conv] = await t.db.select().from(chatConversations).where(eq(chatConversations.id, inbound.conversationId));
      expect(conv!.channel).toBe('whatsapp');
      const stats = (await t.app.inject({ method: 'GET', url: `${BASE}/stats`, headers: await t.login(w.staff) })).json();
      expect(stats.byChannel).toEqual({ app: 0, whatsapp: 1 });

      const reply = (await staffSend(t, w.staff, conv!.id, 'Olá! Respondendo por aqui.')).json() as ChatMessage;
      expect(reply.channel).toBe('whatsapp');
      await t.jobs.drain();
      expect(delivered).toHaveLength(1);
      expect(delivered[0]).toMatchObject({
        conversationId: conv!.id,
        title: 'Ana · Atendimento',
        preview: 'Olá! Respondendo por aqui.',
        patient: { id: w.patient.id, phoneE164: '+5511991110001' },
      });
      const [row] = await t.db.select().from(chatMessages).where(and(eq(chatMessages.id, reply.id)));
      expect(row!.externalId).toBe('wamid.123');
      expect(row!.deliveryStatus).toBe('queued');
      // The app adapter ran too (bell for the patient).
      const bells = await t.db
        .select()
        .from(notifications)
        .where(and(eq(notifications.userId, w.patient.id), eq(notifications.type, 'chat.message')));
      expect(bells).toHaveLength(1);
    } finally {
      chat.channels.unregister('whatsapp');
    }
  });
});
