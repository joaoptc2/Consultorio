import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineModule } from '../modules/types.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';

const journeyT = defineModule({
  key: 'journey',
  settingsSchema: z
    .object({
      welcomeTitle: z.string().min(2).max(80).default('Sua jornada'),
      showTimeline: z.boolean().default(true),
      internalCode: z.string().default('J-1'),
      reminders: z.object({ hoursBefore: z.number().int().min(1).max(72).default(24) }).prefault({}),
    })
    .prefault({}),
  clinicEditableSettings: ['welcomeTitle', 'showTimeline', 'reminders'],
});

const chatT = defineModule({
  key: 'chat',
  settingsSchema: z.object({ teamName: z.string().default('Equipe') }).prefault({}),
});

describe('clinic admin API', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ modules: [journeyT, chatT], rateLimit: false });
  });
  afterAll(async () => {
    await t.close();
  });

  it('lists enabled modules with only the clinic-editable settings', async () => {
    const tenant = await t.factory.tenant({ modules: { journey: { enabled: true, settings: { internalCode: 'X-9' } }, chat: false } });
    const admin = await t.login(await t.factory.admin(tenant));
    const res = await t.app.inject({ method: 'GET', url: '/api/admin/modules', headers: admin });
    expect(res.statusCode).toBe(200);
    expect(res.json().items).toEqual([
      {
        key: 'journey',
        name: expect.any(String),
        description: expect.any(String),
        settings: { welcomeTitle: 'Sua jornada', showTimeline: true, reminders: { hoursBefore: 24 } },
        clinicEditableSettings: ['welcomeTitle', 'showTimeline', 'reminders'],
      },
    ]);

    for (const role of ['staff', 'doctor', 'patient'] as const) {
      const user = role === 'patient' ? await t.factory.patient(tenant) : await t.factory.user(tenant, { role });
      const denied = await t.app.inject({ method: 'GET', url: '/api/admin/modules', headers: await t.login(user) });
      expect(denied.statusCode, role).toBe(403);
    }
    expect((await t.app.inject({ method: 'GET', url: '/api/admin/modules', headers: { host: tenant.host } })).statusCode).toBe(401);
  });

  it('returns the read-only clinic identity (domains primary first) to clinic admins only', async () => {
    const tenant = await t.factory.tenant({ modules: ['journey'] });
    const admin = await t.login(await t.factory.admin(tenant));
    const res = await t.app.inject({ method: 'GET', url: '/api/admin/clinic', headers: admin });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toMatchObject({ id: tenant.id, slug: tenant.slug, status: 'active', timezone: expect.any(String) });
    expect(body.domains.length).toBeGreaterThan(0);
    expect(body.domains[0]).toEqual({ domain: tenant.host, isPrimary: true });

    const staff = await t.login(await t.factory.user(tenant, { role: 'staff' }));
    expect((await t.app.inject({ method: 'GET', url: '/api/admin/clinic', headers: staff })).statusCode).toBe(403);
  });

  it('updates clinic-editable settings only (deep merge, validation, audit)', async () => {
    const tenant = await t.factory.tenant({ modules: ['journey'] });
    const adminUser = await t.factory.admin(tenant);
    const admin = await t.login(adminUser);
    const put = (key: string, payload: Record<string, unknown>) => t.app.inject({ method: 'PUT', url: `/api/admin/modules/${key}/settings`, headers: admin, payload });

    const ok = await put('journey', { welcomeTitle: 'Bem-vinda à sua jornada', reminders: { hoursBefore: 48 } });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().settings).toEqual({ welcomeTitle: 'Bem-vinda à sua jornada', showTimeline: true, reminders: { hoursBefore: 48 } });
    expect(await t.core.modules.getSettings(tenant.id, 'journey')).toMatchObject({ internalCode: 'J-1', reminders: { hoursBefore: 48 } });

    const forbidden = await put('journey', { internalCode: 'HACK' });
    expect(forbidden.statusCode).toBe(403);
    expect(forbidden.json().error.details).toMatchObject({ fields: ['internalCode'] });
    expect(await t.core.modules.getSettings(tenant.id, 'journey')).toMatchObject({ internalCode: 'J-1' });

    const invalid = await put('journey', { reminders: { hoursBefore: 500 } });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error.code).toBe('VALIDATION_ERROR');

    const disabled = await put('chat', { teamName: 'Time' });
    expect(disabled.statusCode).toBe(403);
    expect(disabled.json().error.code).toBe('MODULE_DISABLED');

    expect((await put('agenda', {})).statusCode).toBe(404);
    expect((await put('naoexiste', {})).statusCode).toBe(400);

    const logs = await t.app.inject({ method: 'GET', url: '/api/admin/audit-logs?action=clinic.module.', headers: admin });
    expect(logs.json().items).toHaveLength(1);
    expect(logs.json().items[0]).toMatchObject({
      actorType: 'user',
      actorId: adminUser.id,
      actorName: adminUser.name,
      action: 'clinic.module.settings_update',
      entity: 'module',
      entityId: 'journey',
      metadata: { fields: ['welcomeTitle', 'reminders'] },
    });
  });

  it('lists the audit log of the clinic only, paginated and filtered', async () => {
    const tenant = await t.factory.tenant();
    const other = await t.factory.tenant();
    const adminUser = await t.factory.admin(tenant);
    const admin = await t.login(adminUser);
    const staff = await t.factory.staff(tenant);
    const base = Date.now() - 60_000;
    const entries = [
      { action: 'patient.view', actorType: 'user' as const, actorId: staff.id, entity: 'user', entityId: 'p1' },
      { action: 'patient.view', actorType: 'user' as const, actorId: adminUser.id, entity: 'user', entityId: 'p2' },
      { action: 'patient.update', actorType: 'user' as const, actorId: staff.id, entity: 'user', entityId: 'p1' },
      { action: 'file.download', actorType: 'user' as const, actorId: staff.id, entity: 'file', entityId: 'f1' },
      { action: 'platform.theme.update', actorType: 'platform_admin' as const, actorId: '00000000-0000-4000-8000-000000000001', entity: 'tenant', entityId: tenant.id },
    ];
    for (const [i, e] of entries.entries()) {
      await t.core.audit.log({ tenantId: tenant.id, ip: '10.0.0.1', metadata: { i }, ...e });
      await t.db.$client`update audit_logs set created_at = ${new Date(base + i * 1000).toISOString()}::timestamptz where metadata->>'i' = ${String(i)}`;
    }
    await t.core.audit.log({ tenantId: other.id, actorType: 'system', action: 'patient.view' });

    const all = await t.app.inject({ method: 'GET', url: '/api/admin/audit-logs', headers: admin });
    expect(all.statusCode).toBe(200);
    expect(all.json()).toMatchObject({ total: 5, page: 1 });
    expect(all.json().items.map((i: { action: string }) => i.action)).toEqual([
      'platform.theme.update',
      'file.download',
      'patient.update',
      'patient.view',
      'patient.view',
    ]);
    // Platform operators are anonymous to the clinic.
    expect(all.json().items[0]).toMatchObject({ actorType: 'platform_admin', actorId: null, actorName: 'Plataforma' });
    expect(all.json().items[1]).toMatchObject({ actorName: staff.name, ip: '10.0.0.1' });

    const page2 = await t.app.inject({ method: 'GET', url: '/api/admin/audit-logs?page=2&pageSize=2', headers: admin });
    expect(page2.json()).toMatchObject({ total: 5, page: 2, pageSize: 2 });
    expect(page2.json().items.map((i: { action: string }) => i.action)).toEqual(['patient.update', 'patient.view']);

    const q = async (qs: string) => (await t.app.inject({ method: 'GET', url: `/api/admin/audit-logs?${qs}`, headers: admin })).json();
    expect((await q('action=patient.view')).total).toBe(2);
    expect((await q('action=patient.')).total).toBe(3);
    expect((await q('action=patient*')).total).toBe(3);
    expect((await q('action=patient_')).total).toBe(0);
    expect((await q(`actorId=${staff.id}`)).total).toBe(3);
    expect((await q('entity=file')).total).toBe(1);
    expect((await q('entity=user&entityId=p1')).total).toBe(2);
    expect((await q('actorType=platform_admin')).total).toBe(1);
    const from = new Date(base + 2500).toISOString();
    expect((await q(`from=${encodeURIComponent(from)}`)).total).toBe(2);
    const to = new Date(base + 1500).toISOString();
    expect((await q(`to=${encodeURIComponent(to)}`)).total).toBe(2);

    const bad = await t.app.inject({ method: 'GET', url: '/api/admin/audit-logs?from=ontem', headers: admin });
    expect(bad.statusCode).toBe(400);

    const staffDenied = await t.app.inject({ method: 'GET', url: '/api/admin/audit-logs', headers: await t.login(staff) });
    expect(staffDenied.statusCode).toBe(403);
  });
});
