import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { CHAT_SOCKET_EVENTS, type ChatConversationSummary, type ChatMessage } from '@jornada/shared';
import { auditLogs, notifications, users } from '../../core/db/schema.js';
import { defineModule } from '../../core/modules/types.js';
import { rooms } from '../../core/realtime/types.js';
import type { JourneyPatientSummary, JourneyService } from '../../core/services/contracts.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { chatModule } from './index.js';
import { chatConversations } from './schema.js';
import { BASE, chatWorld, patientSend, staffSend, startConversation, uploadPdf } from './test-utils.js';

describe('chat — staff API', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  async function list(user: Parameters<TestApp['login']>[0], query = '') {
    const res = await t.app.inject({ method: 'GET', url: `${BASE}/conversations${query}`, headers: await t.login(user) });
    expect(res.statusCode, res.body).toBe(200);
    return res.json() as { items: ChatConversationSummary[]; nextCursor: string | null };
  }

  it('lists conversations by latest activity with filters, search and status', async () => {
    const w = await chatWorld(t);
    const third = await t.factory.patient(w.tenant, { name: 'Juliana Prado', email: 'juliana@exemplo.test' });
    const a = await startConversation(t, w.patient, 'Pode deixar, doutor.');
    const b = await startConversation(t, w.otherPatient, 'Posso tomar banho normalmente?');
    const c = await startConversation(t, third, 'Que horas preciso chegar?');
    // Answer C and read it → not awaiting, not unread. Read B → read but awaiting.
    await staffSend(t, w.staff, c.conversationId, 'Às 6h.');
    await t.app.inject({ method: 'POST', url: `${BASE}/conversations/${b.conversationId}/read`, headers: await t.login(w.staff) });
    // A conversation without messages is not listed.
    await t.app.inject({ method: 'GET', url: `${BASE}/me/conversation`, headers: await t.login(await t.factory.patient(w.tenant)) });

    const all = await list(w.staff);
    expect(all.items.map((i) => i.id)).toEqual([c.conversationId, b.conversationId, a.conversationId]);
    expect(all.items[0]).toMatchObject({ unreadCount: 0, awaitingReply: false, lastMessageSenderType: 'staff', lastMessagePreview: 'Às 6h.' });
    expect(all.items[1]).toMatchObject({ unreadCount: 0, awaitingReply: true, patient: { name: 'Carla Mendes' }, channel: 'app' });
    expect(all.items[2]).toMatchObject({ unreadCount: 1, awaitingReply: true, subtitle: null, assignedTo: null });

    expect((await list(w.staff, '?filter=unread')).items.map((i) => i.id)).toEqual([a.conversationId]);
    expect((await list(w.staff, '?filter=awaiting')).items.map((i) => i.id)).toEqual([b.conversationId, a.conversationId]);
    expect((await list(w.staff, '?q=juli')).items.map((i) => i.id)).toEqual([c.conversationId]);
    expect((await list(w.staff, '?q=banho')).items.map((i) => i.id)).toEqual([b.conversationId]);
    expect((await list(w.staff, '?q=1110001')).items.map((i) => i.id)).toEqual([a.conversationId]);
    expect((await list(w.staff, '?q=100%25')).items).toEqual([]);

    await t.app.inject({ method: 'POST', url: `${BASE}/conversations/${a.conversationId}/assign`, headers: await t.login(w.staff), payload: { userId: w.doctor.id } });
    expect((await list(w.doctor, '?filter=mine')).items.map((i) => i.id)).toEqual([a.conversationId]);
    expect((await list(w.staff, '?filter=mine')).items).toEqual([]);

    await t.app.inject({ method: 'POST', url: `${BASE}/conversations/${c.conversationId}/close`, headers: await t.login(w.staff) });
    expect((await list(w.staff)).items.map((i) => i.id)).toEqual([b.conversationId, a.conversationId]);
    expect((await list(w.staff, '?status=closed')).items.map((i) => i.id)).toEqual([c.conversationId]);
    expect((await list(w.staff, '?status=all')).items).toHaveLength(3);

    const bad = await t.app.inject({ method: 'GET', url: `${BASE}/conversations?filter=nope`, headers: await t.login(w.staff) });
    expect(bad.statusCode).toBe(400);
  });

  it('paginates the inbox with a cursor', async () => {
    const w = await chatWorld(t);
    const ids: string[] = [];
    for (let i = 0; i < 5; i++) {
      const p = await t.factory.patient(w.tenant);
      ids.unshift((await startConversation(t, p, `oi ${i}`)).conversationId);
    }
    const first = await list(w.staff, '?limit=2');
    expect(first.items.map((i) => i.id)).toEqual(ids.slice(0, 2));
    const seen = first.items.map((i) => i.id);
    let cursor = first.nextCursor;
    while (cursor) {
      const page = await list(w.staff, `?limit=2&cursor=${encodeURIComponent(cursor)}`);
      seen.push(...page.items.map((i) => i.id));
      cursor = page.nextCursor;
    }
    expect(seen).toEqual(ids);
  });

  it('reads messages (audited on the first page only) and replies with the staff label', async () => {
    const w = await chatWorld(t);
    const { conversationId } = await startConversation(t, w.patient, 'Bom dia!');
    await patientSend(t, w.patient, 'Faço o hemograma amanhã.');
    const headers = await t.login(w.staff);
    const page = await t.app.inject({ method: 'GET', url: `${BASE}/conversations/${conversationId}/messages?limit=1`, headers });
    expect(page.statusCode).toBe(200);
    expect(page.json().items[0]).toMatchObject({ senderType: 'patient', senderShortName: 'Mariana', body: 'Faço o hemograma amanhã.' });
    const older = await t.app.inject({ method: 'GET', url: `${BASE}/conversations/${conversationId}/messages?before=${encodeURIComponent(page.json().nextCursor)}`, headers });
    expect(older.json().items.map((m: ChatMessage) => m.body)).toEqual(['Bom dia!']);
    const audits = await t.db.select().from(auditLogs).where(and(eq(auditLogs.tenantId, w.tenant.id), eq(auditLogs.action, 'chat.conversation.view')));
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({ actorId: w.staff.id, entity: 'chat_conversation', entityId: conversationId, metadata: { patientId: w.patient.id } });

    t.realtime.reset();
    const sent = await staffSend(t, w.staff, conversationId, 'Perfeito. Sua avaliação anestésica ficou para 12/12 às 10:00.');
    expect(sent.statusCode).toBe(201);
    expect(sent.json()).toMatchObject({ senderType: 'staff', senderLabel: 'Ana · Atendimento', senderShortName: 'Ana', sender: { jobTitle: 'Atendimento', role: 'staff' } });
    const doctorMsg = await staffSend(t, w.doctor, conversationId, 'Lembre de suspender o anti-inflamatório.');
    expect(doctorMsg.json()).toMatchObject({ senderLabel: 'Dr. Samir Fádels', senderShortName: 'Dr. Samir' });
    expect(t.realtime.to(rooms.user(w.tenant.id, w.patient.id), CHAT_SOCKET_EVENTS.message)).toHaveLength(2);

    // Replying marks the conversation read for the team and it is no longer awaiting.
    const detail = await t.app.inject({ method: 'GET', url: `${BASE}/conversations/${conversationId}`, headers });
    expect(detail.json()).toMatchObject({ unreadCount: 0, awaitingReply: false, patient: { email: w.patient.email, phone: '11991110001' } });

    // Patient is notified through the app channel (bell + push), once per message.
    await t.jobs.drain();
    const pushes = t.push.forUser(w.patient.id);
    expect(pushes).toHaveLength(2);
    expect(pushes[0]!.message).toMatchObject({ title: 'Ana · Atendimento', url: '/mensagens', tag: `chat-${conversationId}` });
    expect(pushes[1]!.message.title).toBe('Dr. Samir Fádels');
    const bell = await t.db.select().from(notifications).where(eq(notifications.userId, w.patient.id));
    expect(bell.map((n) => n.type)).toEqual(['chat.message', 'chat.message']);
    expect(bell[0]!.data).toMatchObject({ conversationId });
  });

  it('notifies the team about patient messages: notifyRoles, or only the assignee', async () => {
    const w = await chatWorld(t);
    const { conversationId } = await startConversation(t, w.patient, 'Posso tomar banho normalmente?');
    await t.jobs.drain();
    const notified = (await t.db.select().from(notifications).where(eq(notifications.tenantId, w.tenant.id))).map((n) => n.userId).sort();
    expect(notified).toEqual([w.admin.id, w.staff.id].sort());
    expect(t.push.forUser(w.staff.id)[0]!.message).toMatchObject({ title: 'Mariana Costa', body: 'Posso tomar banho normalmente?', url: `/painel/mensagens/${conversationId}` });
    expect(t.push.forUser(w.doctor.id)).toHaveLength(0);

    await t.app.inject({ method: 'POST', url: `${BASE}/conversations/${conversationId}/assign`, headers: await t.login(w.staff), payload: { userId: w.doctor.id } });
    await t.jobs.drain();
    const assigned = await t.db.select().from(notifications).where(and(eq(notifications.userId, w.doctor.id), eq(notifications.type, 'chat.assigned')));
    expect(assigned).toHaveLength(1);
    expect(assigned[0]).toMatchObject({ title: 'Conversa encaminhada para você', body: 'Ana encaminhou a conversa com Mariana Costa.', url: `/painel/mensagens/${conversationId}` });

    t.push.reset();
    await patientSend(t, w.patient, 'Outra dúvida, doutor.');
    await t.jobs.drain();
    expect(t.push.sent.map((p) => p.userIds)).toEqual([[w.doctor.id]]);

    // A disabled assignee falls back to the roles.
    await t.db.update(users).set({ status: 'disabled' }).where(eq(users.id, w.doctor.id));
    t.push.reset();
    await patientSend(t, w.patient, 'Alguém?');
    await t.jobs.drain();
    expect(t.push.sent[0]!.userIds.sort()).toEqual([w.admin.id, w.staff.id].sort());

    // Custom notifyRoles.
    await t.core.modules.updateSettings(w.tenant.id, 'chat', { notifyRoles: ['doctor'] });
    await t.db.update(users).set({ status: 'active' }).where(eq(users.id, w.doctor.id));
    await t.app.inject({ method: 'POST', url: `${BASE}/conversations/${conversationId}/assign`, headers: await t.login(w.staff), payload: { userId: null } });
    t.push.reset();
    await patientSend(t, w.patient, 'Oi?');
    await t.jobs.drain();
    expect(t.push.sent[0]!.userIds).toEqual([w.doctor.id]);
  });

  it('assign validates the assignee, is audited, broadcast to staff and needs chat.assign', async () => {
    const w = await chatWorld(t);
    const other = await chatWorld(t);
    const { conversationId } = await startConversation(t, w.patient);
    const headers = await t.login(w.staff);
    for (const userId of [w.otherPatient.id, other.doctor.id, crypto.randomUUID()]) {
      const res = await t.app.inject({ method: 'POST', url: `${BASE}/conversations/${conversationId}/assign`, headers, payload: { userId } });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('INVALID_ASSIGNEE');
    }
    const bad = await t.app.inject({ method: 'POST', url: `${BASE}/conversations/${conversationId}/assign`, headers, payload: { userId: 'x' } });
    expect(bad.statusCode).toBe(400);

    t.realtime.reset();
    const ok = await t.app.inject({ method: 'POST', url: `${BASE}/conversations/${conversationId}/assign`, headers, payload: { userId: w.doctor.id } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().assignedTo).toEqual({ id: w.doctor.id, name: 'Dr. Samir Fádels', jobTitle: 'Cirurgião plástico', role: 'doctor' });
    const event = t.realtime.to(rooms.staff(w.tenant.id), CHAT_SOCKET_EVENTS.conversation);
    expect(event).toHaveLength(1);
    expect(event[0]!.payload).toMatchObject({ change: 'assigned', conversation: { id: conversationId } });
    expect(t.realtime.to(rooms.user(w.tenant.id, w.patient.id), CHAT_SOCKET_EVENTS.conversation)).toHaveLength(0);

    const unassign = await t.app.inject({ method: 'POST', url: `${BASE}/conversations/${conversationId}/assign`, headers, payload: { userId: null } });
    expect(unassign.json().assignedTo).toBeNull();
    const audits = await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'chat.conversation.assign'));
    expect(audits.map((a) => a.metadata)).toEqual([
      { patientId: w.patient.id, from: null, to: w.doctor.id },
      { patientId: w.patient.id, from: w.doctor.id, to: null },
    ]);
  });

  it('close/reopen; a patient message reopens a closed conversation', async () => {
    const w = await chatWorld(t);
    const { conversationId } = await startConversation(t, w.patient);
    const headers = await t.login(w.staff);
    const closed = await t.app.inject({ method: 'POST', url: `${BASE}/conversations/${conversationId}/close`, headers });
    expect(closed.statusCode).toBe(200);
    expect(closed.json()).toMatchObject({ status: 'closed', awaitingReply: false });
    const stats = await t.app.inject({ method: 'GET', url: `${BASE}/stats`, headers });
    expect(stats.json().awaitingReply).toBe(0);
    const reopened = await t.app.inject({ method: 'POST', url: `${BASE}/conversations/${conversationId}/reopen`, headers });
    expect(reopened.json().status).toBe('open');
    await t.app.inject({ method: 'POST', url: `${BASE}/conversations/${conversationId}/close`, headers });
    await patientSend(t, w.patient, 'Mais uma dúvida');
    const [row] = await t.db.select().from(chatConversations).where(eq(chatConversations.id, conversationId));
    expect(row).toMatchObject({ status: 'open', closedAt: null });
    const audits = await t.db.select().from(auditLogs).where(eq(auditLogs.tenantId, w.tenant.id));
    expect(audits.filter((a) => a.action.startsWith('chat.conversation.')).map((a) => a.action)).toEqual([
      'chat.conversation.close',
      'chat.conversation.reopen',
      'chat.conversation.close',
    ]);
  });

  it('GET /patients/:patientId/conversation opens (or creates) the conversation of a clinic patient', async () => {
    const w = await chatWorld(t);
    const other = await chatWorld(t);
    const headers = await t.login(w.staff);
    const res = await t.app.inject({ method: 'GET', url: `${BASE}/patients/${w.patient.id}/conversation`, headers });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ patient: { id: w.patient.id, name: 'Mariana Costa' }, lastMessageAt: null, status: 'open' });
    const again = await t.app.inject({ method: 'GET', url: `${BASE}/patients/${w.patient.id}/conversation`, headers });
    expect(again.json().id).toBe(res.json().id);
    // Staff starts the conversation.
    expect((await staffSend(t, w.staff, res.json().id, 'Olá, Mariana!')).statusCode).toBe(201);
    for (const id of [w.staff.id, other.patient.id, crypto.randomUUID()]) {
      expect((await t.app.inject({ method: 'GET', url: `${BASE}/patients/${id}/conversation`, headers })).statusCode).toBe(404);
    }
  });

  it('unread count and stats (awaiting by channel, mine)', async () => {
    const w = await chatWorld(t);
    const a = await startConversation(t, w.patient, 'oi');
    await patientSend(t, w.patient, 'tudo bem?');
    const b = await startConversation(t, w.otherPatient, 'olá');
    const headers = await t.login(w.doctor);
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/unread-count`, headers })).json()).toEqual({ count: 3, conversations: 2 });
    await t.app.inject({ method: 'POST', url: `${BASE}/conversations/${b.conversationId}/assign`, headers, payload: { userId: w.doctor.id } });
    let stats = (await t.app.inject({ method: 'GET', url: `${BASE}/stats`, headers })).json();
    expect(stats).toEqual({ awaitingReply: 2, byChannel: { app: 2, whatsapp: 0 }, unreadConversations: 2, unreadMessages: 3, openConversations: 2, mine: 1 });

    // An auto reply (system) does not count as an answer.
    await t.core.modules.updateSettings(w.tenant.id, 'chat', { businessHours: { sun: [], mon: [], tue: [], wed: [], thu: [], fri: [], sat: [] } });
    await t.jobs.drain();
    stats = (await t.app.inject({ method: 'GET', url: `${BASE}/stats`, headers })).json();
    expect(stats.awaitingReply).toBe(2);

    await staffSend(t, w.staff, a.conversationId, 'Tudo ótimo!');
    stats = (await t.app.inject({ method: 'GET', url: `${BASE}/stats`, headers })).json();
    expect(stats).toMatchObject({ awaitingReply: 1, unreadConversations: 1, unreadMessages: 1, mine: 1 });
  });

  it('staff deletes own messages only; cannot message a disabled patient', async () => {
    const w = await chatWorld(t);
    const { conversationId, message } = await startConversation(t, w.patient);
    const mine = (await staffSend(t, w.staff, conversationId, 'Mensagem enviada por engano')).json() as ChatMessage;
    const headers = await t.login(w.staff);
    expect((await t.app.inject({ method: 'DELETE', url: `${BASE}/conversations/${conversationId}/messages/${message.id}`, headers })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'DELETE', url: `${BASE}/conversations/${conversationId}/messages/${mine.id}`, headers: await t.login(w.doctor) })).statusCode).toBe(403);
    const del = await t.app.inject({ method: 'DELETE', url: `${BASE}/conversations/${conversationId}/messages/${mine.id}`, headers });
    expect(del.statusCode).toBe(200);
    const summary = (await t.app.inject({ method: 'GET', url: `${BASE}/conversations/${conversationId}`, headers })).json();
    expect(summary).toMatchObject({ lastMessagePreview: 'Mensagem apagada', awaitingReply: true });

    await t.db.update(users).set({ status: 'disabled' }).where(eq(users.id, w.patient.id));
    const blocked = await staffSend(t, w.staff, conversationId, 'Oi?');
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.code).toBe('PATIENT_DISABLED');
  });

  it('staff attachments must be uploaded for the conversation patient', async () => {
    const w = await chatWorld(t);
    const { conversationId } = await startConversation(t, w.patient);
    const noPatient = await uploadPdf(t, w.staff);
    const r1 = await staffSend(t, w.staff, conversationId, { body: 'Segue o guia', fileIds: [noPatient] });
    expect(r1.json().error.code).toBe('INVALID_ATTACHMENT');
    const fileId = await uploadPdf(t, w.staff, { patientId: w.patient.id });
    const r2 = await staffSend(t, w.staff, conversationId, { body: 'Segue o guia', fileIds: [fileId] });
    expect(r2.statusCode).toBe(201);
    // The patient can download it.
    expect((await t.app.inject({ method: 'GET', url: `/api/files/${fileId}`, headers: await t.login(w.patient) })).statusCode).toBe(200);
  });

  it('isolates tenants: other clinics never see or touch the conversation', async () => {
    const w = await chatWorld(t);
    const other = await chatWorld(t);
    const { conversationId } = await startConversation(t, w.patient, 'segredo');
    await startConversation(t, other.patient, 'da outra clínica');
    const headers = await t.login(other.admin);
    expect((await list(other.admin)).items.map((i) => i.patient.id)).toEqual([other.patient.id]);
    for (const [method, url, payload] of [
      ['GET', `${BASE}/conversations/${conversationId}`, undefined],
      ['GET', `${BASE}/conversations/${conversationId}/messages`, undefined],
      ['POST', `${BASE}/conversations/${conversationId}/messages`, { body: 'x' }],
      ['POST', `${BASE}/conversations/${conversationId}/read`, undefined],
      ['POST', `${BASE}/conversations/${conversationId}/assign`, { userId: null }],
      ['POST', `${BASE}/conversations/${conversationId}/close`, undefined],
    ] as const) {
      const res = await t.app.inject({ method, url, headers, ...(payload ? { payload } : {}) });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/unread-count`, headers })).json()).toEqual({ count: 1, conversations: 1 });
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/stats`, headers })).json().awaitingReply).toBe(1);
    // A session of clinic A used on clinic B's host is rejected.
    const crossHost = { ...(await t.login(w.staff)), host: other.tenant.host };
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/conversations`, headers: crossHost })).statusCode).toBe(401);
    // Realtime of clinic A went only to clinic A rooms.
    expect(t.realtime.emitted.filter((e) => e.room.includes(other.tenant.id) && (e.payload as { conversationId?: string })?.conversationId === conversationId)).toEqual([]);
  });

  it('module disabled → 403 MODULE_DISABLED for staff routes', async () => {
    const w = await chatWorld(t);
    await t.factory.disableModule(w.tenant.id, 'chat');
    const res = await t.app.inject({ method: 'GET', url: `${BASE}/conversations`, headers: await t.login(w.staff) });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('MODULE_DISABLED');
  });
});

// ------------------------------------------------------------------------------------------------
// Journey interplay (fake provider)

describe('chat — journey subtitle (fake journey service)', () => {
  let t: TestApp;
  let behaviour: 'ok' | 'throw' = 'ok';
  const calls: string[][] = [];

  const fakeJourney = defineModule({
    key: 'journey',
    settingsSchema: z.object({}).default({}),
    onReady: async (ctx) => {
      const summary = (patientId: string): JourneyPatientSummary => ({
        caseId: crypto.randomUUID(),
        procedureName: 'Mastopexia com prótese',
        surgeonId: null,
        surgeonName: 'Dr. Samir Fádels',
        surgeryAt: null,
        admissionTime: null,
        location: null,
        status: 'pre_op',
        phaseLabel: 'Pré · exames pendentes',
        phaseTone: 'accent',
        pendingLabel: 'Hemograma e coagulograma',
        nextStep: null,
        ...(patientId ? {} : {}),
      });
      const service: JourneyService = {
        async getPatientSummary(_tenantId, patientId) {
          return summary(patientId);
        },
        async getPatientSummaries(_tenantId, patientIds) {
          calls.push(patientIds);
          if (behaviour === 'throw') throw new Error('journey down');
          return new Map(patientIds.slice(0, 1).map((id) => [id, summary(id)]));
        },
        async caseBelongsToPatient() {
          return false;
        },
      };
      ctx.services.provide('journey', service);
    },
  });

  beforeAll(async () => {
    t = await buildTestApp({ modules: [fakeJourney, chatModule] });
  });
  afterAll(async () => {
    await t.close();
  });

  it('shows “procedure · surgeon” only when journey is enabled for the tenant, in one batch call', async () => {
    const w = await chatWorld(t, { modules: ['journey'] });
    const a = await startConversation(t, w.patient);
    await startConversation(t, w.otherPatient);
    calls.length = 0;
    const res = await t.app.inject({ method: 'GET', url: `${BASE}/conversations`, headers: await t.login(w.staff) });
    const items = res.json().items as ChatConversationSummary[];
    expect(calls).toHaveLength(1);
    expect(calls[0]!.sort()).toEqual([w.patient.id, w.otherPatient.id].sort());
    expect(items.filter((i) => i.subtitle === 'Mastopexia com prótese · Dr. Samir')).toHaveLength(1);
    const detail = await t.app.inject({ method: 'GET', url: `${BASE}/conversations/${a.conversationId}`, headers: await t.login(w.staff) });
    expect(detail.json().subtitle).toBe('Mastopexia com prótese · Dr. Samir');

    await t.factory.disableModule(w.tenant.id, 'journey');
    calls.length = 0;
    const off = await t.app.inject({ method: 'GET', url: `${BASE}/conversations`, headers: await t.login(w.staff) });
    expect(off.json().items.every((i: ChatConversationSummary) => i.subtitle === null)).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('a failing journey service never breaks the inbox', async () => {
    const w = await chatWorld(t, { modules: ['journey'] });
    await startConversation(t, w.patient);
    behaviour = 'throw';
    try {
      const res = await t.app.inject({ method: 'GET', url: `${BASE}/conversations`, headers: await t.login(w.staff) });
      expect(res.statusCode).toBe(200);
      expect(res.json().items[0].subtitle).toBeNull();
    } finally {
      behaviour = 'ok';
    }
  });
});
