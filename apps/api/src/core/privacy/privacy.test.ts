import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ANONYMIZED_PATIENT_NAME } from '@jornada/shared';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { BASE as AGENDA, agendaWorld, consultBody, createAppointment } from '../../modules/agenda/test-utils.js';
import { startConversation } from '../../modules/chat/test-utils.js';
import { auditLogs, notifications, patientConsents, patientProfiles, pushSubscriptions, sessions, userTokens, users } from '../db/schema.js';
import { chatMessages } from '../../modules/chat/schema.js';
import { runRetention } from './retention.js';

const UA = 'Mozilla/5.0 (iPhone) Teste';

describe('LGPD consent: versioned documents, consent evidence, recovery without consent (SEC-4)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ rateLimit: false, socket: false });
  });
  afterAll(async () => {
    await t.close();
  });

  const consentsOf = (userId: string) => t.db.select().from(patientConsents).where(eq(patientConsents.userId, userId));

  it('serves the terms and privacy policy (platform default with the brand) and records consent evidence on invite acceptance', async () => {
    const tenant = await t.factory.tenant({ name: 'Fadel Serviços Médicos Ltda', theme: { brand: { name: 'Clínica Aurora' } } });
    const legal = await t.app.inject({ method: 'GET', url: '/api/public/legal', headers: t.anon(tenant) });
    expect(legal.statusCode).toBe(200);
    const docs = legal.json().items as { kind: string; version: number; contentMd: string; textSha256: string; isDefault: boolean }[];
    expect(docs.map((d) => [d.kind, d.version, d.isDefault])).toEqual([
      ['terms', 1, true],
      ['privacy', 1, true],
    ]);
    expect(docs[1]!.contentMd).toContain('A Clínica Aurora é a controladora');
    expect(docs[1]!.contentMd).not.toContain('Ltda');

    const staff = await t.factory.staff(tenant);
    const patient = await t.factory.patient(tenant, { name: 'Juliana Alves', password: null, status: 'invited' });
    const invite = await t.app.inject({ method: 'POST', url: `/api/patients/${patient.id}/invite`, headers: await t.login(staff) });
    expect(invite.json()).toMatchObject({ recovery: false });
    const token = (invite.json().inviteUrl as string).split('/convite/')[1]!;

    const view = await t.app.inject({ method: 'GET', url: `/api/auth/invite/${token}`, headers: t.anon(tenant) });
    expect(view.json()).toMatchObject({ requiresConsent: true, documents: [{ kind: 'terms', version: 1 }, { kind: 'privacy', version: 1 }] });

    const accepted = await t.app.inject({
      method: 'POST',
      url: `/api/auth/invite/${token}/accept`,
      headers: { ...t.anon(tenant), 'user-agent': UA },
      payload: { password: 'nova-senha-123', acceptTerms: true, documents: view.json().documents },
    });
    expect(accepted.statusCode, accepted.body).toBe(200);
    const rows = await consentsOf(patient.id);
    expect(rows.map((r) => [r.documentKind, r.documentVersion, r.channel]).sort()).toEqual([
      ['privacy', 1, 'invite'],
      ['terms', 1, 'invite'],
    ]);
    for (const r of rows) {
      expect(r.textSha256).toBe(docs.find((d) => d.kind === r.documentKind)!.textSha256);
      expect(r.userAgent).toBe(UA);
      expect(r.ip).toBeTruthy();
      expect(r.revokedAt).toBeNull();
    }
  });

  it('refuses an acceptance when a newer document version was published meanwhile', async () => {
    const tenant = await t.factory.tenant();
    const admin = await t.factory.admin(tenant);
    const patient = await t.factory.patient(tenant, { password: null, status: 'invited' });
    const invite = await t.app.inject({ method: 'POST', url: `/api/patients/${patient.id}/invite`, headers: await t.login(admin) });
    const token = (invite.json().inviteUrl as string).split('/convite/')[1]!;
    const view = await t.app.inject({ method: 'GET', url: `/api/auth/invite/${token}`, headers: t.anon(tenant) });
    const published = await t.app.inject({
      method: 'POST',
      url: '/api/admin/legal/privacy',
      headers: await t.login(admin),
      payload: { contentMd: '# Nova política\n\nTexto revisado pelo jurídico da clínica, com novas finalidades descritas.' },
    });
    expect(published.statusCode, published.body).toBe(200);
    expect(published.json()).toMatchObject({ kind: 'privacy', version: 2, isDefault: false });
    const res = await t.app.inject({
      method: 'POST',
      url: `/api/auth/invite/${token}/accept`,
      headers: t.anon(tenant),
      payload: { password: 'nova-senha-123', acceptTerms: true, documents: view.json().documents },
    });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.code).toBe('LEGAL_VERSION_CHANGED');
    expect(await consentsOf(patient.id)).toHaveLength(0);
  });

  it('re-inviting an ACTIVE patient sends a recovery link only to her e-mail; completing it records no consent, is audited and notifies her', async () => {
    const tenant = await t.factory.tenant();
    const staff = await t.factory.staff(tenant);
    const patient = await t.factory.patient(tenant, { email: 'mariana@exemplo.test', consentAt: new Date('2026-01-10T12:00:00Z') });
    const patientSession = await t.login(patient);
    const before = await consentsOf(patient.id);

    const res = await t.app.inject({ method: 'POST', url: `/api/patients/${patient.id}/invite`, headers: await t.login(staff) });
    expect(res.statusCode).toBe(200);
    // The team never holds a link that sets the password of the patient's account.
    expect(res.json()).toMatchObject({ inviteUrl: null, whatsappUrl: null, recovery: true, emailed: true });
    const mail = t.mail.last()!;
    expect(mail.to).toBe('mariana@exemplo.test');
    expect(mail.text).not.toContain('/convite/');
    const token = /\/redefinir-senha\/([\w-]+)/.exec(mail.text)![1]!;

    const reset = await t.app.inject({
      method: 'POST',
      url: '/api/auth/reset-password',
      headers: t.anon(tenant),
      payload: { token, password: 'outra-senha-456' },
    });
    expect(reset.statusCode, reset.body).toBe(200);
    expect(await consentsOf(patient.id)).toEqual(before);
    const [profile] = await t.db.select().from(patientProfiles).where(eq(patientProfiles.userId, patient.id));
    expect(profile!.consentAt!.toISOString()).toBe('2026-01-10T12:00:00.000Z');
    const [audit] = await t.db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, patient.id), eq(auditLogs.action, 'auth.recovery_completed')));
    expect(audit!.metadata).toEqual({ issuedBy: staff.id });
    const issued = await t.db.select().from(auditLogs).where(and(eq(auditLogs.entityId, patient.id), eq(auditLogs.action, 'patient.recovery_issued')));
    expect(issued).toHaveLength(1);
    const notes = await t.db.select().from(notifications).where(eq(notifications.userId, patient.id));
    expect(notes.map((n) => n.type)).toEqual(['auth.recovery_completed']);
    expect(t.mail.last()!.subject).toContain('Sua senha foi alterada');
    // The previous session of the patient ended.
    expect((await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: patientSession })).statusCode).toBe(401);
  });

  it('without SMTP the recovery link is a password reset (never an invite) and an old invite link of an active account is refused', async () => {
    const noMail = await buildTestApp({ rateLimit: false, socket: false, mailEnabled: false });
    try {
      const tenant = await noMail.factory.tenant();
      const staff = await noMail.factory.staff(tenant);
      const patient = await noMail.factory.patient(tenant, { phone: '11988887777' });
      const res = await noMail.app.inject({ method: 'POST', url: `/api/patients/${patient.id}/invite`, headers: await noMail.login(staff) });
      expect(res.json()).toMatchObject({ recovery: true, emailed: false });
      expect(res.json().inviteUrl).toMatch(/\/redefinir-senha\//);

      const legacy = await noMail.core.auth.createUserToken({ tenantId: tenant.id, userId: patient.id, kind: 'invite', createdBy: staff.id });
      const view = await noMail.app.inject({ method: 'GET', url: `/api/auth/invite/${legacy.token}`, headers: noMail.anon(tenant) });
      expect(view.statusCode).toBe(410);
      expect(view.json().error.code).toBe('INVITE_ACCOUNT_ACTIVE');
      const accept = await noMail.app.inject({
        method: 'POST',
        url: `/api/auth/invite/${legacy.token}/accept`,
        headers: noMail.anon(tenant),
        payload: { password: 'senha-de-outro-1', acceptTerms: true },
      });
      expect(accept.statusCode).toBe(410);
      expect(await noMail.db.select().from(patientConsents).where(eq(patientConsents.userId, patient.id))).toHaveLength(0);
    } finally {
      await noMail.close();
    }
  });

  it('asks again for a new version, lets the patient revoke, and shows the history to the team', async () => {
    const tenant = await t.factory.tenant();
    const admin = await t.factory.admin(tenant);
    const doctor = await t.factory.doctor(tenant);
    const patient = await t.factory.patient(tenant);
    const ph = await t.login(patient);

    const first = await t.app.inject({ method: 'GET', url: '/api/me/consents', headers: ph });
    expect(first.json().pending).toEqual(['terms', 'privacy']);
    const accept = await t.app.inject({
      method: 'POST',
      url: '/api/me/consents',
      headers: { ...ph, 'user-agent': UA },
      payload: { documents: [{ kind: 'terms', version: 1 }, { kind: 'privacy', version: 1 }] },
    });
    expect(accept.json().pending).toEqual([]);

    // Only the clinic admin publishes.
    const denied = await t.app.inject({ method: 'POST', url: '/api/admin/legal/terms', headers: await t.login(doctor), payload: { contentMd: 'x'.repeat(80) } });
    expect(denied.statusCode).toBe(403);
    await t.app.inject({ method: 'POST', url: '/api/admin/legal/terms', headers: await t.login(admin), payload: { contentMd: `# Termos v2\n\n${'Texto novo. '.repeat(10)}` } });
    const afterPublish = await t.app.inject({ method: 'GET', url: '/api/me/consents', headers: ph });
    expect(afterPublish.json().pending).toEqual(['terms']);
    const stale = await t.app.inject({ method: 'POST', url: '/api/me/consents', headers: ph, payload: { documents: [{ kind: 'terms', version: 1 }] } });
    expect(stale.statusCode).toBe(409);
    const v2 = await t.app.inject({ method: 'POST', url: '/api/me/consents', headers: ph, payload: { documents: [{ kind: 'terms', version: 2 }] } });
    expect(v2.json().pending).toEqual([]);
    expect(v2.json().consents).toHaveLength(3);
    expect(v2.json().consents[0]).toMatchObject({ documentKind: 'terms', documentVersion: 2, channel: 'app', revokedAt: null });
    expect(v2.json().consents[0]).not.toHaveProperty('ip');

    const privacyConsent = (v2.json().consents as { id: string; documentKind: string }[]).find((c) => c.documentKind === 'privacy')!;
    const revoked = await t.app.inject({ method: 'POST', url: `/api/me/consents/${privacyConsent.id}/revoke`, headers: ph });
    expect(revoked.statusCode).toBe(200);
    expect(revoked.json().pending).toEqual(['privacy']);
    const again = await t.app.inject({ method: 'POST', url: `/api/me/consents/${privacyConsent.id}/revoke`, headers: ph });
    expect(again.statusCode).toBe(404);
    const adminNotes = await t.db.select().from(notifications).where(eq(notifications.userId, admin.id));
    expect(adminNotes.map((n) => n.type)).toContain('privacy.consent.revoked');

    const history = await t.app.inject({ method: 'GET', url: `/api/patients/${patient.id}/consents`, headers: await t.login(doctor) });
    expect(history.statusCode).toBe(200);
    expect(history.json().consents).toHaveLength(3);
    expect(history.json().consents.find((c: { id: string }) => c.id === privacyConsent.id).revokedAt).not.toBeNull();
    const v1Terms = history.json().consents.find((c: { documentKind: string; documentVersion: number }) => c.documentKind === 'terms' && c.documentVersion === 1);
    expect(v1Terms.userAgent).toBe(UA);
    const reads = await t.db.select().from(auditLogs).where(and(eq(auditLogs.actorId, doctor.id), eq(auditLogs.action, 'patient.consents.view')));
    expect(reads).toHaveLength(1);
  });
});

describe('LGPD data-subject rights: export, anonymization, requests, retention (SEC-5)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ rateLimit: false, socket: false });
  });
  afterAll(async () => {
    await t.close();
  });

  it('the patient downloads all her data (core + every module) and the export is audited', async () => {
    const w = await agendaWorld(t, { modules: ['journey', 'chat'] });
    await createAppointment(t, w, consultBody(w, 3, '10:00'));
    await startConversation(t, w.patient, 'Posso tomar café antes do exame?');
    const res = await t.app.inject({ method: 'GET', url: '/api/me/export', headers: await t.login(w.patient) });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="dados-\d{4}-\d{2}-\d{2}\.json"$/);
    expect(res.headers['cache-control']).toBe('no-store');
    const data = res.json();
    expect(data.format).toBe('jornada.patient-export.v1');
    expect(data.clinic).toBe('Fadel Clinic');
    expect(data.patient).toMatchObject({ id: w.patient.id, name: 'Mariana Costa' });
    expect(data.modules.agenda.appointments).toHaveLength(1);
    expect(data.modules.chat.conversations[0].messages[0]).toMatchObject({ from: 'patient', text: 'Posso tomar café antes do exame?' });
    expect(data.modules.journey).toEqual({ cases: [] });
    expect(data.sessions.length).toBeGreaterThan(0);
    const audits = await t.db.select().from(auditLogs).where(and(eq(auditLogs.entityId, w.patient.id), eq(auditLogs.action, 'patient.export')));
    expect(audits.map((a) => a.metadata)).toEqual([{ by: 'self' }]);
  });

  it('only the clinic admin exports or anonymizes a patient, and never across tenants', async () => {
    const w = await agendaWorld(t);
    const other = await agendaWorld(t, { slug: 'outra-clinica', name: 'Outra Clínica' });
    const asDoctor = await t.app.inject({ method: 'GET', url: `/api/patients/${w.patient.id}/export`, headers: await t.login(w.doctor) });
    expect(asDoctor.statusCode).toBe(403);
    const asAdmin = await t.app.inject({ method: 'GET', url: `/api/patients/${w.patient.id}/export`, headers: await t.login(w.admin) });
    expect(asAdmin.statusCode).toBe(200);
    expect(asAdmin.json().patient.id).toBe(w.patient.id);
    const cross = await t.app.inject({ method: 'GET', url: `/api/patients/${w.patient.id}/export`, headers: await t.login(other.admin) });
    expect(cross.statusCode).toBe(404);
    const crossAnon = await t.app.inject({
      method: 'POST',
      url: `/api/patients/${w.patient.id}/anonymize`,
      headers: await t.login(other.admin),
      payload: { confirmName: 'Mariana Costa', confirmation: 'ANONIMIZAR' },
    });
    expect(crossAnon.statusCode).toBe(404);
  });

  it('anonymizes with double confirmation: identifiers and access erased, clinical records kept, audit without the name', async () => {
    const w = await agendaWorld(t, { modules: ['chat'] });
    const appt = await createAppointment(t, w, consultBody(w, 2, '09:00'));
    const ph = await t.login(w.patient);
    const [session] = await t.db.select().from(sessions).where(eq(sessions.userId, w.patient.id));
    await t.db.insert(pushSubscriptions).values({
      tenantId: w.tenant.id,
      userId: w.patient.id,
      sessionId: session!.id,
      endpoint: 'https://push.example.test/abc',
      p256dh: 'k',
      auth: 'a',
    });
    await t.db.update(patientProfiles).set({ cpf: '52998224725', notes: 'Alergia a dipirona' }).where(eq(patientProfiles.userId, w.patient.id));
    const ah = await t.login(w.admin);

    const wrongName = await t.app.inject({
      method: 'POST',
      url: `/api/patients/${w.patient.id}/anonymize`,
      headers: ah,
      payload: { confirmName: 'Mariana', confirmation: 'ANONIMIZAR' },
    });
    expect(wrongName.statusCode).toBe(400);
    const noWord = await t.app.inject({
      method: 'POST',
      url: `/api/patients/${w.patient.id}/anonymize`,
      headers: ah,
      payload: { confirmName: 'Mariana Costa', confirmation: 'sim' },
    });
    expect(noWord.statusCode).toBe(400);

    const ok = await t.app.inject({
      method: 'POST',
      url: `/api/patients/${w.patient.id}/anonymize`,
      headers: ah,
      payload: { confirmName: '  mariana   costa ', confirmation: 'ANONIMIZAR' },
    });
    expect(ok.statusCode, ok.body).toBe(200);
    expect(ok.json()).toMatchObject({ name: ANONYMIZED_PATIENT_NAME, phone: null, cpf: null, notes: null, birthDate: null, status: 'disabled' });
    expect(ok.json().anonymizedAt).not.toBeNull();
    expect(ok.json().email).not.toContain('mariana');

    const [user] = await t.db.select().from(users).where(eq(users.id, w.patient.id));
    expect(user!.passwordHash).toBeNull();
    expect(await t.db.select().from(sessions).where(eq(sessions.userId, w.patient.id))).toHaveLength(0);
    expect(await t.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, w.patient.id))).toHaveLength(0);
    expect((await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: ph })).statusCode).toBe(401);
    // The appointment (clinical record) stays, under the pseudonymous name.
    const kept = await t.app.inject({ method: 'GET', url: `${AGENDA}/appointments/${appt.id}`, headers: ah });
    expect(kept.statusCode).toBe(200);
    expect(JSON.stringify(kept.json())).not.toContain('Mariana');

    const [audit] = await t.db.select().from(auditLogs).where(and(eq(auditLogs.entityId, w.patient.id), eq(auditLogs.action, 'patient.anonymize')));
    expect(JSON.stringify(audit!.metadata)).not.toContain('Mariana');
    const twice = await t.app.inject({
      method: 'POST',
      url: `/api/patients/${w.patient.id}/anonymize`,
      headers: ah,
      payload: { confirmName: ANONYMIZED_PATIENT_NAME, confirmation: 'ANONIMIZAR' },
    });
    expect(twice.statusCode).toBe(409);
    const reenable = await t.app.inject({ method: 'POST', url: `/api/patients/${w.patient.id}/enable`, headers: ah });
    expect(reenable.statusCode).toBe(409);
  });

  it('the patient opens a request, the admin is notified and answers it, the patient sees the answer', async () => {
    const tenant = await t.factory.tenant();
    const admin = await t.factory.admin(tenant);
    const staff = await t.factory.staff(tenant);
    const patient = await t.factory.patient(tenant, { name: 'Laura Martins' });
    const ph = await t.login(patient);
    const created = await t.app.inject({ method: 'POST', url: '/api/me/data-requests', headers: ph, payload: { kind: 'deletion', message: 'Quero encerrar minha conta.' } });
    expect(created.statusCode, created.body).toBe(201);
    expect(created.json()).toMatchObject({ kind: 'deletion', status: 'open', patientName: 'Laura Martins' });
    const dup = await t.app.inject({ method: 'POST', url: '/api/me/data-requests', headers: ph, payload: { kind: 'deletion' } });
    expect(dup.statusCode).toBe(409);
    expect((await t.db.select().from(notifications).where(eq(notifications.userId, admin.id))).map((n) => n.type)).toEqual(['privacy.request.created']);

    expect((await t.app.inject({ method: 'GET', url: '/api/admin/data-requests', headers: await t.login(staff) })).statusCode).toBe(403);
    const list = await t.app.inject({ method: 'GET', url: '/api/admin/data-requests?status=open', headers: await t.login(admin) });
    expect(list.json().items).toHaveLength(1);
    const resolved = await t.app.inject({
      method: 'POST',
      url: `/api/admin/data-requests/${created.json().id}/resolve`,
      headers: await t.login(admin),
      payload: { status: 'rejected', resolution: 'Há prontuário ativo; mantemos pelo prazo legal e encerramos o acesso ao app.' },
    });
    expect(resolved.statusCode, resolved.body).toBe(200);
    expect(resolved.json()).toMatchObject({ status: 'rejected', resolvedByName: admin.name });
    const mine = await t.app.inject({ method: 'GET', url: '/api/me/data-requests', headers: ph });
    expect(mine.json().items[0]).toMatchObject({ status: 'rejected' });
    expect((await t.db.select().from(notifications).where(eq(notifications.userId, patient.id))).map((n) => n.type)).toEqual(['privacy.request.resolved']);
  });

  it('the daily retention job purges old sessions, tokens, read notifications and deleted message bodies only', async () => {
    const w = await agendaWorld(t, { modules: ['chat'] });
    const now = new Date();
    const old = new Date(now.getTime() - 40 * 86_400_000);
    const recent = new Date(now.getTime() - 2 * 86_400_000);
    await t.login(w.patient); // an active session that must survive
    const base = { tenantId: w.tenant.id, userId: w.patient.id, userAgent: 'x', ip: '1.1.1.1' };
    await t.db.insert(sessions).values([
      { ...base, refreshHash: 'old-revoked', expiresAt: new Date(now.getTime() + 86_400_000), revokedAt: old },
      { ...base, refreshHash: 'old-expired', expiresAt: old },
      { ...base, refreshHash: 'recent-revoked', expiresAt: new Date(now.getTime() + 86_400_000), revokedAt: recent },
    ]);
    await t.db.insert(userTokens).values([
      { tenantId: w.tenant.id, userId: w.patient.id, kind: 'password_reset', tokenHash: 'old-used', expiresAt: new Date(now.getTime() + 3600_000), usedAt: old },
      { tenantId: w.tenant.id, userId: w.patient.id, kind: 'invite', tokenHash: 'pending', expiresAt: new Date(now.getTime() + 3600_000) },
    ]);
    await t.db.insert(notifications).values([
      { tenantId: w.tenant.id, userId: w.patient.id, type: 'x', title: 'lida antiga', body: '', readAt: new Date(now.getTime() - 200 * 86_400_000) },
      { tenantId: w.tenant.id, userId: w.patient.id, type: 'x', title: 'não lida antiga', body: '', createdAt: new Date(now.getTime() - 200 * 86_400_000) },
    ]);
    const { message } = await startConversation(t, w.patient, 'mensagem apagada');
    const { message: kept } = await startConversation(t, w.patient, 'mensagem apagada ontem');
    await t.db.update(chatMessages).set({ deletedAt: old }).where(eq(chatMessages.id, message.id));
    await t.db.update(chatMessages).set({ deletedAt: recent }).where(eq(chatMessages.id, kept.id));

    const counts = await runRetention(t.core, now);
    expect(counts).toMatchObject({ sessions: 2, userTokens: 1, notifications: 1, 'chat.deletedMessageBodies': 1 });
    const left = await t.db.select().from(sessions).where(eq(sessions.userId, w.patient.id));
    const hashes = left.map((s) => s.refreshHash);
    expect(hashes).toContain('recent-revoked');
    expect(hashes).not.toContain('old-revoked');
    expect(hashes).not.toContain('old-expired');
    expect(left.filter((s) => s.revokedAt === null).length).toBeGreaterThan(0);
    expect((await t.db.select().from(userTokens).where(eq(userTokens.userId, w.patient.id))).map((r) => r.tokenHash)).toEqual(['pending']);
    expect((await t.db.select().from(notifications).where(eq(notifications.userId, w.patient.id))).map((n) => n.title)).toEqual(['não lida antiga']);
    const [purged] = await t.db.select().from(chatMessages).where(eq(chatMessages.id, message.id));
    const [stillThere] = await t.db.select().from(chatMessages).where(eq(chatMessages.id, kept.id));
    expect(purged!.body).toBe('');
    expect(stillThere!.body).toBe('mensagem apagada ontem');
  });
});
