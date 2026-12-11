import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WHATSAPP_SOCKET_EVENTS } from '@jornada/shared';
import { auditLogs, files, notifications, users } from '../../core/db/schema.js';
import type { DomainEvents } from '../../core/events/types.js';
import { chatMessageFiles } from '../chat/schema.js';
import { isOptOutKeyword, normalizeKeyword } from './consent.js';
import { parseInboundMessage } from './inbound.js';
import { whatsappContacts, whatsappMessages, whatsappOptIns, whatsappUnmatched } from './schema.js';
import { BASE, type WaTestApp, buildWaApp, contactOf, conversationOf, messagesOf, receive, waWorld } from './test-utils.js';

// Smallest valid JPEG/PNG-ish payloads are sniffed by magic numbers: use a real 1x1 PNG.
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

describe('whatsapp — inbound (matching, unmatched queue, media, buttons, opt-out)', () => {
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

  it('parses message types tolerantly (text, caption, location, contacts, reaction, interactive, button, unknown)', () => {
    const contacts = [{ profile: { name: 'Carla' }, wa_id: '5511991110003', user_id: 'BR.abc' }];
    const base = { from: '5511991110003', id: 'wamid.1', timestamp: '1765000000' };
    expect(parseInboundMessage({ ...base, type: 'text', text: { body: 'Oi' } }, contacts)).toMatchObject({ body: 'Oi', text: 'Oi', bsuid: 'BR.abc', profileName: 'Carla' });
    expect(parseInboundMessage({ ...base, type: 'image', image: { id: 'm1', mime_type: 'image/jpeg', caption: 'Foto' } }, contacts)).toMatchObject({
      body: 'Foto',
      media: { id: 'm1', mime: 'image/jpeg' },
    });
    expect(parseInboundMessage({ ...base, type: 'location', location: { latitude: -23.5, longitude: -46.6, name: 'Casa' } }, contacts)!.body).toBe('[Localização] Casa (-23.5, -46.6)');
    expect(parseInboundMessage({ ...base, type: 'contacts', contacts: [{ name: { formatted_name: 'Maria' }, phones: [{ phone: '+55 11 9999-0000' }] }] }, contacts)!.body).toContain('Maria: +55 11 9999-0000');
    expect(parseInboundMessage({ ...base, type: 'reaction', reaction: { message_id: 'x', emoji: '👍' } }, contacts)!.body).toBe('[Reação: 👍]');
    expect(parseInboundMessage({ ...base, type: 'reaction', reaction: { message_id: 'x', emoji: '' } }, contacts)!.skip).toBe(true);
    expect(parseInboundMessage({ ...base, type: 'interactive', interactive: { type: 'button_reply', button_reply: { id: 'agenda.confirm:1', title: 'Confirmar' } } }, contacts)).toMatchObject({
      body: 'Confirmar',
      buttonPayload: 'agenda.confirm:1',
    });
    expect(parseInboundMessage({ ...base, type: 'button', button: { payload: 'agenda.reschedule:1', text: 'Preciso remarcar' } }, contacts)).toMatchObject({
      body: 'Preciso remarcar',
      buttonPayload: 'agenda.reschedule:1',
    });
    expect(parseInboundMessage({ ...base, type: 'unsupported', errors: [{ code: 131051 }] }, contacts)!.body).toBe('[mensagem não suportada]');
    expect(parseInboundMessage({ ...base, type: 'futuro', futuro: {} }, contacts)!.body).toBe('[mensagem não suportada]');
    expect(parseInboundMessage({ type: 'text' }, contacts)).toBeNull();
    expect(parseInboundMessage({ ...base, timestamp: 'x', type: 'text', text: { body: 'a' } }, [])!.at).toBeInstanceOf(Date);
  });

  it('opt-out keywords: case/accents/punctuation-insensitive, whole message only', () => {
    expect(normalizeKeyword(' Párar!! ')).toBe('PARAR');
    expect(isOptOutKeyword('parar', ['PARAR'])).toBe(true);
    expect(isOptOutKeyword('Sair.', ['PARAR', 'SAIR'])).toBe(true);
    expect(isOptOutKeyword('quero parar de tomar o remédio', ['PARAR'])).toBe(false);
    expect(isOptOutKeyword('', ['PARAR'])).toBe(false);
  });

  it('matches the patient by phone WITHOUT the 9th digit (old 12-digit wa_id) and creates the contact; next messages use the contact', async () => {
    const w = await waWorld(t); // patient phone 11991110003 → +5511991110003
    await receive(t, w, { from: '551191110003', text: 'Oi, aqui é a Carla', profileName: 'Carla M' });
    const contact = await contactOf(t, w);
    expect(contact).toMatchObject({ waId: '551191110003', profileName: 'Carla M' });
    expect(contact!.lastInboundAt).not.toBeNull();
    const conv = await conversationOf(t, w);
    expect(conv!.channel).toBe('whatsapp');
    const msgs = await messagesOf(t, conv!.id);
    expect(msgs[0]).toMatchObject({ senderType: 'patient', body: 'Oi, aqui é a Carla', channel: 'whatsapp' });
    // Contact path (the patient's phone could even change): second message lands in the same conversation.
    await receive(t, w, { from: '551191110003', text: 'Segunda mensagem' });
    expect((await messagesOf(t, conv!.id)).filter((m) => m.senderType === 'patient')).toHaveLength(2);
    const contactEvents = t.realtime.emitted.filter((e) => e.event === WHATSAPP_SOCKET_EVENTS.contact);
    expect(contactEvents.length).toBeGreaterThan(0);
    expect(contactEvents.at(-1)!.payload).toMatchObject({ patientId: w.patient.id });
  });

  it('matches WITH the 9th digit when the record has 8 digits; disabled patients never match', async () => {
    const w = await waWorld(t, { patientPhone: '(11) 9111-0004' });
    await receive(t, w, { from: '5511991110004', text: 'Com nono dígito' });
    expect((await contactOf(t, w))?.waId).toBe('5511991110004');

    const w2 = await waWorld(t, { name: 'Clínica 2' });
    await t.factory.patient(w2.tenant, { name: 'Desativada', phone: '11991110099', status: 'disabled' });
    await receive(t, w2, { from: '5511991110099', text: 'Oi' });
    const [entry] = await t.db.select().from(whatsappUnmatched).where(eq(whatsappUnmatched.tenantId, w2.tenant.id));
    expect(entry).toMatchObject({ status: 'open', waId: '5511991110099', candidates: [] });
  });

  it('ambiguous number (two patients) → unmatched queue with candidates, team notified once, socket event; link replays the messages into the chat', async () => {
    const w = await waWorld(t);
    const sister = await t.factory.patient(w.tenant, { name: 'Irmã da Carla', phone: '11991110003' });
    await receive(t, w, { from: '5511991110003', text: 'Primeira', profileName: 'Carla' });
    await receive(t, w, { from: '5511991110003', text: 'Segunda', profileName: 'Carla' });
    const [entry] = await t.db.select().from(whatsappUnmatched).where(eq(whatsappUnmatched.tenantId, w.tenant.id));
    expect(entry).toMatchObject({ status: 'open', count: 2, preview: 'Segunda', profileName: 'Carla' });
    expect(new Set(entry!.candidates)).toEqual(new Set([w.patient.id, sister.id]));
    expect(await conversationOf(t, w)).toBeNull();
    const bells = await t.db.select().from(notifications).where(and(eq(notifications.tenantId, w.tenant.id), eq(notifications.type, 'whatsapp.unmatched')));
    expect(bells.map((b) => b.userId).sort()).toEqual([w.admin.id, w.staff.id].sort());
    const events = t.realtime.emitted.filter((e) => e.event === WHATSAPP_SOCKET_EVENTS.unmatched);
    expect(events.map((e) => (e.payload as { change: string }).change)).toEqual(['created', 'updated']);
    expect((events[1]!.payload as { openCount: number }).openCount).toBe(1);

    const headers = await t.login(w.staff);
    const list = await t.app.inject({ method: 'GET', url: `${BASE}/unmatched`, headers });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toMatchObject({ openCount: 1, items: [{ id: entry!.id, phoneE164: '+5511991110003', count: 2 }] });
    expect(list.json().items[0].candidates).toHaveLength(2);
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/unmatched/count`, headers })).json()).toEqual({ count: 1 });

    const link = await t.app.inject({ method: 'POST', url: `${BASE}/unmatched/${entry!.id}/link`, headers, payload: { patientId: w.patient.id } });
    expect(link.statusCode).toBe(200);
    expect(link.json()).toMatchObject({ replayed: 2, item: { status: 'linked', linkedPatient: { id: w.patient.id } } });
    const conv = await conversationOf(t, w);
    expect(conv!.id).toBe(link.json().conversationId);
    expect((await messagesOf(t, conv!.id)).map((m) => m.body)).toEqual(['Primeira', 'Segunda']);
    expect((await contactOf(t, w))?.waId).toBe('5511991110003');
    const stored = await t.db.select().from(whatsappMessages).where(eq(whatsappMessages.unmatchedId, entry!.id));
    expect(stored.every((m) => m.content === null && m.patientId === w.patient.id)).toBe(true);
    // Resolved: cannot be linked again; new messages go straight to the chat through the contact.
    const again = await t.app.inject({ method: 'POST', url: `${BASE}/unmatched/${entry!.id}/link`, headers, payload: { patientId: w.patient.id } });
    expect(again.statusCode).toBe(409);
    await receive(t, w, { from: '5511991110003', text: 'Terceira' });
    expect((await messagesOf(t, conv!.id)).map((m) => m.body)).toEqual(['Primeira', 'Segunda', 'Terceira']);
    const audits = await t.db.select().from(auditLogs).where(and(eq(auditLogs.tenantId, w.tenant.id), eq(auditLogs.action, 'whatsapp.unmatched.link')));
    expect(audits).toHaveLength(1);
  });

  it('unknown number: ignore closes the entry; policy "ignore" drops it; the auto reply goes once per entry', async () => {
    const w = await waWorld(t, { settings: { unknownContactAutoReply: 'Olá! Não encontramos seu cadastro. Responda com seu nome completo.' } });
    await receive(t, w, { from: '5521988887777', text: 'Quem fala?' });
    await receive(t, w, { from: '5521988887777', text: 'Alô?' });
    expect(t.fake.sent).toHaveLength(1);
    expect(t.fake.sent[0]).toMatchObject({ to: '5521988887777', payload: { type: 'text', text: { body: expect.stringContaining('Não encontramos') } } });
    const [entry] = await t.db.select().from(whatsappUnmatched).where(eq(whatsappUnmatched.tenantId, w.tenant.id));
    expect(entry!.autoRepliedAt).not.toBeNull();
    const headers = await t.login(w.staff);
    const ignore = await t.app.inject({ method: 'POST', url: `${BASE}/unmatched/${entry!.id}/ignore`, headers });
    expect(ignore.statusCode).toBe(200);
    expect(ignore.json().item.status).toBe('ignored');
    // A new message from the same number opens a new entry.
    await receive(t, w, { from: '5521988887777', text: 'De novo' });
    const open = await t.db.select().from(whatsappUnmatched).where(and(eq(whatsappUnmatched.tenantId, w.tenant.id), eq(whatsappUnmatched.status, 'open')));
    expect(open).toHaveLength(1);

    const w2 = await waWorld(t, { name: 'Clínica Ignora', settings: { unknownContactPolicy: 'ignore' } });
    await receive(t, w2, { from: '5521977776666', text: 'Oi' });
    expect(await t.db.select().from(whatsappUnmatched).where(eq(whatsappUnmatched.tenantId, w2.tenant.id))).toHaveLength(0);
    // Patients cannot see the queue.
    const patientRes = await t.app.inject({ method: 'GET', url: `${BASE}/unmatched`, headers: await t.login(w.patient) });
    expect(patientRes.statusCode).toBe(403);
  });

  it('media: downloaded with the Bearer token into a chat attachment of the patient (caption as body)', async () => {
    const w = await waWorld(t);
    t.fake.media.set('media-1', { data: PNG_1X1, mime: 'image/png' });
    await receive(t, w, { from: '5511991110003', type: 'image', extra: { image: { id: 'media-1', mime_type: 'image/png', caption: 'Meu curativo' } } });
    const conv = await conversationOf(t, w);
    const [msg] = await messagesOf(t, conv!.id);
    expect(msg!.body).toBe('Meu curativo');
    const links = await t.db.select().from(chatMessageFiles).where(eq(chatMessageFiles.messageId, msg!.id));
    expect(links).toHaveLength(1);
    const [file] = await t.db.select().from(files).where(eq(files.id, links[0]!.fileId));
    expect(file).toMatchObject({ purpose: 'chat.attachment', patientId: w.patient.id, uploadedBy: w.patient.id, mime: 'image/png' });
    expect(t.fake.calls.map((c) => c.method)).toEqual(['getMedia', 'downloadMedia']);
  });

  it('media with attachments disabled (or inboundMedia off) becomes a placeholder text instead of failing; expired media too', async () => {
    const w = await waWorld(t, { chatSettings: { allowAttachments: false } });
    t.fake.media.set('media-2', { data: PNG_1X1, mime: 'image/png' });
    await receive(t, w, { from: '5511991110003', type: 'image', extra: { image: { id: 'media-2', mime_type: 'image/png' } } });
    const conv = await conversationOf(t, w);
    expect((await messagesOf(t, conv!.id))[0]!.body).toBe('[mídia recebida pelo WhatsApp]');
    expect(t.fake.calls).toHaveLength(0);

    const w2 = await waWorld(t, { name: 'Clínica Mídia' });
    await receive(t, w2, { from: '5511991110003', type: 'audio', extra: { audio: { id: 'expirada', mime_type: 'audio/ogg; codecs=opus', voice: true } } });
    const conv2 = await conversationOf(t, w2);
    expect((await messagesOf(t, conv2!.id))[0]!.body).toBe('[mídia recebida pelo WhatsApp que não pôde ser salva]');
  });

  it('quick-reply buttons emit whatsapp.button.reply (payload owned by the agenda) and still show in the chat', async () => {
    const w = await waWorld(t);
    const replies: DomainEvents['whatsapp.button.reply'][] = [];
    const off = t.core.events.on('whatsapp.button.reply', (e) => {
      replies.push(e);
    });
    try {
      await receive(t, w, { from: '5511991110003', type: 'button', extra: { button: { payload: 'agenda.confirm:123', text: 'Confirmar presença' } } });
    } finally {
      off();
    }
    expect(replies).toEqual([{ tenantId: w.tenant.id, patientId: w.patient.id, payload: 'agenda.confirm:123', at: expect.any(String) }]);
    const conv = await conversationOf(t, w);
    expect((await messagesOf(t, conv!.id))[0]!.body).toBe('Confirmar presença');
  });

  it('opt-out keyword: records the opt-out and sends the confirmation (chat copy linked to the wamid); later staff text is blocked until she writes again', async () => {
    const w = await waWorld(t);
    await receive(t, w, { from: '5511991110003', text: 'PARAR' });
    const [optOut] = await t.db.select().from(whatsappOptIns).where(eq(whatsappOptIns.patientId, w.patient.id));
    expect(optOut).toMatchObject({ action: 'opt_out', source: 'whatsapp_keyword', phoneE164: '+5511991110003' });
    // LGPD accountability (§17): the revocation is audited like the app/staff ones.
    const audit = await t.db.select().from(auditLogs).where(and(eq(auditLogs.tenantId, w.tenant.id), eq(auditLogs.action, 'whatsapp.consent.revoke')));
    expect(audit).toHaveLength(1);
    expect(audit[0]).toMatchObject({ actorType: 'system', entity: 'user', entityId: w.patient.id, metadata: { patientId: w.patient.id, consentId: optOut!.id, source: 'whatsapp_keyword' } });
    expect(JSON.stringify(audit[0]!.metadata)).not.toContain('PARAR');
    expect(t.fake.sent).toHaveLength(1);
    expect(t.fake.sent[0]!.payload).toMatchObject({ type: 'text', text: { body: expect.stringContaining('não vai mais receber avisos da Fadel Clinic') } });
    const conv = await conversationOf(t, w);
    const msgs = await messagesOf(t, conv!.id);
    expect(msgs.map((m) => m.senderType)).toEqual(['patient', 'system']);
    expect(msgs[1]).toMatchObject({ channel: 'whatsapp', externalId: t.fake.sent[0]!.wamid, deliveryStatus: 'sent' });

    const status = await t.app.inject({ method: 'GET', url: `${BASE}/patients/${w.patient.id}`, headers: await t.login(w.staff) });
    expect(status.json()).toMatchObject({ consent: { state: 'opted_out' }, freeTextBlockedReason: 'opted_out', templateBlockedReason: 'consent_required' });
    // She writes again: free text in the window is allowed again (templates still need a new opt-in).
    await new Promise((r) => setTimeout(r, 1100));
    await receive(t, w, { from: '5511991110003', text: 'Mudei de ideia, pode responder?' });
    const after = await t.app.inject({ method: 'GET', url: `${BASE}/patients/${w.patient.id}`, headers: await t.login(w.staff) });
    expect(after.json()).toMatchObject({ freeTextBlockedReason: null, templateBlockedReason: 'consent_required', window: { open: true } });
  });

  it('a stale contact of another patient does not hijack a number that now matches someone else', async () => {
    const w = await waWorld(t);
    const old = await t.factory.patient(w.tenant, { name: 'Antiga', phone: '11999990000' });
    await t.db.insert(whatsappContacts).values({ tenantId: w.tenant.id, patientId: old.id, waId: '5511991110003' });
    await t.db.update(users).set({ status: 'disabled' }).where(eq(users.id, old.id));
    await receive(t, w, { from: '5511991110003', text: 'Oi' });
    expect((await contactOf(t, w))?.waId).toBe('5511991110003');
    expect(await contactOf(t, w, old.id)).toBeNull();
  });
});
