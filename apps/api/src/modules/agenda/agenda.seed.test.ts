import { eq } from 'drizzle-orm';
import type { AgendaPatientAppointmentsResponse, AgendaRescheduleListResponse, AgendaStatsDto, AgendaTodayResponse } from '@jornada/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createModuleContext } from '../../core/context.js';
import { notifications } from '../../core/db/schema.js';
import { type TestApp, type TestTenant, type TestUser, buildTestApp } from '../../test/helpers.js';
import { agendaModule } from './index.js';
import { agendaAppointmentTypes, agendaAppointments, agendaLocations } from './schema.js';
import { BASE } from './test-utils.js';

let t: TestApp;
beforeAll(async () => {
  t = await buildTestApp();
});
afterAll(async () => {
  await t.close();
});

async function seed(tenant: TestTenant): Promise<void> {
  await agendaModule.seedDemo!(createModuleContext(t.core, 'agenda'), { id: tenant.id, slug: tenant.slug });
}

/** Tenant shaped like the demo clinic "fadel" (users found by the local part of their e-mail). */
async function fadel(): Promise<{ tenant: TestTenant; users: Record<string, TestUser> }> {
  const tenant = await t.factory.tenant({ name: 'Fadel Clinic', slug: 'fadel', timezone: 'America/Sao_Paulo', modules: { agenda: { enabled: true } } });
  const users: Record<string, TestUser> = {};
  users.admin = await t.factory.admin(tenant, { name: 'Marta Siqueira', email: 'admin@fadel.demo' });
  users.ana = await t.factory.staff(tenant, { name: 'Ana Ribeiro', email: 'ana@fadel.demo' });
  users.samir = await t.factory.doctor(tenant, { name: 'Dr. Samir Fádels', email: 'samir@fadel.demo' });
  users.samuel = await t.factory.doctor(tenant, { name: 'Dr. Samuel Fadel', email: 'samuel@fadel.demo' });
  users.helena = await t.factory.doctor(tenant, { name: 'Dra. Helena Duarte', email: 'helena@fadel.demo' });
  for (const [local, name] of [
    ['mariana', 'Mariana Costa'],
    ['juliana', 'Juliana Prado'],
    ['carla', 'Carla Mendes'],
    ['beatriz', 'Beatriz Lima'],
    ['fernanda', 'Fernanda Rocha'],
    ['paula', 'Paula Antunes'],
    ['livia', 'Lívia Santos'],
    ['gabriela', 'Gabriela Torres'],
    ['tatiane', 'Tatiane Reis'],
    ['renata', 'Renata Alves'],
    ['sofia', 'Sofia Martins'],
  ] as const) {
    users[local] = await t.factory.patient(tenant, { name, email: `${local}@fadel.demo` });
  }
  return { tenant, users };
}

describe('agenda — demo seed', () => {
  it('reproduces the prototype agenda relative to today, idempotently and silently', async () => {
    const { tenant, users } = await fadel();
    await seed(tenant);
    await seed(tenant);

    const types = await t.db.select().from(agendaAppointmentTypes).where(eq(agendaAppointmentTypes.tenantId, tenant.id));
    expect(types.map((x) => x.name)).toContain('Avaliação anestésica');
    expect(types).toHaveLength(8);
    expect(await t.db.select().from(agendaLocations).where(eq(agendaLocations.tenantId, tenant.id))).toHaveLength(2);
    const rows = await t.db.select().from(agendaAppointments).where(eq(agendaAppointments.tenantId, tenant.id));
    expect(rows.length).toBeGreaterThanOrEqual(20);
    expect(rows.every((r) => r.syncState === 'disabled' && r.origin === 'app')).toBe(true);
    // Nothing was sent to anyone.
    expect(await t.db.select().from(notifications).where(eq(notifications.tenantId, tenant.id))).toHaveLength(0);
    expect(t.jobs.pending()).toHaveLength(0);

    // No overlaps per professional among live appointments.
    const live = rows.filter((r) => r.status !== 'cancelled');
    for (const a of live) {
      for (const b of live) {
        if (a.id >= b.id || a.professionalId !== b.professionalId) continue;
        const overlap = a.startsAt < b.endsAt && b.startsAt < a.endsAt;
        expect(overlap, `${a.title} × ${b.title}`).toBe(false);
      }
    }

    const sh = await t.login(users.ana!);
    const today = (await t.app.inject({ method: 'GET', url: `${BASE}/today`, headers: sh })).json() as AgendaTodayResponse;
    const todayLabels = today.items.map((i) => `${i.patient?.name ?? '-'}|${i.label}`);
    expect(todayLabels).toEqual(
      expect.arrayContaining([
        'Tatiane Reis|Consulta de planejamento',
        'Lívia Santos|Primeira consulta',
        'Beatriz Lima|Retorno pós-operatório',
        'Juliana Prado|Avaliação anestésica',
      ]),
    );
    const stats = (await t.app.inject({ method: 'GET', url: `${BASE}/stats`, headers: sh })).json() as AgendaStatsDto;
    expect(stats.surgeriesNextWeek.total).toBeGreaterThanOrEqual(2);
    expect(stats.openRescheduleRequests).toBe(1);
    const requests = (await t.app.inject({ method: 'GET', url: `${BASE}/reschedule-requests`, headers: sh })).json() as AgendaRescheduleListResponse;
    expect(requests.items[0]).toMatchObject({ patient: { name: 'Renata Alves' }, preferredPeriods: 'Manhãs, quinta ou sexta' });

    // Mariana's patient screen: anesthetic evaluation waiting for confirmation, surgery, returns.
    const mine = (await t.app.inject({ method: 'GET', url: `${BASE}/me/appointments`, headers: await t.login(users.mariana!) })).json() as AgendaPatientAppointmentsResponse;
    expect(mine.upcoming.map((a) => a.typeName)).toEqual(['Avaliação anestésica', 'Cirurgia', 'Retorno de 7 dias', 'Retorno de 30 dias']);
    expect(mine.upcoming[0]).toMatchObject({ status: 'pending_confirmation', canConfirm: true, professional: { name: 'Dra. Helena Duarte' } });
    expect(mine.upcoming[1]).toMatchObject({ label: 'Cirurgia · Mastopexia com prótese', location: { name: 'Hospital Vila Serena' } });
    expect(mine.upcoming[1]!.admissionAt).not.toBeNull();
    expect(mine.recent).toHaveLength(1);
  });

  it('other tenants get only the generic catalog', async () => {
    const tenant = await t.factory.tenant({ name: 'Clínica Nova', modules: { agenda: { enabled: true } } });
    await seed(tenant);
    expect(await t.db.select().from(agendaAppointmentTypes).where(eq(agendaAppointmentTypes.tenantId, tenant.id))).toHaveLength(7);
    expect(await t.db.select().from(agendaAppointments).where(eq(agendaAppointments.tenantId, tenant.id))).toHaveLength(0);
  });
});
