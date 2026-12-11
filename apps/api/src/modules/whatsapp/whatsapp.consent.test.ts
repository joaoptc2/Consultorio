import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WHATSAPP_ERROR_CODES } from '@jornada/shared';
import { sha256 } from '../../core/crypto/index.js';
import { auditLogs, patientProfiles, users } from '../../core/db/schema.js';
import { anonymizePatient, buildPatientExport } from '../../core/privacy/data.js';
import { runRetention } from '../../core/privacy/retention.js';
import { whatsappContacts, whatsappMessages, whatsappOptIns, whatsappTemplates, whatsappUnmatched } from './schema.js';
import { BASE, type WaTestApp, type WaWorld, buildWaApp, chatMessage, contactOf, conversationOf, messagesOf, openWindow, receive, waWorld } from './test-utils.js';

const XRW = { 'x-requested-with': 'jornada' };

async function staffConsent(t: WaTestApp, w: WaWorld, payload: Record<string, unknown> = { action: 'opt_in', method: 'verbal', note: 'Autorizou na consulta' }) {
  return t.app.inject({ method: 'POST', url: `${BASE}/patients/${w.patient.id}/consent`, headers: await t.login(w.staff), payload });
}

async function optIns(t: WaTestApp, w: WaWorld) {
  return t.db.select().from(whatsappOptIns).where(eq(whatsappOptIns.patientId, w.patient.id)).orderBy(whatsappOptIns.createdAt);
}

describe('whatsapp — consent, templates, reminders, invite, phone change, privacy, bootstrap', () => {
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

  it('patient consent (Conta): versioned text, opt-in/opt-out idempotent, version check, needs a phone', async () => {
    const w = await waWorld(t);
    const headers = await t.login(w.patient);
    const get = await t.app.inject({ method: 'GET', url: `${BASE}/me/consent`, headers });
    expect(get.statusCode).toBe(200);
    const body = get.json();
    expect(body).toMatchObject({ available: true, displayPhone: '+55 11 4000-0000', hasPhone: true, consent: { state: 'none' } });
    expect(body.text.text).toContain('Fadel Clinic');
    expect(body.text.text).toContain('PARAR');
    expect(body.text.sha256).toBe(sha256(body.text.text));

    const stale = await t.app.inject({ method: 'PUT', url: `${BASE}/me/consent`, headers, payload: { optIn: true, textVersion: body.text.version, textSha256: 'a'.repeat(64) } });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe(WHATSAPP_ERROR_CODES.consentVersionChanged);

    const on = await t.app.inject({ method: 'PUT', url: `${BASE}/me/consent`, headers: { ...headers, 'user-agent': 'Safari iOS' }, payload: { optIn: true, textVersion: body.text.version, textSha256: body.text.sha256 } });
    expect(on.statusCode).toBe(200);
    expect(on.json().consent).toMatchObject({ state: 'opted_in', source: 'app', phoneE164: '+5511991110003' });
    await t.app.inject({ method: 'PUT', url: `${BASE}/me/consent`, headers, payload: { optIn: true } });
    const rows = await optIns(t, w);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ action: 'opt_in', source: 'app', phoneE164: '+5511991110003', textVersion: body.text.version, textSha256: body.text.sha256, userAgent: 'Safari iOS' });
    expect(rows[0]!.ip).toBeTruthy();

    const off = await t.app.inject({ method: 'PUT', url: `${BASE}/me/consent`, headers, payload: { optIn: false } });
    expect(off.json().consent.state).toBe('opted_out');
    const both = await optIns(t, w);
    expect(both).toHaveLength(2);
    // LGPD accountability (§17): the patient's own decisions are audited too (once per record, not per repeat).
    const audit = await t.db.select().from(auditLogs).where(eq(auditLogs.tenantId, w.tenant.id));
    const consentAudit = audit.filter((a) => a.action.startsWith('whatsapp.consent.'));
    expect(consentAudit.map((a) => a.action).sort()).toEqual(['whatsapp.consent.record', 'whatsapp.consent.revoke']);
    const optInRow = both.find((r) => r.action === 'opt_in')!;
    const optOutRow = both.find((r) => r.action === 'opt_out')!;
    expect(consentAudit.find((a) => a.action === 'whatsapp.consent.record')).toMatchObject({
      actorType: 'user',
      actorId: w.patient.id,
      entity: 'user',
      entityId: w.patient.id,
      metadata: { patientId: w.patient.id, consentId: optInRow.id, source: 'app', textVersion: body.text.version },
    });
    expect(consentAudit.find((a) => a.action === 'whatsapp.consent.revoke')).toMatchObject({ actorId: w.patient.id, metadata: { consentId: optOutRow.id, source: 'app' } });

    // Staff cannot use the patient route; a patient without phone cannot opt in.
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/me/consent`, headers: await t.login(w.staff) })).statusCode).toBe(403);
    const w2 = await waWorld(t, { name: 'Clínica Sem Fone', patientPhone: null });
    const noPhone = await t.app.inject({ method: 'PUT', url: `${BASE}/me/consent`, headers: await t.login(w2.patient), payload: { optIn: true } });
    expect(noPhone.statusCode).toBe(409);
    expect(noPhone.json().error.code).toBe(WHATSAPP_ERROR_CODES.noPhone);

    // Public consent text for the invite page (tenant from Host).
    const pub = await t.app.inject({ method: 'GET', url: `${BASE}/public/consent-text`, headers: { host: w.tenant.host } });
    expect(pub.statusCode).toBe(200);
    expect(pub.json()).toMatchObject({ available: true, text: { version: body.text.version, sha256: body.text.sha256 } });
  });

  it('staff consent: verbal opt-in needs a note, history is audited (view + record/revoke), patients cannot record it', async () => {
    const w = await waWorld(t);
    const noNote = await staffConsent(t, w, { action: 'opt_in', method: 'verbal' });
    expect(noNote.statusCode).toBe(400);
    const res = await staffConsent(t, w);
    expect(res.statusCode).toBe(200);
    expect(res.json().consent).toMatchObject({ state: 'opted_in', source: 'staff' });
    expect(res.json().items[0]).toMatchObject({ action: 'opt_in', source: 'staff', method: 'verbal', recordedBy: { id: w.staff.id } });
    const revoke = await staffConsent(t, w, { action: 'opt_out', method: 'verbal' });
    expect(revoke.json().consent.state).toBe('opted_out');
    const history = await t.app.inject({ method: 'GET', url: `${BASE}/patients/${w.patient.id}/consents`, headers: await t.login(w.staff) });
    expect(history.json().items).toHaveLength(2);
    const actions = (await t.db.select().from(auditLogs).where(eq(auditLogs.tenantId, w.tenant.id))).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['whatsapp.consent.record', 'whatsapp.consent.revoke', 'whatsapp.consent.view']));
    expect((await t.app.inject({ method: 'POST', url: `${BASE}/patients/${w.patient.id}/consent`, headers: await t.login(w.patient), payload: { action: 'opt_in', note: 'x' } })).statusCode).toBe(403);
  });

  it('staff template send: 409 without consent; with consent the template goes out and the chat copy is linked to the wamid', async () => {
    const w = await waWorld(t);
    const headers = await t.login(w.staff);
    const send = (payload: Record<string, unknown>) => t.app.inject({ method: 'POST', url: `${BASE}/patients/${w.patient.id}/templates/send`, headers, payload });
    const blocked = await send({ key: 'jr_nova_mensagem' });
    expect(blocked.statusCode).toBe(409);
    expect(blocked.json().error.code).toBe(WHATSAPP_ERROR_CODES.consentRequired);

    await staffConsent(t, w);
    const res = await send({ key: 'jr_nova_mensagem' });
    expect(res.statusCode).toBe(202);
    await t.jobs.drain();
    expect(t.fake.sent).toHaveLength(1);
    expect(t.fake.sent[0]!.payload).toEqual({
      type: 'template',
      template: {
        name: 'jr_nova_mensagem',
        language: { code: 'pt_BR' },
        components: [
          { type: 'body', parameters: [{ type: 'text', text: 'Carla' }, { type: 'text', text: 'Fadel Clinic' }] },
          { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: 'whatsapp.reopen' }] },
        ],
      },
    });
    const copy = await chatMessage(t, res.json().chatMessageId);
    expect(copy).toMatchObject({ senderType: 'system', channel: 'whatsapp', deliveryStatus: 'sent', externalId: t.fake.sent[0]!.wamid });
    expect(copy.body).toContain('Carla');
    const [row] = await t.db.select().from(whatsappMessages).where(eq(whatsappMessages.wamid, t.fake.sent[0]!.wamid));
    expect(row).toMatchObject({ type: 'template', templateKey: 'jr_nova_mensagem', chatMessageId: copy.id });
    expect(await t.db.select().from(auditLogs).where(and(eq(auditLogs.tenantId, w.tenant.id), eq(auditLogs.action, 'whatsapp.template.send')))).toHaveLength(1);

    // Journey template carries the URL button suffix; appointment template needs an appointment.
    await send({ key: 'jr_orientacoes_pendentes' });
    await t.jobs.drain();
    expect(t.fake.sent[1]!.payload).toMatchObject({
      template: { components: [{ type: 'body' }, { type: 'button', sub_type: 'url', index: '0', parameters: [{ type: 'text', text: 'orientacoes' }] }] },
    });
    const noAppt = await send({ key: 'jr_lembrete_compromisso' });
    expect(noAppt.statusCode).toBe(400);
    expect(noAppt.json().error.code).toBe(WHATSAPP_ERROR_CODES.templateParams);

    // Not approved yet.
    await t.db.update(whatsappTemplates).set({ status: 'PENDING' }).where(and(eq(whatsappTemplates.tenantId, w.tenant.id), eq(whatsappTemplates.key, 'jr_nova_mensagem')));
    expect((await send({ key: 'jr_nova_mensagem' })).json().error.code).toBe(WHATSAPP_ERROR_CODES.templateNotApproved);
    // Patients cannot send templates; jr_convite is not sendable through this route.
    expect((await t.app.inject({ method: 'POST', url: `${BASE}/patients/${w.patient.id}/templates/send`, headers: await t.login(w.patient), payload: { key: 'jr_nova_mensagem' } })).statusCode).toBe(403);
    expect((await send({ key: 'jr_convite' })).statusCode).toBe(400);
  });

  it('patient status for the team: window, consent, templates and blocked reasons', async () => {
    const w = await waWorld(t);
    const headers = await t.login(w.staff);
    const before = (await t.app.inject({ method: 'GET', url: `${BASE}/patients/${w.patient.id}`, headers })).json();
    expect(before).toMatchObject({
      connected: true,
      phoneE164: '+5511991110003',
      contact: null,
      window: { open: false, expiresAt: null },
      consent: { state: 'none' },
      freeTextBlockedReason: 'window_closed',
      templateBlockedReason: 'consent_required',
    });
    expect(before.templates.map((x: { key: string }) => x.key)).toEqual(expect.arrayContaining(['jr_nova_mensagem', 'jr_orientacoes_pendentes', 'jr_lembrete_compromisso']));
    await openWindow(t, w);
    const after = (await t.app.inject({ method: 'GET', url: `${BASE}/patients/${w.patient.id}`, headers })).json();
    expect(after).toMatchObject({ contact: { waId: '5511991110003' }, window: { open: true }, freeTextBlockedReason: null });
    expect(new Date(after.window.expiresAt).getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000);
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/patients/${w.patient.id}`, headers: await t.login(w.patient) })).statusCode).toBe(403);
  });

  it('agenda.reminder.sent → jr_lembrete_compromisso with date/time in the tenant timezone and quick replies, linked to the agenda chat copy', async () => {
    const w = await waWorld(t);
    const emit = async (overrides: Record<string, unknown> = {}) => {
      await t.core.events.emit('agenda.reminder.sent', {
        tenantId: w.tenant.id,
        appointmentId: '6b1f0c55-4a1e-4b1c-9d55-0f3c2b1a0e11',
        patientId: w.patient.id,
        startsAt: '2026-12-15T17:30:00.000Z',
        endsAt: '2026-12-15T18:00:00.000Z',
        locationName: 'Unidade Centro',
        needsConfirmation: true,
        manual: false,
        chatMessageId: null,
        ...overrides,
      });
      await t.jobs.drain();
    };
    // No consent: nothing goes out (the agenda already notified in the app).
    await emit();
    expect(t.fake.sent).toHaveLength(0);

    await staffConsent(t, w);
    await emit();
    expect(t.fake.sent).toHaveLength(1);
    expect(t.fake.sent[0]!.payload).toEqual({
      type: 'template',
      template: {
        name: 'jr_lembrete_compromisso',
        language: { code: 'pt_BR' },
        components: [
          {
            type: 'body',
            parameters: [
              { type: 'text', text: 'Carla' },
              { type: 'text', text: 'Fadel Clinic' },
              { type: 'text', text: '15/12' },
              { type: 'text', text: '14:30' },
            ],
          },
          { type: 'button', sub_type: 'quick_reply', index: '0', parameters: [{ type: 'payload', payload: 'agenda.confirm:6b1f0c55-4a1e-4b1c-9d55-0f3c2b1a0e11' }] },
          { type: 'button', sub_type: 'quick_reply', index: '1', parameters: [{ type: 'payload', payload: 'agenda.reschedule:6b1f0c55-4a1e-4b1c-9d55-0f3c2b1a0e11' }] },
        ],
      },
    });

    // Linked to the chat copy of the reminder.
    const chat = t.core.services.get('chat')!;
    const posted = await chat.postMessage(w.tenant.id, { patientId: w.patient.id, body: 'Lembrete: consulta amanhã', senderType: 'system', notify: false });
    await emit({ chatMessageId: posted.messageId });
    expect(await chatMessage(t, posted.messageId)).toMatchObject({ channel: 'whatsapp', deliveryStatus: 'sent', externalId: t.fake.sent[1]!.wamid });

    // Setting off → no template.
    await t.factory.enableModule(w.tenant.id, 'whatsapp', { appointmentReminders: false });
    await emit();
    expect(t.fake.sent).toHaveLength(2);
    // Module off → nothing.
    await t.factory.disableModule(w.tenant.id, 'whatsapp');
    await t.factory.enableModule(w.tenant.id, 'whatsapp', {});
    await t.factory.disableModule(w.tenant.id, 'whatsapp');
    await emit();
    expect(t.fake.sent).toHaveLength(2);
  });

  it('agenda reminder copy without consent stays an app message (no "not sent" mark)', async () => {
    const w = await waWorld(t);
    const chat = t.core.services.get('chat')!;
    const posted = await chat.postMessage(w.tenant.id, { patientId: w.patient.id, body: 'Lembrete', senderType: 'system', notify: false });
    await t.core.events.emit('agenda.reminder.sent', {
      tenantId: w.tenant.id,
      appointmentId: '6b1f0c55-4a1e-4b1c-9d55-0f3c2b1a0e12',
      patientId: w.patient.id,
      startsAt: new Date(Date.now() + 86_400_000).toISOString(),
      endsAt: new Date(Date.now() + 90_000_000).toISOString(),
      locationName: null,
      needsConfirmation: false,
      manual: true,
      chatMessageId: posted.messageId,
    });
    await t.jobs.drain();
    expect(await chatMessage(t, posted.messageId)).toMatchObject({ channel: 'app', deliveryStatus: null });
  });

  it('journey.task.reminder.sent → jr_orientacoes_pendentes only when journeyReminders is on (off by default)', async () => {
    const w = await waWorld(t);
    await staffConsent(t, w);
    const emit = async () => {
      await t.core.events.emit('journey.task.reminder.sent', { tenantId: w.tenant.id, patientId: w.patient.id, caseId: '6b1f0c55-4a1e-4b1c-9d55-0f3c2b1a0e13', count: 2, dueAt: new Date().toISOString() });
      await t.jobs.drain();
    };
    await emit();
    expect(t.fake.sent).toHaveLength(0);
    await t.factory.enableModule(w.tenant.id, 'whatsapp', { journeyReminders: true });
    await emit();
    expect(t.fake.sent).toHaveLength(1);
    expect(t.fake.sent[0]!.payload).toMatchObject({ template: { name: 'jr_orientacoes_pendentes' } });
    // No task titles in the template (minimal health data).
    expect(JSON.stringify(t.fake.sent[0]!.payload)).not.toMatch(/tarefa|curativo|cirurgia/i);
  });

  it('phone change: the opt-in of the previous number is revoked and the contact bound to it is dropped', async () => {
    const w = await waWorld(t);
    await openWindow(t, w);
    await staffConsent(t, w);
    expect(await contactOf(t, w)).not.toBeNull();
    const headers = await t.login(w.staff);
    // Same number in another format: nothing changes.
    await t.app.inject({ method: 'PATCH', url: `/api/patients/${w.patient.id}`, headers, payload: { phone: '+55 (11) 99111-0003' } });
    expect((await optIns(t, w)).map((r) => r.action)).toEqual(['opt_in']);
    const res = await t.app.inject({ method: 'PATCH', url: `/api/patients/${w.patient.id}`, headers, payload: { phone: '(21) 98888-1234' } });
    expect(res.statusCode).toBe(200);
    const rows = await optIns(t, w);
    expect(rows.map((r) => [r.action, r.source, r.phoneE164])).toEqual([
      ['opt_in', 'staff', '+5511991110003'],
      ['opt_out', 'phone_changed', '+5511991110003'],
    ]);
    expect(await contactOf(t, w)).toBeNull();
    const status = (await t.app.inject({ method: 'GET', url: `${BASE}/patients/${w.patient.id}`, headers })).json();
    expect(status).toMatchObject({ phoneE164: '+5521988881234', consent: { state: 'none' }, templateBlockedReason: 'consent_required' });
  });

  it('invite via WhatsApp (setting on, consent required): jr_convite with the token in the URL button; accepting with the checkbox records the opt-in', async () => {
    const w = await waWorld(t, { settings: { inviteViaWhatsapp: true } });
    const invited = await t.factory.patient(w.tenant, { name: 'Bianca Rocha', phone: '11977776666', password: null });
    const headers = await t.login(w.staff);
    const invite = () => t.app.inject({ method: 'POST', url: `${BASE}/patients/${invited.id}/invite`, headers });
    expect((await invite()).json().error.code).toBe(WHATSAPP_ERROR_CODES.consentRequired);
    await t.app.inject({ method: 'POST', url: `${BASE}/patients/${invited.id}/consent`, headers, payload: { action: 'opt_in', method: 'paper', note: 'Ficha assinada' } });
    const res = await invite();
    expect(res.statusCode).toBe(202);
    expect(res.json()).toMatchObject({ status: 'queued', expiresAt: expect.any(String) });
    await t.jobs.drain();
    expect(t.fake.sent).toHaveLength(1);
    const button = (t.fake.sent[0]!.payload as { template: { components: { type: string; sub_type?: string; parameters: { text?: string }[] }[] } }).template.components.find((c) => c.sub_type === 'url')!;
    const token = button.parameters[0]!.text!;
    expect(token.length).toBeGreaterThan(20);
    expect(t.fake.sent[0]!.to).toBe('5511977776666');

    // The patient accepts the invite and ticks "Receber avisos pelo WhatsApp" (staff consent existed: a new app opt-in on top).
    const text = (await t.app.inject({ method: 'GET', url: `${BASE}/public/consent-text`, headers: { host: w.tenant.host } })).json().text as { version: string; sha256: string };
    const accept = await t.app.inject({
      method: 'POST',
      url: `/api/auth/invite/${token}/accept`,
      headers: { host: w.tenant.host, ...XRW, 'user-agent': 'vitest' },
      payload: { password: 'nova-senha-123', acceptTerms: true, extensions: { whatsapp: { optIn: true, textVersion: text.version, textSha256: text.sha256 } } },
    });
    expect(accept.statusCode, accept.body).toBe(200);
    const rows = await t.db.select().from(whatsappOptIns).where(eq(whatsappOptIns.patientId, invited.id)).orderBy(whatsappOptIns.createdAt);
    expect(rows.map((r) => r.source)).toEqual(['staff', 'invite']);
    expect(rows[1]).toMatchObject({ action: 'opt_in', textSha256: text.sha256, userAgent: 'vitest' });
    // Active now: cannot be invited again.
    expect((await invite()).json().error.code).toBe(WHATSAPP_ERROR_CODES.patientActive);
  });

  it('invite setting off (default) → 409; the invite checkbox unticked records nothing', async () => {
    const w = await waWorld(t);
    const invited = await t.factory.patient(w.tenant, { name: 'Bianca Rocha', phone: '11977776666', password: null });
    const res = await t.app.inject({ method: 'POST', url: `${BASE}/patients/${invited.id}/invite`, headers: await t.login(w.staff) });
    expect(res.json().error.code).toBe(WHATSAPP_ERROR_CODES.inviteDisabled);
    const { token } = await t.core.auth.createUserToken({ tenantId: w.tenant.id, userId: invited.id, kind: 'invite' });
    await t.app.inject({
      method: 'POST',
      url: `/api/auth/invite/${token}/accept`,
      headers: { host: w.tenant.host, ...XRW },
      payload: { password: 'nova-senha-123', acceptTerms: true, extensions: { whatsapp: { optIn: false } } },
    });
    expect(await t.db.select().from(whatsappOptIns).where(eq(whatsappOptIns.patientId, invited.id))).toHaveLength(0);
  });

  it('patient status: inviteAvailable is true only with the setting on, no app access, jr_convite approved, opt-in and an active account', async () => {
    const w = await waWorld(t, { settings: { inviteViaWhatsapp: true } });
    const invited = await t.factory.patient(w.tenant, { name: 'Bianca Rocha', phone: '11977776666', password: null });
    const headers = await t.login(w.staff);
    const status = async (patientId = invited.id) => {
      const res = await t.app.inject({ method: 'GET', url: `${BASE}/patients/${patientId}`, headers });
      expect(res.statusCode, res.body).toBe(200);
      return res.json() as { inviteAvailable?: boolean; templateBlockedReason: string | null };
    };
    // No opt-in on record yet.
    expect(await status()).toMatchObject({ inviteAvailable: false, templateBlockedReason: 'consent_required' });
    await t.app.inject({ method: 'POST', url: `${BASE}/patients/${invited.id}/consent`, headers, payload: { action: 'opt_in', method: 'paper', note: 'Ficha assinada' } });
    expect((await status()).inviteAvailable).toBe(true);
    // ...and the invite route agrees.
    expect((await t.app.inject({ method: 'POST', url: `${BASE}/patients/${invited.id}/invite`, headers })).statusCode).toBe(202);

    // Already has app access (active patient with a password): no invite.
    await t.app.inject({ method: 'POST', url: `${BASE}/patients/${w.patient.id}/consent`, headers, payload: { action: 'opt_in', method: 'verbal', note: 'ok' } });
    expect((await status(w.patient.id)).inviteAvailable).toBe(false);

    // jr_convite not approved.
    await t.db.update(whatsappTemplates).set({ status: 'PENDING' }).where(and(eq(whatsappTemplates.accountId, w.account.id), eq(whatsappTemplates.key, 'jr_convite')));
    expect((await status()).inviteAvailable).toBe(false);
    await t.db.update(whatsappTemplates).set({ status: 'APPROVED' }).where(and(eq(whatsappTemplates.accountId, w.account.id), eq(whatsappTemplates.key, 'jr_convite')));
    expect((await status()).inviteAvailable).toBe(true);

    // Setting off.
    await t.core.modules.updateSettings(w.tenant.id, 'whatsapp', { inviteViaWhatsapp: false });
    expect((await status()).inviteAvailable).toBe(false);
    await t.core.modules.updateSettings(w.tenant.id, 'whatsapp', { inviteViaWhatsapp: true });
    expect((await status()).inviteAvailable).toBe(true);

    // Account not active (disconnected).
    await t.app.inject({ method: 'DELETE', url: `${BASE}/account?confirm=DESCONECTAR`, headers: await t.login(w.admin) });
    expect(await status()).toMatchObject({ inviteAvailable: false, templateBlockedReason: 'not_connected' });
  });

  it('demo inbound simulator: demo accounts only; it lands in the chat like a webhook', async () => {
    const w = await waWorld(t, { mode: 'demo' });
    const headers = await t.login(w.staff);
    const res = await t.app.inject({ method: 'POST', url: `${BASE}/demo/inbound`, headers, payload: { patientId: w.patient.id, text: 'Olá pelo WhatsApp (demo)' } });
    expect(res.statusCode).toBe(202);
    expect(res.json().wamid).toMatch(/^wamid\./);
    await t.jobs.drain();
    const conv = await conversationOf(t, w);
    expect(conv!.channel).toBe('whatsapp');
    expect((await messagesOf(t, conv!.id)).map((m) => m.body)).toEqual(['Olá pelo WhatsApp (demo)']);
    // Unknown number → unmatched queue.
    await t.app.inject({ method: 'POST', url: `${BASE}/demo/inbound`, headers, payload: { phone: '(31) 98765-4321', text: 'Quem é?' } });
    await t.jobs.drain();
    expect(await t.db.select().from(whatsappUnmatched).where(eq(whatsappUnmatched.tenantId, w.tenant.id))).toHaveLength(1);

    const manual = await waWorld(t, { name: 'Clínica Manual' });
    const refused = await t.app.inject({ method: 'POST', url: `${BASE}/demo/inbound`, headers: await t.login(manual.staff), payload: { patientId: manual.patient.id, text: 'x' } });
    expect(refused.statusCode).toBe(409);
    expect(refused.json().error.code).toBe(WHATSAPP_ERROR_CODES.demoOnly);
    expect((await t.app.inject({ method: 'POST', url: `${BASE}/demo/inbound`, headers: await t.login(w.patient), payload: { text: 'x', phone: '11999990000' } })).statusCode).toBe(403);
  });

  it('bootstrap exposes { connected, displayPhone } (no ids, no secrets); disconnecting flips it', async () => {
    const w = await waWorld(t);
    const boot = async () => {
      const res = await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: w.tenant.host } });
      return (res.json().modules as { key: string; settings: Record<string, unknown> }[]).find((m) => m.key === 'whatsapp')!;
    };
    const on = await boot();
    expect(on.settings).toMatchObject({ connected: true, displayPhone: '+55 11 4000-0000' });
    expect(JSON.stringify(on)).not.toContain(w.account.phoneNumberId);
    await t.app.inject({ method: 'DELETE', url: `${BASE}/account?confirm=DESCONECTAR`, headers: await t.login(w.admin) });
    expect((await boot()).settings).toMatchObject({ connected: false, displayPhone: null });
  });

  it('privacy: export lists contact, consents and send metadata; anonymize erases the WhatsApp identity and blocks sends; retention purges the queue', async () => {
    const w = await waWorld(t);
    await openWindow(t, w);
    await staffConsent(t, w);
    const conversationId = (await conversationOf(t, w))!.id;
    await t.app.inject({ method: 'POST', url: `/api/m/chat/conversations/${conversationId}/messages`, headers: await t.login(w.staff), payload: { body: 'Resposta' } });
    await t.jobs.drain();

    const exported = await buildPatientExport(t.core, w.tenant.id, w.patient.id);
    const wa = (exported.modules as Record<string, Record<string, unknown>>).whatsapp!;
    expect(wa.contact).toMatchObject({ waId: '5511991110003', phoneE164: '+5511991110003' });
    expect(wa.consents).toMatchObject([{ action: 'opt_in', source: 'staff' }]);
    expect((wa.messages as { direction: string }[]).map((m) => m.direction).sort()).toEqual(['in', 'out']);
    expect(JSON.stringify(wa)).not.toContain('Resposta');

    await anonymizePatient(t.core, w.tenant.id, w.patient.id);
    const [contact] = await t.db.select().from(whatsappContacts).where(eq(whatsappContacts.patientId, w.patient.id));
    expect(contact).toMatchObject({ waId: null, phoneE164: null, profileName: null });
    const [consent] = await optIns(t, w);
    expect(consent).toMatchObject({ phoneE164: null, ip: null, userAgent: null, note: null, action: 'opt_in' });
    expect(consent!.textSha256).toBeTruthy();
    const [profile] = await t.db.select().from(patientProfiles).where(eq(patientProfiles.userId, w.patient.id));
    expect(profile!.anonymizedAt).not.toBeNull();
    const status = (await t.app.inject({ method: 'GET', url: `${BASE}/patients/${w.patient.id}`, headers: await t.login(w.staff) })).json();
    expect(status).toMatchObject({ freeTextBlockedReason: 'patient_unavailable', templateBlockedReason: 'patient_unavailable' });
    // The (disabled, anonymized) patient's old number never matches her again.
    await receive(t, w, { from: '5511991110003', text: 'Oi de novo' });
    expect(await t.db.select().from(whatsappUnmatched).where(eq(whatsappUnmatched.tenantId, w.tenant.id))).toHaveLength(1);

    // Retention: an ignored entry resolved 91 days ago is deleted with its unlinked messages.
    const [entry] = await t.db.select().from(whatsappUnmatched).where(eq(whatsappUnmatched.tenantId, w.tenant.id));
    await t.db.update(whatsappUnmatched).set({ status: 'ignored', resolvedAt: new Date(Date.now() - 91 * 86_400_000) }).where(eq(whatsappUnmatched.id, entry!.id));
    const counts = await runRetention(t.core);
    expect(counts['whatsapp.unmatchedDeleted']).toBeGreaterThanOrEqual(1);
    expect(await t.db.select().from(whatsappUnmatched).where(eq(whatsappUnmatched.id, entry!.id))).toHaveLength(0);
    expect(await t.db.select().from(whatsappMessages).where(eq(whatsappMessages.unmatchedId, entry!.id))).toHaveLength(0);
    const [user] = await t.db.select().from(users).where(eq(users.id, w.patient.id));
    expect(user!.status).toBe('disabled');
  });
});
