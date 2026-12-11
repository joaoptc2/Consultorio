import { and, eq } from 'drizzle-orm';
import type { AgendaAppointmentTypeDto, AgendaLocationDto, AgendaLocationListResponse, AgendaTypeListResponse } from '@jornada/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLogs } from '../../core/db/schema.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { BASE, agendaWorld, consultBody, createAppointment } from './test-utils.js';

let t: TestApp;
beforeAll(async () => {
  t = await buildTestApp();
});
afterAll(async () => {
  await t.close();
});

describe('agenda — catalog (types and locations)', () => {
  it('admin creates, edits, orders and deletes appointment types; the team only reads', async () => {
    const w = await agendaWorld(t);
    const ah = await t.login(w.admin);

    const created = await t.app.inject({ method: 'POST', url: `${BASE}/types`, headers: ah, payload: { name: '  Drenagem linfática ', kind: 'other' } });
    expect(created.statusCode).toBe(201);
    const type = created.json() as AgendaAppointmentTypeDto;
    expect(type).toMatchObject({ name: 'Drenagem linfática', kind: 'other', defaultDurationMin: 60, requiresConfirmation: true, active: true, order: 4 });

    const dup = await t.app.inject({ method: 'POST', url: `${BASE}/types`, headers: ah, payload: { name: 'Drenagem linfática', kind: 'other' } });
    expect(dup.statusCode).toBe(400);
    expect(dup.json().error.details).toEqual([{ path: 'body.name', message: 'Já existe um tipo com este nome.' }]);

    const bad = await t.app.inject({ method: 'POST', url: `${BASE}/types`, headers: ah, payload: { name: 'X', kind: 'massage', defaultDurationMin: 2 } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.details.map((d: { path: string }) => d.path).sort()).toEqual(['body.defaultDurationMin', 'body.kind', 'body.name']);

    const patched = await t.app.inject({
      method: 'PATCH',
      url: `${BASE}/types/${type.id}`,
      headers: ah,
      payload: { defaultDurationMin: 45, requiresConfirmation: false, order: 0 },
    });
    expect(patched.statusCode).toBe(200);
    expect(patched.json()).toMatchObject({ defaultDurationMin: 45, requiresConfirmation: false, order: 0 });
    const rename = await t.app.inject({ method: 'PATCH', url: `${BASE}/types/${type.id}`, headers: ah, payload: { name: 'cirurgia' } });
    expect(rename.statusCode, 'names are unique case-insensitively').toBe(400);

    // Team (staff, doctor) reads the active list ordered; cannot write.
    for (const user of [w.staff, w.doctor]) {
      const h = await t.login(user);
      const list = (await t.app.inject({ method: 'GET', url: `${BASE}/types`, headers: h })).json() as AgendaTypeListResponse;
      // order 0 ties with "Cirurgia" → alphabetical.
      expect(list.items.slice(0, 2).map((x) => x.name)).toEqual(['Cirurgia', 'Drenagem linfática']);
      expect(list.items).toHaveLength(5);
      const write = await t.app.inject({ method: 'POST', url: `${BASE}/types`, headers: h, payload: { name: 'Outro tipo', kind: 'other' } });
      expect(write.statusCode).toBe(403);
      const del = await t.app.inject({ method: 'DELETE', url: `${BASE}/types/${type.id}`, headers: h });
      expect(del.statusCode).toBe(403);
    }
    const asPatient = await t.app.inject({ method: 'GET', url: `${BASE}/types`, headers: await t.login(w.patient) });
    expect(asPatient.statusCode).toBe(403);

    // Unused → deleted.
    const del = await t.app.inject({ method: 'DELETE', url: `${BASE}/types/${type.id}`, headers: ah });
    expect(del.json()).toEqual({ deleted: true, deactivated: false });
    const audit = await t.db
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, w.tenant.id), eq(auditLogs.entityId, type.id)));
    expect(audit.map((a) => a.action).sort()).toEqual(['agenda.type.create', 'agenda.type.delete', 'agenda.type.update']);
  });

  it('in-use types and locations are deactivated (kept for history) instead of deleted', async () => {
    const w = await agendaWorld(t);
    const ah = await t.login(w.admin);
    const appt = await createAppointment(t, w, consultBody(w, 3, '10:00'));

    const delType = await t.app.inject({ method: 'DELETE', url: `${BASE}/types/${w.types.consult.id}`, headers: ah });
    expect(delType.json()).toEqual({ deleted: false, deactivated: true });
    const delLoc = await t.app.inject({ method: 'DELETE', url: `${BASE}/locations/${w.clinic.id}`, headers: ah });
    expect(delLoc.json()).toEqual({ deleted: false, deactivated: true });

    const active = (await t.app.inject({ method: 'GET', url: `${BASE}/types`, headers: ah })).json() as AgendaTypeListResponse;
    expect(active.items.map((x) => x.id)).not.toContain(w.types.consult.id);
    const all = (await t.app.inject({ method: 'GET', url: `${BASE}/types?includeInactive=true`, headers: ah })).json() as AgendaTypeListResponse;
    expect(all.items.find((x) => x.id === w.types.consult.id)?.active).toBe(false);

    // Existing appointments keep their type/location; new ones cannot use inactive items.
    const detail = await t.app.inject({ method: 'GET', url: `${BASE}/appointments/${appt.id}`, headers: ah });
    expect(detail.json()).toMatchObject({ typeId: w.types.consult.id, typeName: 'Primeira consulta', location: { id: w.clinic.id, active: false } });
    const res = await t.app.inject({ method: 'POST', url: `${BASE}/appointments`, headers: ah, payload: consultBody(w, 4, '10:00') });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.details[0].path).toBe('body.typeId');
    const res2 = await t.app.inject({ method: 'POST', url: `${BASE}/appointments`, headers: ah, payload: consultBody(w, 4, '10:00', { typeId: w.types.ret.id }) });
    expect(res2.statusCode).toBe(400);
    expect(res2.json().error.details[0].path).toBe('body.locationId');
    // …but editing the old appointment without touching type/location still works.
    const notes = await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${appt.id}`, headers: ah, payload: { notes: 'Trazer exames.' } });
    expect(notes.statusCode).toBe(200);
  });

  it('admin manages locations; validation and tenant isolation', async () => {
    const w = await agendaWorld(t);
    const other = await agendaWorld(t, { name: 'Clínica Aurora' });
    const ah = await t.login(w.admin);

    const created = await t.app.inject({
      method: 'POST',
      url: `${BASE}/locations`,
      headers: ah,
      payload: { name: 'Centro cirúrgico Jardins', address: '', kind: 'hospital' },
    });
    expect(created.statusCode).toBe(201);
    const loc = created.json() as AgendaLocationDto;
    expect(loc).toMatchObject({ name: 'Centro cirúrgico Jardins', address: null, kind: 'hospital', active: true });

    const patched = await t.app.inject({ method: 'PATCH', url: `${BASE}/locations/${loc.id}`, headers: ah, payload: { address: 'Rua Augusta, 10', active: false } });
    expect(patched.json()).toMatchObject({ address: 'Rua Augusta, 10', active: false });
    const dup = await t.app.inject({ method: 'POST', url: `${BASE}/locations`, headers: ah, payload: { name: 'fadel clinic' } });
    expect(dup.statusCode).toBe(400);
    expect(dup.json().error.details[0]).toEqual({ path: 'body.name', message: 'Já existe um local com este nome.' });

    // Another clinic's ids are invisible.
    const foreign = await t.app.inject({ method: 'PATCH', url: `${BASE}/locations/${other.clinic.id}`, headers: ah, payload: { name: 'Hack' } });
    expect(foreign.statusCode).toBe(404);
    const foreignDel = await t.app.inject({ method: 'DELETE', url: `${BASE}/types/${other.types.consult.id}`, headers: ah });
    expect(foreignDel.statusCode).toBe(404);
    const list = (await t.app.inject({ method: 'GET', url: `${BASE}/locations?includeInactive=true`, headers: ah })).json() as AgendaLocationListResponse;
    expect(list.items.map((l) => l.name).sort()).toEqual(['Centro cirúrgico Jardins', 'Fadel Clinic', 'Hospital Vila Serena']);

    const del = await t.app.inject({ method: 'DELETE', url: `${BASE}/locations/${loc.id}`, headers: ah });
    expect(del.json()).toEqual({ deleted: true, deactivated: false });
  });
});
