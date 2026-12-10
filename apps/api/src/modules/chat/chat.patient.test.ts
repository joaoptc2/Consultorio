import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CHAT_SOCKET_EVENTS, type ChatMessage, type ChatMessageEvent, NOTIFICATION_READ_SOCKET_EVENT } from '@jornada/shared';
import { notifications } from '../../core/db/schema.js';
import { rooms } from '../../core/realtime/types.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { chatConversations, chatMessages } from './schema.js';
import { BASE, chatWorld, patientSend, staffSend, startConversation, uploadPdf } from './test-utils.js';

describe('chat — patient API', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it('GET /me/conversation creates the conversation once and resolves the team identity', async () => {
    const w = await chatWorld(t, { settings: { whatsappNotice: 'Os avisos também chegam no seu WhatsApp.' } });
    const headers = await t.login(w.patient);
    const first = await t.app.inject({ method: 'GET', url: `${BASE}/me/conversation`, headers });
    expect(first.statusCode).toBe(200);
    const body = first.json();
    expect(body).toMatchObject({
      status: 'open',
      channel: 'app',
      team: { name: 'Equipe Fadel Clinic', initials: 'FC', hoursLabel: 'Seg a sex, 8h às 18h', isOpenNow: expect.any(Boolean) },
      whatsappNotice: 'Os avisos também chegam no seu WhatsApp.',
      allowAttachments: true,
      unreadCount: 0,
      lastMessageAt: null,
    });
    const second = await t.app.inject({ method: 'GET', url: `${BASE}/me/conversation`, headers });
    expect(second.json().id).toBe(body.id);
    const rows = await t.db.select().from(chatConversations).where(eq(chatConversations.tenantId, w.tenant.id));
    expect(rows).toHaveLength(1);
  });

  it('uses the configured team name, initials and hours label', async () => {
    const w = await chatWorld(t, { settings: { teamName: 'Equipe Fadel', teamInitials: 'fc', businessHoursLabel: 'Seg a sex, 8h às 18h (exceto feriados)' } });
    const res = await t.app.inject({ method: 'GET', url: `${BASE}/me/conversation`, headers: await t.login(w.patient) });
    expect(res.json().team).toMatchObject({ name: 'Equipe Fadel', initials: 'FC', hoursLabel: 'Seg a sex, 8h às 18h (exceto feriados)' });
  });

  it('POST /me/messages stores the message, broadcasts it and enqueues notifications + auto reply', async () => {
    const w = await chatWorld(t);
    const events: unknown[] = [];
    const off = t.core.events.on('chat.message.created', (p) => {
      events.push(p);
    });
    try {
      const res = await patientSend(t, w.patient, { body: '  Bom dia!\r\nFaço o hemograma amanhã.  ', clientId: 'local-1' });
      expect(res.statusCode).toBe(201);
      const msg = res.json() as ChatMessage;
      expect(msg).toMatchObject({
        senderType: 'patient',
        senderLabel: 'Mariana',
        senderShortName: 'Mariana',
        body: 'Bom dia!\nFaço o hemograma amanhã.',
        kind: 'message',
        channel: 'app',
        attachments: [],
        clientId: 'local-1',
        deletedAt: null,
        sender: { id: w.patient.id, name: 'Mariana Costa', role: 'patient' },
      });

      // Patient room: only the message. Staff room: + inbox row.
      const toPatient = t.realtime.to(rooms.user(w.tenant.id, w.patient.id), CHAT_SOCKET_EVENTS.message);
      expect(toPatient).toHaveLength(1);
      const patientPayload = toPatient[0]!.payload as ChatMessageEvent;
      expect(patientPayload.message.id).toBe(msg.id);
      expect(patientPayload.conversation).toBeUndefined();
      const toStaff = t.realtime.to(rooms.staff(w.tenant.id), CHAT_SOCKET_EVENTS.message);
      expect(toStaff).toHaveLength(1);
      expect((toStaff[0]!.payload as ChatMessageEvent).conversation).toMatchObject({
        id: msg.conversationId,
        unreadCount: 1,
        awaitingReply: true,
        lastMessagePreview: 'Bom dia! Faço o hemograma amanhã.',
        lastMessageSenderType: 'patient',
      });
      // No other patient's room got anything.
      expect(t.realtime.to(rooms.user(w.tenant.id, w.otherPatient.id))).toHaveLength(0);

      expect(events).toEqual([
        { tenantId: w.tenant.id, conversationId: msg.conversationId, messageId: msg.id, patientId: w.patient.id, senderType: 'patient' },
      ]);
      expect(t.jobs.pending('chat.notify')).toHaveLength(1);
      expect(t.jobs.pending('chat.auto-reply')).toHaveLength(1);
    } finally {
      off();
    }
  });

  it('resending the same clientId is idempotent (200, same message, no new side effects)', async () => {
    const w = await chatWorld(t);
    const a = await patientSend(t, w.patient, { body: 'Oi', clientId: 'abc_123' });
    const b = await patientSend(t, w.patient, { body: 'Oi', clientId: 'abc_123' });
    expect(a.statusCode).toBe(201);
    expect(b.statusCode).toBe(200);
    expect(b.json().id).toBe(a.json().id);
    const rows = await t.db.select().from(chatMessages).where(eq(chatMessages.tenantId, w.tenant.id));
    expect(rows).toHaveLength(1);
    expect(t.jobs.pending('chat.notify')).toHaveLength(1);
  });

  it('validates the body (empty, too long, bad clientId, too many files)', async () => {
    const w = await chatWorld(t);
    const empty = await patientSend(t, w.patient, { body: '   ' });
    expect(empty.statusCode).toBe(400);
    expect(empty.json().error.code).toBe('VALIDATION_ERROR');
    expect(empty.json().error.details[0].path).toBe('body.body');
    const long = await patientSend(t, w.patient, { body: 'a'.repeat(4001) });
    expect(long.statusCode).toBe(400);
    const okLong = await patientSend(t, w.patient, { body: `${'a'.repeat(4000)}   ` });
    expect(okLong.statusCode).toBe(201);
    const badClient = await patientSend(t, w.patient, { body: 'oi', clientId: 'tem espaço' });
    expect(badClient.statusCode).toBe(400);
    const many = await patientSend(t, w.patient, { body: 'oi', fileIds: Array.from({ length: 11 }, () => crypto.randomUUID()) });
    expect(many.statusCode).toBe(400);
    const control = await patientSend(t, w.patient, { body: '\u0000\u0007' });
    expect(control.statusCode).toBe(400);
  });

  it('paginates messages with a cursor (newest page first, chronological inside a page)', async () => {
    const w = await chatWorld(t);
    const { conversationId } = await startConversation(t, w.patient, 'm1');
    for (let i = 2; i <= 25; i++) {
      const res = i % 2 === 0 ? await staffSend(t, w.staff, conversationId, `m${i}`) : await patientSend(t, w.patient, `m${i}`);
      expect(res.statusCode).toBe(201);
    }
    const headers = await t.login(w.patient);
    const first = await t.app.inject({ method: 'GET', url: `${BASE}/me/messages?limit=10`, headers });
    expect(first.statusCode).toBe(200);
    expect(first.json().items.map((m: ChatMessage) => m.body)).toEqual(Array.from({ length: 10 }, (_, i) => `m${16 + i}`));
    const seen: string[] = first.json().items.map((m: ChatMessage) => m.body);
    let cursor = first.json().nextCursor as string | null;
    while (cursor) {
      const page = await t.app.inject({ method: 'GET', url: `${BASE}/me/messages?limit=10&before=${encodeURIComponent(cursor)}`, headers });
      seen.unshift(...page.json().items.map((m: ChatMessage) => m.body));
      cursor = page.json().nextCursor;
    }
    expect(seen).toEqual(Array.from({ length: 25 }, (_, i) => `m${i + 1}`));
    const staffLabel = first.json().items.find((m: ChatMessage) => m.senderType === 'staff');
    expect(staffLabel).toMatchObject({ senderLabel: 'Ana · Atendimento', senderShortName: 'Ana' });

    const bad = await t.app.inject({ method: 'GET', url: `${BASE}/me/messages?before=lixo`, headers });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('VALIDATION_ERROR');
  });

  it('returns an empty page before the first message', async () => {
    const w = await chatWorld(t);
    const res = await t.app.inject({ method: 'GET', url: `${BASE}/me/messages`, headers: await t.login(w.patient) });
    expect(res.json()).toEqual({ items: [], nextCursor: null });
  });

  it('counts unread staff messages and marks them read (realtime + bell notifications cleared)', async () => {
    const w = await chatWorld(t);
    const { conversationId } = await startConversation(t, w.patient);
    await staffSend(t, w.staff, conversationId, 'Recebemos, obrigada!');
    await staffSend(t, w.doctor, conversationId, 'Mariana, lembre de suspender o anti-inflamatório.');
    await t.jobs.drain();
    const headers = await t.login(w.patient);
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/me/unread-count`, headers })).json()).toEqual({ count: 2 });
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/me/conversation`, headers })).json().unreadCount).toBe(2);
    const bell = await t.db.select().from(notifications).where(and(eq(notifications.userId, w.patient.id), eq(notifications.type, 'chat.message')));
    expect(bell).toHaveLength(2);
    t.realtime.reset();

    const read = await t.app.inject({ method: 'POST', url: `${BASE}/me/read`, headers });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toMatchObject({ ok: true, unreadCount: 0, readAt: expect.any(String) });
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/me/unread-count`, headers })).json()).toEqual({ count: 0 });

    const readEvents = t.realtime.to(rooms.staff(w.tenant.id), CHAT_SOCKET_EVENTS.read);
    expect(readEvents).toHaveLength(1);
    expect(readEvents[0]!.payload).toMatchObject({ conversationId, reader: 'patient', userId: null, patientId: w.patient.id });
    const bellAfter = await t.db.select().from(notifications).where(and(eq(notifications.userId, w.patient.id), eq(notifications.type, 'chat.message')));
    expect(bellAfter.every((n) => n.readAt !== null)).toBe(true);
    const notifRead = t.realtime.to(rooms.user(w.tenant.id, w.patient.id), NOTIFICATION_READ_SOCKET_EVENT);
    expect(notifRead).toHaveLength(1);
    expect(notifRead[0]!.payload).toMatchObject({ unreadCount: 0 });

    // Reading again changes nothing: no new events.
    t.realtime.reset();
    await t.app.inject({ method: 'POST', url: `${BASE}/me/read`, headers });
    expect(t.realtime.to(rooms.staff(w.tenant.id), CHAT_SOCKET_EVENTS.read)).toHaveLength(0);
  });

  it('a patient deletes only own messages, within the window', async () => {
    const w = await chatWorld(t);
    const { conversationId, message } = await startConversation(t, w.patient, 'mensagem errada');
    const staffMsg = (await staffSend(t, w.staff, conversationId, 'Oi!')).json() as ChatMessage;
    const headers = await t.login(w.patient);

    const forbidden = await t.app.inject({ method: 'DELETE', url: `${BASE}/me/messages/${staffMsg.id}`, headers });
    expect(forbidden.statusCode).toBe(403);

    t.realtime.reset();
    const del = await t.app.inject({ method: 'DELETE', url: `${BASE}/me/messages/${message.id}`, headers });
    expect(del.statusCode).toBe(200);
    expect(del.json()).toMatchObject({ id: message.id, body: '', deletedAt: expect.any(String) });
    expect(t.realtime.to(rooms.staff(w.tenant.id), CHAT_SOCKET_EVENTS.messageUpdated)).toHaveLength(1);
    // The body is kept in the database (audit), hidden in the API.
    const [row] = await t.db.select().from(chatMessages).where(eq(chatMessages.id, message.id));
    expect(row!.body).toBe('mensagem errada');
    // Inbox: no patient message left → not awaiting.
    const [conv] = await t.db.select().from(chatConversations).where(eq(chatConversations.id, conversationId));
    expect(conv!.lastPatientMessageAt).toBeNull();

    const second = await patientSend(t, w.patient, 'outra');
    await t.db.update(chatMessages).set({ createdAt: new Date(Date.now() - 25 * 3_600_000) }).where(eq(chatMessages.id, second.json().id));
    const expired = await t.app.inject({ method: 'DELETE', url: `${BASE}/me/messages/${second.json().id}`, headers });
    expect(expired.statusCode).toBe(409);
    expect(expired.json().error.code).toBe('DELETE_WINDOW_EXPIRED');

    const audit = await t.app.inject({ method: 'GET', url: '/api/admin/audit-logs?action=chat.message.delete', headers: await t.login(w.admin) });
    expect(audit.json().items).toHaveLength(1);
  });

  it('attachments: own chat uploads only, once, and only when allowed', async () => {
    const w = await chatWorld(t);
    const fileId = await uploadPdf(t, w.patient);
    const res = await patientSend(t, w.patient, { body: '', fileIds: [fileId] });
    expect(res.statusCode).toBe(201);
    expect(res.json().attachments).toEqual([{ id: fileId, name: 'exame.pdf', mime: 'application/pdf', size: expect.any(Number), url: `/api/files/${fileId}` }]);
    // Staff can open it; the conversation preview says "Anexo".
    const file = await t.app.inject({ method: 'GET', url: `/api/files/${fileId}`, headers: await t.login(w.staff) });
    expect(file.statusCode).toBe(200);
    const [conv] = await t.db.select().from(chatConversations).where(eq(chatConversations.patientId, w.patient.id));
    expect(conv!.lastMessagePreview).toBe('Anexo');

    const reuse = await patientSend(t, w.patient, { body: 'de novo', fileIds: [fileId] });
    expect(reuse.statusCode).toBe(409);
    expect(reuse.json().error.code).toBe('ATTACHMENT_IN_USE');

    const othersFile = await uploadPdf(t, w.otherPatient);
    const stolen = await patientSend(t, w.patient, { body: 'x', fileIds: [othersFile] });
    expect(stolen.statusCode).toBe(400);
    expect(stolen.json().error.code).toBe('INVALID_ATTACHMENT');

    const wrongPurpose = await uploadPdf(t, w.patient, { purpose: 'core.document' });
    expect((await patientSend(t, w.patient, { body: 'x', fileIds: [wrongPurpose] })).json().error.code).toBe('INVALID_ATTACHMENT');
    expect((await patientSend(t, w.patient, { body: 'x', fileIds: [crypto.randomUUID()] })).json().error.code).toBe('INVALID_ATTACHMENT');

    await t.core.modules.updateSettings(w.tenant.id, 'chat', { allowAttachments: false });
    const another = await uploadPdf(t, w.patient);
    const disabled = await patientSend(t, w.patient, { body: 'x', fileIds: [another] });
    expect(disabled.statusCode).toBe(403);
    expect(disabled.json().error.code).toBe('ATTACHMENTS_DISABLED');
  });

  it('patients cannot use staff or admin endpoints', async () => {
    const w = await chatWorld(t);
    const { conversationId } = await startConversation(t, w.otherPatient);
    const headers = await t.login(w.patient);
    for (const [method, url] of [
      ['GET', `${BASE}/conversations`],
      ['GET', `${BASE}/conversations/${conversationId}`],
      ['GET', `${BASE}/conversations/${conversationId}/messages`],
      ['POST', `${BASE}/conversations/${conversationId}/messages`],
      ['POST', `${BASE}/conversations/${conversationId}/read`],
      ['POST', `${BASE}/conversations/${conversationId}/assign`],
      ['POST', `${BASE}/conversations/${conversationId}/close`],
      ['GET', `${BASE}/patients/${w.otherPatient.id}/conversation`],
      ['GET', `${BASE}/unread-count`],
      ['GET', `${BASE}/stats`],
      ['GET', `${BASE}/quick-replies`],
      ['POST', `${BASE}/quick-replies`],
    ] as const) {
      const res = await t.app.inject({ method, url, headers, ...(method === 'POST' ? { payload: { body: 'x', userId: null, title: 'a' } } : {}) });
      expect(res.statusCode, `${method} ${url}`).toBe(403);
    }
    // Their own messages endpoint never exposes the other conversation.
    const own = await t.app.inject({ method: 'GET', url: `${BASE}/me/messages`, headers });
    expect(own.json().items).toEqual([]);
  });

  it('staff cannot use patient endpoints', async () => {
    const w = await chatWorld(t);
    const headers = await t.login(w.staff);
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/me/conversation`, headers })).statusCode).toBe(403);
    expect((await t.app.inject({ method: 'POST', url: `${BASE}/me/messages`, headers, payload: { body: 'x' } })).statusCode).toBe(403);
  });

  it('requires a session, the module enabled and the CSRF header', async () => {
    const w = await chatWorld(t);
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/me/conversation`, headers: { host: w.tenant.host } })).statusCode).toBe(401);
    const headers = await t.login(w.patient);
    const noCsrf = { cookie: headers.cookie!, host: headers.host! };
    expect((await t.app.inject({ method: 'POST', url: `${BASE}/me/messages`, headers: noCsrf, payload: { body: 'x' } })).statusCode).toBe(403);
    await t.factory.disableModule(w.tenant.id, 'chat');
    const disabled = await t.app.inject({ method: 'GET', url: `${BASE}/me/conversation`, headers });
    expect(disabled.statusCode).toBe(403);
    expect(disabled.json().error.code).toBe('MODULE_DISABLED');
  });
});
