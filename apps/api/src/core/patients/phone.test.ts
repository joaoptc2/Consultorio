import { and, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toE164 } from '@jornada/shared';
import { auditLogs, users } from '../db/schema.js';
import type { DomainEvents } from '../events/types.js';
import { anonymizePatient } from '../privacy/data.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';

/** Inputs shared by the SQL backfill (`core_phone_to_e164`) and the TypeScript `toE164` parity check. */
const PARITY_CORPUS = [
  '(11) 98888-7777',
  '11988887777',
  '1188887777',
  '11 8888-7777',
  '+55 11 98888-7777',
  '+5511988887777',
  '5511988887777',
  '551188887777',
  '0055 11 98888-7777',
  '011 98888-7777',
  '0 21 11 98888-7777',
  '021 11 98888-7777',
  '  (21) 3333-4444 ',
  '+1 415 555 2671',
  '14155552671',
  '351912345678',
  '+351 912 345 678',
  '98888-7777',
  '988887777',
  '123',
  '',
  '   ',
  '(10) 98888-7777',
  '(01) 98888-7777',
  '11 1888-7777',
  '11 88888-7777',
  '+55 10 98888-7777',
  '+0055119',
  '11+988887777',
  'abc 11 98888-7777',
  '11.98888.7777',
  '11/98888-7777',
  '+5511988887777999',
  '1234567890123456',
  '0000000000',
  '55 11 98888-7777',
];

describe('patient phone (E.164)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  async function phoneRow(id: string): Promise<{ phone: string | null; phoneE164: string | null }> {
    const [row] = await t.db.select({ phone: users.phone, phoneE164: users.phoneE164 }).from(users).where(eq(users.id, id));
    return row!;
  }

  it('keeps the SQL backfill function in agreement with toE164()', async () => {
    for (const input of PARITY_CORPUS) {
      const rows = await t.db.execute<{ e164: string | null }>(sql`select core_phone_to_e164(${input}) as e164`);
      expect({ input, e164: rows[0]!.e164 }).toEqual({ input, e164: toE164(input) });
    }
    const nullRow = await t.db.execute<{ e164: string | null }>(sql`select core_phone_to_e164(null) as e164`);
    expect(nullRow[0]!.e164).toBeNull();
  });

  it('stores phone_e164 when staff creates and edits a patient, and emits user.phone.changed', async () => {
    const tenant = await t.factory.tenant();
    const staff = await t.factory.staff(tenant);
    const headers = await t.login(staff);
    const changes: DomainEvents['user.phone.changed'][] = [];
    const off = t.core.events.on('user.phone.changed', (e) => {
      changes.push(e);
    });

    const res = await t.app.inject({
      method: 'POST',
      url: '/api/patients',
      headers,
      payload: { name: 'Mariana Costa', email: 'mariana@exemplo.test', phone: '(11) 98888-7777' },
    });
    expect(res.statusCode).toBe(201);
    const patient = res.json();
    expect(patient).toMatchObject({ phone: '11988887777', phoneE164: '+5511988887777' });
    expect(await phoneRow(patient.id)).toEqual({ phone: '11988887777', phoneE164: '+5511988887777' });

    // Notes only: phone untouched, no event.
    await t.app.inject({ method: 'PATCH', url: `/api/patients/${patient.id}`, headers, payload: { notes: 'x' } });
    expect(changes).toHaveLength(0);

    const patched = await t.app.inject({ method: 'PATCH', url: `/api/patients/${patient.id}`, headers, payload: { phone: '+55 21 3333-4444' } });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().phoneE164).toBe('+552133334444');
    expect(changes).toEqual([
      {
        tenantId: tenant.id,
        userId: patient.id,
        role: 'patient',
        phoneE164: '+552133334444',
        previousPhoneE164: '+5511988887777',
        changedBy: staff.id,
      },
    ]);

    // Same number in another format: no change event.
    await t.app.inject({ method: 'PATCH', url: `/api/patients/${patient.id}`, headers, payload: { phone: '2133334444' } });
    expect(changes).toHaveLength(1);

    const cleared = await t.app.inject({ method: 'PATCH', url: `/api/patients/${patient.id}`, headers, payload: { phone: null } });
    expect(cleared.json()).toMatchObject({ phone: null, phoneE164: null });
    expect(changes.at(-1)).toMatchObject({ phoneE164: null, previousPhoneE164: '+552133334444' });

    // The audit trail never carries the derived column.
    const updates = await t.db
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(and(eq(auditLogs.action, 'patient.update'), eq(auditLogs.entityId, patient.id)));
    for (const u of updates) expect(JSON.stringify(u.metadata)).not.toContain('phoneE164');
    off();
  });

  it('rejects phones that cannot be normalized', async () => {
    const tenant = await t.factory.tenant();
    const headers = await t.login(await t.factory.staff(tenant));
    for (const phone of ['98888-7777', '(10) 98888-7777', '123']) {
      const res = await t.app.inject({ method: 'POST', url: '/api/patients', headers, payload: { name: 'Fulana Teste', email: 'f@exemplo.test', phone } });
      expect({ phone, status: res.statusCode }).toEqual({ phone, status: 400 });
    }
  });

  it('syncs phone_e164 on /api/me, /api/staff and the platform admin paths', async () => {
    const tenant = await t.factory.tenant();
    const admin = await t.factory.admin(tenant);
    const patient = await t.factory.patient(tenant, { phone: '11988887777' });
    expect(patient.phoneE164).toBe('+5511988887777');
    const changes: DomainEvents['user.phone.changed'][] = [];
    const off = t.core.events.on('user.phone.changed', (e) => {
      changes.push(e);
    });

    const me = await t.app.inject({ method: 'PATCH', url: '/api/me', headers: await t.login(patient), payload: { phone: '(11) 97777-6666' } });
    expect(me.statusCode).toBe(200);
    expect(await phoneRow(patient.id)).toEqual({ phone: '11977776666', phoneE164: '+5511977776666' });
    expect(changes).toEqual([
      expect.objectContaining({ userId: patient.id, phoneE164: '+5511977776666', previousPhoneE164: '+5511988887777', changedBy: patient.id }),
    ]);

    const adminHeaders = await t.login(admin);
    const created = await t.app.inject({
      method: 'POST',
      url: '/api/staff',
      headers: adminHeaders,
      payload: { name: 'Nova Equipe', email: 'nova@exemplo.test', role: 'staff', phone: '21 3333-4444' },
    });
    expect(created.statusCode).toBe(201);
    expect((await phoneRow(created.json().id)).phoneE164).toBe('+552133334444');
    const patched = await t.app.inject({ method: 'PATCH', url: `/api/staff/${created.json().id}`, headers: adminHeaders, payload: { phone: null } });
    expect(patched.statusCode).toBe(200);
    expect(await phoneRow(created.json().id)).toEqual({ phone: null, phoneE164: null });
    expect(changes.at(-1)).toMatchObject({ userId: created.json().id, role: 'staff', phoneE164: null, previousPhoneE164: '+552133334444' });

    const ops = await t.factory.platformAdmin();
    const opsHeaders = await t.loginPlatform(ops);
    const added = await t.app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenant.id}/admins`,
      headers: opsHeaders,
      payload: { name: 'Outra Gestora', email: 'gestora@exemplo.test', phone: '+55 (31) 99999-0000' },
    });
    expect(added.statusCode).toBeLessThan(300);
    const [row] = await t.db
      .select({ phoneE164: users.phoneE164 })
      .from(users)
      .where(and(eq(users.tenantId, tenant.id), eq(users.email, 'gestora@exemplo.test')));
    expect(row!.phoneE164).toBe('+5531999990000');
    off();
  });

  it('clears phone_e164 when a patient is anonymized', async () => {
    const tenant = await t.factory.tenant();
    const patient = await t.factory.patient(tenant, { phone: '11988887777' });
    await anonymizePatient(t.core, tenant.id, patient.id);
    expect(await phoneRow(patient.id)).toEqual({ phone: null, phoneE164: null });
  });

  it('looks up patients by phone (with and without the 9th digit) and audits matches', async () => {
    const tenant = await t.factory.tenant();
    const other = await t.factory.tenant();
    const staff = await t.factory.staff(tenant);
    const headers = await t.login(staff);
    const a = await t.factory.patient(tenant, { name: 'Ana Nove', phone: '11988887777' });
    const b = await t.factory.patient(tenant, { name: 'Bia Oito', phone: '1188887777' });
    const c = await t.factory.patient(tenant, { name: 'Carla Inativa', phone: '+55 11 98888-7777', status: 'disabled' });
    await t.factory.patient(tenant, { name: 'Outro Número', phone: '11977776666' });
    await t.factory.staff(tenant, { name: 'Equipe Mesmo Número', phone: '11988887777' });
    await t.factory.patient(other, { name: 'Outra Clínica', phone: '11988887777' });

    const res = await t.app.inject({ method: 'GET', url: `/api/patients/phone-lookup?phone=${encodeURIComponent('(11) 98888-7777')}`, headers });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.phoneE164).toBe('+5511988887777');
    expect(body.duplicates.map((d: { id: string }) => d.id).sort()).toEqual([a.id, b.id, c.id].sort());
    expect(body.duplicates.find((d: { id: string }) => d.id === c.id)).toEqual({ id: c.id, name: 'Carla Inativa', status: 'disabled' });

    const excluding = await t.app.inject({ method: 'GET', url: `/api/patients/phone-lookup?phone=1188887777&excludeId=${a.id}`, headers });
    expect(excluding.json().phoneE164).toBe('+551188887777');
    expect(excluding.json().duplicates.map((d: { id: string }) => d.id).sort()).toEqual([b.id, c.id].sort());

    const invalid = await t.app.inject({ method: 'GET', url: '/api/patients/phone-lookup?phone=123', headers });
    expect(invalid.json()).toEqual({ phoneE164: null, duplicates: [] });
    const none = await t.app.inject({ method: 'GET', url: '/api/patients/phone-lookup?phone=21999990000', headers });
    expect(none.json()).toEqual({ phoneE164: '+5521999990000', duplicates: [] });

    const audits = await t.db
      .select({ metadata: auditLogs.metadata, actorId: auditLogs.actorId })
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, tenant.id), eq(auditLogs.action, 'patient.phone_lookup')));
    expect(audits).toHaveLength(2);
    expect(audits[0]!.actorId).toBe(staff.id);
    for (const audit of audits) {
      expect(JSON.stringify(audit.metadata)).not.toMatch(/8888|7777/);
    }

    // Patients cannot use it.
    const asPatient = await t.app.inject({ method: 'GET', url: '/api/patients/phone-lookup?phone=11988887777', headers: await t.login(a) });
    expect(asPatient.statusCode).toBe(403);
  });
});
