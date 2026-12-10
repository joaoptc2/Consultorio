import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLogs } from '../db/schema.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';

const VALID_CPF = '529.982.247-25';
const OTHER_CPF = '111.444.777-35';

describe('/api/patients', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it('creates, reads, updates and lists patients', async () => {
    const tenant = await t.factory.tenant();
    const staff = await t.factory.staff(tenant);
    const headers = await t.login(staff);
    const created: string[] = [];
    t.core.events.on('patient.created', (e) => {
      created.push(e.patientId);
    });

    const res = await t.app.inject({
      method: 'POST',
      url: '/api/patients',
      headers,
      payload: { name: 'Mariana Costa', email: 'Mariana@Exemplo.test', phone: '(11) 98888-7777', birthDate: '1990-05-12', cpf: VALID_CPF },
    });
    expect(res.statusCode).toBe(201);
    const patient = res.json();
    expect(patient).toMatchObject({
      name: 'Mariana Costa',
      email: 'mariana@exemplo.test',
      phone: '11988887777',
      status: 'invited',
      birthDate: '1990-05-12',
      cpf: '52998224725',
      consentAt: null,
      lastLoginAt: null,
    });
    expect(created).toEqual([patient.id]);

    const got = await t.app.inject({ method: 'GET', url: `/api/patients/${patient.id}`, headers });
    expect(got.statusCode).toBe(200);
    expect(got.json().id).toBe(patient.id);
    const views = await t.db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.action, 'patient.view'), eq(auditLogs.entityId, patient.id)));
    expect(views).toHaveLength(1);
    expect(views[0]!.actorId).toBe(staff.id);
    expect(views[0]!.tenantId).toBe(tenant.id);

    const patched = await t.app.inject({
      method: 'PATCH',
      url: `/api/patients/${patient.id}`,
      headers,
      payload: { notes: 'Alergia a dipirona', phone: null },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({ notes: 'Alergia a dipirona', phone: null, name: 'Mariana Costa' });

    const list = await t.app.inject({ method: 'GET', url: '/api/patients', headers });
    expect(list.statusCode).toBe(200);
    expect(list.json()).toMatchObject({ total: 1, page: 1, pageSize: 20 });
    expect(list.json().items[0].id).toBe(patient.id);
  });

  it('searches by name, e-mail, phone digits and CPF; paginates; filters by status', async () => {
    const tenant = await t.factory.tenant();
    const doctor = await t.factory.doctor(tenant);
    const headers = await t.login(doctor);
    await t.factory.patient(tenant, { name: 'Ana Souza', email: 'ana.souza@exemplo.test', phone: '11911112222' });
    await t.factory.patient(tenant, { name: 'Beatriz Lima', email: 'bia@exemplo.test', cpf: '52998224725' });
    await t.factory.patient(tenant, { name: 'Carla Dias', email: 'carla@exemplo.test', status: 'disabled' });
    await t.factory.staff(tenant, { name: 'Ana Equipe', email: 'ana.equipe@exemplo.test' });

    const q = async (query: string) => {
      const res = await t.app.inject({ method: 'GET', url: `/api/patients?${query}`, headers });
      expect(res.statusCode).toBe(200);
      return res.json() as { items: { name: string }[]; total: number };
    };
    expect((await q('q=ana')).items.map((p) => p.name)).toEqual(['Ana Souza']);
    expect((await q('q=BIA%40')).items.map((p) => p.name)).toEqual(['Beatriz Lima']);
    expect((await q('q=(11)%209111')).items.map((p) => p.name)).toEqual(['Ana Souza']);
    expect((await q('q=529.982')).items.map((p) => p.name)).toEqual(['Beatriz Lima']);
    expect((await q('q=100%25')).total).toBe(0);
    expect((await q('status=disabled')).items.map((p) => p.name)).toEqual(['Carla Dias']);

    const page1 = await q('pageSize=2&page=1');
    const page2 = await q('pageSize=2&page=2');
    expect(page1.total).toBe(3);
    expect(page1.items.map((p) => p.name)).toEqual(['Ana Souza', 'Beatriz Lima']);
    expect(page2.items.map((p) => p.name)).toEqual(['Carla Dias']);

    const bad = await t.app.inject({ method: 'GET', url: '/api/patients?pageSize=1000', headers });
    expect(bad.statusCode).toBe(400);
  });

  it('validates input and rejects duplicate e-mail and CPF', async () => {
    const tenant = await t.factory.tenant();
    const headers = await t.login(await t.factory.staff(tenant));
    await t.factory.patient(tenant, { email: 'dup@exemplo.test', cpf: '52998224725' });

    const invalidCpf = await t.app.inject({ method: 'POST', url: '/api/patients', headers, payload: { name: 'Teste', email: 'novo@exemplo.test', cpf: '123.456.789-00' } });
    expect(invalidCpf.statusCode).toBe(400);
    expect(invalidCpf.json().error.details[0].path).toBe('body.cpf');

    const noEmail = await t.app.inject({ method: 'POST', url: '/api/patients', headers, payload: { name: 'Teste' } });
    expect(noEmail.statusCode).toBe(400);

    const dupEmail = await t.app.inject({ method: 'POST', url: '/api/patients', headers, payload: { name: 'Teste', email: 'DUP@exemplo.test' } });
    expect(dupEmail.statusCode).toBe(409);
    expect(dupEmail.json().error.code).toBe('EMAIL_TAKEN');

    const dupCpf = await t.app.inject({ method: 'POST', url: '/api/patients', headers, payload: { name: 'Teste', email: 'outro@exemplo.test', cpf: VALID_CPF } });
    expect(dupCpf.statusCode).toBe(409);
    expect(dupCpf.json().error.code).toBe('CONFLICT');
  });

  it('allows the same e-mail and CPF in another tenant', async () => {
    const a = await t.factory.tenant();
    const b = await t.factory.tenant();
    await t.factory.patient(a, { email: 'igual@exemplo.test', cpf: '52998224725' });
    const headers = await t.login(await t.factory.staff(b));
    const res = await t.app.inject({ method: 'POST', url: '/api/patients', headers, payload: { name: 'Igual', email: 'igual@exemplo.test', cpf: VALID_CPF } });
    expect(res.statusCode).toBe(201);
  });

  it('isolates tenants: list, read, update and invite never cross tenants', async () => {
    const a = await t.factory.tenant();
    const b = await t.factory.tenant();
    const patientA = await t.factory.patient(a, { name: 'Paciente A' });
    await t.factory.patient(b, { name: 'Paciente B' });
    const headersB = await t.login(await t.factory.admin(b));

    const list = await t.app.inject({ method: 'GET', url: '/api/patients', headers: headersB });
    expect(list.json().items.map((p: { name: string }) => p.name)).toEqual(['Paciente B']);
    for (const [method, url, payload] of [
      ['GET', `/api/patients/${patientA.id}`, undefined],
      ['PATCH', `/api/patients/${patientA.id}`, { name: 'Invasão' }],
      ['POST', `/api/patients/${patientA.id}/invite`, undefined],
      ['POST', `/api/patients/${patientA.id}/disable`, undefined],
    ] as const) {
      const res = await t.app.inject({ method, url, headers: headersB, payload });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }
    // Using tenant A's host with tenant B's session is rejected too.
    const crossHost = await t.app.inject({ method: 'GET', url: `/api/patients/${patientA.id}`, headers: { ...headersB, host: a.host } });
    expect(crossHost.statusCode).toBe(401);
  });

  it('does not treat staff as patients', async () => {
    const tenant = await t.factory.tenant();
    const other = await t.factory.staff(tenant);
    const headers = await t.login(await t.factory.staff(tenant));
    const res = await t.app.inject({ method: 'GET', url: `/api/patients/${other.id}`, headers });
    expect(res.statusCode).toBe(404);
  });

  it('forbids patients and anonymous users', async () => {
    const tenant = await t.factory.tenant();
    const patient = await t.factory.patient(tenant);
    const headers = await t.login(patient);
    const list = await t.app.inject({ method: 'GET', url: '/api/patients', headers });
    expect(list.statusCode).toBe(403);
    expect(list.json().error.code).toBe('FORBIDDEN');
    const create = await t.app.inject({ method: 'POST', url: '/api/patients', headers, payload: { name: 'X', email: 'x@exemplo.test' } });
    expect(create.statusCode).toBe(403);
    const anon = await t.app.inject({ method: 'GET', url: '/api/patients', headers: t.anon(tenant) });
    expect(anon.statusCode).toBe(401);
  });

  it('invites a patient with link, WhatsApp text and e-mail', async () => {
    const tenant = await t.factory.tenant({ theme: { brand: { name: 'Clínica Aurora' } } });
    const headers = await t.login(await t.factory.staff(tenant));
    const patient = await t.factory.patient(tenant, { name: 'Juliana Alves', phone: '11 98888-1234', password: null, email: 'ju@exemplo.test' });
    const res = await t.app.inject({ method: 'POST', url: `/api/patients/${patient.id}/invite`, headers });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.inviteUrl).toMatch(new RegExp(`^http://${tenant.host.replace('.', '\\.')}/convite/[A-Za-z0-9_-]{20,}$`));
    expect(body.emailed).toBe(true);
    expect(body.whatsappUrl).toMatch(/^https:\/\/wa\.me\/5511988881234\?text=/);
    const text = decodeURIComponent(body.whatsappUrl.split('?text=')[1]);
    expect(text).toContain('Juliana');
    expect(text).toContain('Clínica Aurora');
    expect(text).toContain(body.inviteUrl);
    expect(new Date(body.expiresAt).getTime()).toBeGreaterThan(Date.now() + 6 * 24 * 3600_000);
    expect(t.mail.last()).toMatchObject({ to: 'ju@exemplo.test', fromName: 'Clínica Aurora' });
    expect(t.mail.last()!.text).toContain(body.inviteUrl);
  });

  it('uses theme.copy overrides for the WhatsApp invite and omits it without a phone', async () => {
    const tenant = await t.factory.tenant({ theme: { copy: { 'invite.patient.whatsapp': 'Oi {firstName}, acesse {link}' } } });
    const headers = await t.login(await t.factory.staff(tenant));
    const withPhone = await t.factory.patient(tenant, { name: 'Paula Reis', phone: '+351912345678', password: null });
    const noPhone = await t.factory.patient(tenant, { name: 'Lívia Rocha', password: null });
    const res = await t.app.inject({ method: 'POST', url: `/api/patients/${withPhone.id}/invite`, headers });
    const body = res.json();
    expect(body.whatsappUrl.startsWith('https://wa.me/351912345678?text=')).toBe(true);
    expect(decodeURIComponent(body.whatsappUrl.split('?text=')[1])).toBe(`Oi Paula, acesse ${body.inviteUrl}`);
    const res2 = await t.app.inject({ method: 'POST', url: `/api/patients/${noPhone.id}/invite`, headers });
    expect(res2.json().whatsappUrl).toBeNull();
  });

  it('reports emailed=false when SMTP is not configured', async () => {
    const noMail = await buildTestApp({ mailEnabled: false });
    try {
      const tenant = await noMail.factory.tenant();
      const headers = await noMail.login(await noMail.factory.staff(tenant));
      const patient = await noMail.factory.patient(tenant, { password: null });
      const res = await noMail.app.inject({ method: 'POST', url: `/api/patients/${patient.id}/invite`, headers });
      expect(res.statusCode).toBe(200);
      expect(res.json().emailed).toBe(false);
      expect(noMail.mail.sent).toHaveLength(0);
    } finally {
      await noMail.close();
    }
  });

  it('disables (revoking sessions) and re-enables a patient', async () => {
    const tenant = await t.factory.tenant();
    const headers = await t.login(await t.factory.staff(tenant));
    const patient = await t.factory.patient(tenant);
    const patientHeaders = await t.login(patient);
    expect((await t.app.inject({ method: 'GET', url: '/api/me', headers: patientHeaders })).statusCode).toBe(200);

    const off = await t.app.inject({ method: 'POST', url: `/api/patients/${patient.id}/disable`, headers });
    expect(off.statusCode).toBe(200);
    expect(off.json().status).toBe('disabled');
    expect((await t.app.inject({ method: 'GET', url: '/api/me', headers: patientHeaders })).statusCode).toBe(401);
    expect((await t.app.inject({ method: 'POST', url: '/api/auth/refresh', headers: patientHeaders })).statusCode).toBe(401);

    const invite = await t.app.inject({ method: 'POST', url: `/api/patients/${patient.id}/invite`, headers });
    expect(invite.statusCode).toBe(409);

    const on = await t.app.inject({ method: 'POST', url: `/api/patients/${patient.id}/enable`, headers });
    expect(on.json().status).toBe('active');

    const invited = await t.factory.patient(tenant, { password: null, status: 'disabled' });
    const on2 = await t.app.inject({ method: 'POST', url: `/api/patients/${invited.id}/enable`, headers });
    expect(on2.json().status).toBe('invited');
  });

  it('doctors cannot disable patients (patients.disable is staff/admin)', async () => {
    const tenant = await t.factory.tenant();
    const headers = await t.login(await t.factory.doctor(tenant));
    const patient = await t.factory.patient(tenant);
    const res = await t.app.inject({ method: 'POST', url: `/api/patients/${patient.id}/disable`, headers });
    expect(res.statusCode).toBe(403);
  });
});
