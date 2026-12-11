import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLogs } from '../db/schema.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';

describe('/api/staff (RBAC)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it('lists the team for any staff member, with professional and disabled filters', async () => {
    const tenant = await t.factory.tenant();
    const other = await t.factory.tenant();
    await t.factory.admin(tenant, { name: 'Alice Admin' });
    const staff = await t.factory.staff(tenant, { name: 'Bruna Atendimento' });
    await t.factory.doctor(tenant, { name: 'Dr. Carlos', color: '#C8A27A' });
    // Names that sort the same under every collation (C locally, en_US.utf8 in CI/production, which
    // ignores punctuation: "Dra. X" would come before "Dr. Carlos" there).
    await t.factory.doctor(tenant, { name: 'Dr. Davi', status: 'disabled' });
    await t.factory.patient(tenant, { name: 'Paciente' });
    await t.factory.staff(other, { name: 'Outra Clínica' });
    const headers = await t.login(staff);

    const all = await t.app.inject({ method: 'GET', url: '/api/staff', headers });
    expect(all.statusCode).toBe(200);
    expect(all.json().items.map((s: { name: string }) => s.name)).toEqual(['Alice Admin', 'Bruna Atendimento', 'Dr. Carlos']);

    const pros = await t.app.inject({ method: 'GET', url: '/api/staff?professional=true', headers });
    expect(pros.json().items).toEqual([expect.objectContaining({ name: 'Dr. Carlos', role: 'doctor', isProfessional: true, color: '#C8A27A' })]);

    const withDisabled = await t.app.inject({ method: 'GET', url: '/api/staff?includeDisabled=true&professional=true', headers });
    expect(withDisabled.json().items.map((s: { name: string }) => s.name)).toEqual(['Dr. Carlos', 'Dr. Davi']);
  });

  it('patients cannot read the team list', async () => {
    const tenant = await t.factory.tenant();
    const headers = await t.login(await t.factory.patient(tenant));
    const res = await t.app.inject({ method: 'GET', url: '/api/staff', headers });
    expect(res.statusCode).toBe(403);
  });

  it('only admins create, update, invite and disable team members', async () => {
    const tenant = await t.factory.tenant();
    const target = await t.factory.staff(tenant);
    for (const user of [await t.factory.staff(tenant), await t.factory.doctor(tenant)]) {
      const headers = await t.login(user);
      const create = await t.app.inject({ method: 'POST', url: '/api/staff', headers, payload: { name: 'Novo', email: 'novo@exemplo.test', role: 'staff' } });
      expect(create.statusCode).toBe(403);
      const patch = await t.app.inject({ method: 'PATCH', url: `/api/staff/${target.id}`, headers, payload: { role: 'admin' } });
      expect(patch.statusCode).toBe(403);
      const disable = await t.app.inject({ method: 'POST', url: `/api/staff/${target.id}/disable`, headers });
      expect(disable.statusCode).toBe(403);
    }
  });

  it('admin creates a staff member (invited) and sends the invite', async () => {
    const tenant = await t.factory.tenant();
    const admin = await t.factory.admin(tenant);
    const headers = await t.login(admin);
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/staff',
      headers,
      payload: { name: 'Dra. Helena Duarte', email: 'helena@exemplo.test', role: 'doctor', jobTitle: 'Anestesista', isProfessional: true, color: '#8FA3B8' },
    });
    expect(res.statusCode).toBe(201);
    const created = res.json();
    expect(created).toMatchObject({ role: 'doctor', status: 'invited', isProfessional: true, color: '#8FA3B8', jobTitle: 'Anestesista' });

    const dup = await t.app.inject({ method: 'POST', url: '/api/staff', headers, payload: { name: 'Fulana Teste', email: 'HELENA@exemplo.test', role: 'staff' } });
    expect(dup.statusCode).toBe(409);
    const patientRole = await t.app.inject({ method: 'POST', url: '/api/staff', headers, payload: { name: 'Fulana Teste', email: 'x@exemplo.test', role: 'patient' } });
    expect(patientRole.statusCode).toBe(400);
    const badColor = await t.app.inject({ method: 'POST', url: '/api/staff', headers, payload: { name: 'Fulana Teste', email: 'x@exemplo.test', role: 'staff', color: 'red;}' } });
    expect(badColor.statusCode).toBe(400);

    const invite = await t.app.inject({ method: 'POST', url: `/api/staff/${created.id}/invite`, headers });
    expect(invite.statusCode).toBe(200);
    expect(invite.json().inviteUrl).toContain('/convite/');
    expect(invite.json().emailed).toBe(true);

    const audits = await t.db.select().from(auditLogs).where(eq(auditLogs.entityId, created.id));
    expect(audits.map((a) => a.action).sort()).toEqual(['staff.create', 'staff.invite']);
  });

  it('protects the last active admin', async () => {
    const tenant = await t.factory.tenant();
    const admin = await t.factory.admin(tenant);
    const headers = await t.login(admin);
    const demote = await t.app.inject({ method: 'PATCH', url: `/api/staff/${admin.id}`, headers, payload: { role: 'staff' } });
    expect(demote.statusCode).toBe(409);
    expect(demote.json().error.code).toBe('LAST_ADMIN');
    const self = await t.app.inject({ method: 'POST', url: `/api/staff/${admin.id}/disable`, headers });
    expect(self.statusCode).toBe(409);

    const second = await t.factory.admin(tenant);
    const headers2 = await t.login(second);
    const ok = await t.app.inject({ method: 'PATCH', url: `/api/staff/${admin.id}`, headers: headers2, payload: { role: 'staff' } });
    expect(ok.statusCode).toBe(200);
    // Now `second` is the only admin: disabling it from another admin account is impossible (none left),
    // and disabling it via itself is blocked.
    const lastDisable = await t.app.inject({ method: 'POST', url: `/api/staff/${second.id}/disable`, headers: headers2 });
    expect(lastDisable.statusCode).toBe(409);
  });

  it('role change and disable revoke the member sessions', async () => {
    const tenant = await t.factory.tenant();
    const headers = await t.login(await t.factory.admin(tenant));
    const member = await t.factory.staff(tenant);
    const memberHeaders = await t.login(member);
    expect((await t.app.inject({ method: 'GET', url: '/api/me', headers: memberHeaders })).statusCode).toBe(200);

    const promote = await t.app.inject({ method: 'PATCH', url: `/api/staff/${member.id}`, headers, payload: { role: 'admin' } });
    expect(promote.statusCode).toBe(200);
    expect(promote.json().role).toBe('admin');
    expect((await t.app.inject({ method: 'GET', url: '/api/me', headers: memberHeaders })).statusCode).toBe(401);

    const fresh = await t.login({ ...member, role: 'admin' });
    const me = await t.app.inject({ method: 'GET', url: '/api/me', headers: fresh });
    expect(me.json().permissions).toContain('staff.write');

    const off = await t.app.inject({ method: 'POST', url: `/api/staff/${member.id}/disable`, headers });
    expect(off.statusCode).toBe(200);
    expect(off.json().status).toBe('disabled');
    expect((await t.app.inject({ method: 'GET', url: '/api/me', headers: fresh })).statusCode).toBe(401);

    const on = await t.app.inject({ method: 'POST', url: `/api/staff/${member.id}/enable`, headers });
    expect(on.json().status).toBe('active');
  });

  it('a renamed field does not revoke sessions; staff of another tenant is 404', async () => {
    const tenant = await t.factory.tenant();
    const other = await t.factory.tenant();
    const headers = await t.login(await t.factory.admin(tenant));
    const member = await t.factory.staff(tenant);
    const memberHeaders = await t.login(member);
    const rename = await t.app.inject({ method: 'PATCH', url: `/api/staff/${member.id}`, headers, payload: { name: 'Nome Novo' } });
    expect(rename.json().name).toBe('Nome Novo');
    expect((await t.app.inject({ method: 'GET', url: '/api/me', headers: memberHeaders })).statusCode).toBe(200);

    const foreign = await t.factory.staff(other);
    for (const [method, url] of [
      ['GET', `/api/staff/${foreign.id}`],
      ['PATCH', `/api/staff/${foreign.id}`],
      ['POST', `/api/staff/${foreign.id}/disable`],
    ] as const) {
      const res = await t.app.inject({ method, url, headers, payload: method === 'PATCH' ? { name: 'Nome Invasor' } : undefined });
      expect(res.statusCode, `${method} ${url}`).toBe(404);
    }
    // Patients are not reachable through /api/staff.
    const patient = await t.factory.patient(tenant);
    expect((await t.app.inject({ method: 'GET', url: `/api/staff/${patient.id}`, headers })).statusCode).toBe(404);
  });
});
