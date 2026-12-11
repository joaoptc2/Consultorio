/**
 * Regressions found in the independent review of the agenda module: concurrency of the conflict
 * check, reschedule requests under load, revision bumps (Google push guard), restoring a
 * non-blocking status and the privacy of imported Google titles.
 */
import { and, eq } from 'drizzle-orm';
import type { AgendaAppointmentDto, AgendaRescheduleRequestDto } from '@jornada/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { agendaAppointments, agendaCalendarLinks, agendaExternalEvents, agendaGoogleConnections, agendaRescheduleRequests } from './schema.js';
import { createCase, createTemplate } from '../journey/test-utils.js';
import { BASE, agendaWorld, at, consultBody, createAppointment, iso, privacySettings } from './test-utils.js';

let t: TestApp;
beforeAll(async () => {
  t = await buildTestApp();
});
afterAll(async () => {
  await t.close();
});

describe('agenda — review regressions', () => {
  it('simultaneous bookings of the same slot: exactly one wins, the others get 409', async () => {
    const w = await agendaWorld(t);
    const h = await t.login(w.staff);
    const patients = [w.patient, w.otherPatient, ...(await Promise.all([1, 2, 3].map((i) => t.factory.patient(w.tenant, { name: `Paciente ${i}` }))))];
    const results = await Promise.all(
      patients.map((p) => t.app.inject({ method: 'POST', url: `${BASE}/appointments`, headers: h, payload: { ...consultBody(w, 3, '09:00'), patientId: p.id } })),
    );
    const codes = results.map((r) => r.statusCode).sort();
    expect(codes).toEqual([201, 409, 409, 409, 409]);
    for (const r of results.filter((x) => x.statusCode === 409)) expect(r.json().error.code).toBe('AGENDA_CONFLICT');
    const rows = await t.db
      .select({ id: agendaAppointments.id })
      .from(agendaAppointments)
      .where(and(eq(agendaAppointments.tenantId, w.tenant.id), eq(agendaAppointments.professionalId, w.doctor.id)));
    expect(rows).toHaveLength(1);
  });

  it('simultaneous moves of two appointments into the same slot: only one is accepted', async () => {
    const w = await agendaWorld(t);
    const a = await createAppointment(t, w, consultBody(w, 3, '08:00'));
    const b = await createAppointment(t, w, { ...consultBody(w, 3, '14:00'), patientId: w.otherPatient.id });
    const h = await t.login(w.staff);
    const target = { startsAt: iso(at(3, '11:00')) };
    const [ra, rb] = await Promise.all([
      t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${a.id}`, headers: h, payload: target }),
      t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${b.id}`, headers: h, payload: target }),
    ]);
    expect([ra.statusCode, rb.statusCode].sort()).toEqual([200, 409]);
  });

  it('restoring a "não compareceu" appointment re-checks the slot (409 unless forced)', async () => {
    const w = await agendaWorld(t);
    const h = await t.login(w.staff);
    const a = await createAppointment(t, w, consultBody(w, 2, '10:00'));
    const noShow = await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${a.id}`, headers: h, payload: { status: 'no_show' } });
    expect(noShow.statusCode, noShow.body).toBe(200);
    // The freed slot was booked for someone else.
    const b = await createAppointment(t, w, { ...consultBody(w, 2, '10:00'), patientId: w.otherPatient.id });

    const restore = await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${a.id}`, headers: h, payload: { status: 'confirmed' } });
    expect(restore.statusCode).toBe(409);
    expect(restore.json().error.details.conflicts).toEqual([expect.objectContaining({ id: b.id })]);

    const forced = await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${a.id}`, headers: h, payload: { status: 'confirmed', force: true } });
    expect(forced.statusCode, forced.body).toBe(200);
    expect((forced.json() as AgendaAppointmentDto).status).toBe('confirmed');

    // Moving an appointment while it stays "não compareceu" does not occupy the agenda.
    const c = await createAppointment(t, w, { ...consultBody(w, 2, '15:00'), patientId: w.otherPatient.id });
    await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${c.id}`, headers: h, payload: { status: 'no_show' } });
    const moved = await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${c.id}`, headers: h, payload: { startsAt: iso(at(2, '10:00')) } });
    expect(moved.statusCode, moved.body).toBe(200);
  });

  it('concurrent edits never reuse a revision (the Google push guard relies on it)', async () => {
    const w = await agendaWorld(t);
    const a = await createAppointment(t, w, consultBody(w, 4, '09:00'));
    const [before] = await t.db.select({ revision: agendaAppointments.revision }).from(agendaAppointments).where(eq(agendaAppointments.id, a.id));
    const h = await t.login(w.staff);
    const notes = ['um', 'dois', 'três', 'quatro', 'cinco', 'seis'];
    const results = await Promise.all(notes.map((n) => t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${a.id}`, headers: h, payload: { notes: n } })));
    for (const r of results) expect(r.statusCode, r.body).toBe(200);
    const [after] = await t.db.select({ revision: agendaAppointments.revision }).from(agendaAppointments).where(eq(agendaAppointments.id, a.id));
    expect(after!.revision).toBe(before!.revision + notes.length);
  });

  it('resolving a request works when the clinic has more than 200 requests in its history', async () => {
    const w = await agendaWorld(t);
    const a = await createAppointment(t, w, consultBody(w, 5, '09:00'));
    const old = Date.now() - 400 * 86_400_000;
    await t.db.insert(agendaRescheduleRequests).values(
      Array.from({ length: 210 }, (_, i) => ({
        tenantId: w.tenant.id,
        appointmentId: a.id,
        patientId: w.patient.id,
        message: `Pedido antigo ${i}`,
        status: 'resolved',
        resolution: 'kept',
        createdAt: new Date(old + i * 60_000),
        resolvedAt: new Date(old + i * 60_000 + 30_000),
      })),
    );
    const ph = await t.login(w.patient);
    const req = await t.app.inject({ method: 'POST', url: `${BASE}/me/appointments/${a.id}/reschedule`, headers: ph, payload: { message: 'Preciso remarcar' } });
    expect(req.statusCode, req.body).toBe(200);

    const h = await t.login(w.staff);
    const open = await t.app.inject({ method: 'GET', url: `${BASE}/reschedule-requests`, headers: h, query: { status: 'open' } });
    const [pending] = open.json().items as AgendaRescheduleRequestDto[];
    expect(pending).toMatchObject({ message: 'Preciso remarcar', status: 'open' });

    const resolved = await t.app.inject({ method: 'POST', url: `${BASE}/reschedule-requests/${pending!.id}/resolve`, headers: h, payload: { resolution: 'kept' } });
    expect(resolved.statusCode, resolved.body).toBe(200);
    expect(resolved.json()).toMatchObject({ id: pending!.id, status: 'resolved', resolution: 'kept' });

    // "Todos" lists the newest first.
    const all = await t.app.inject({ method: 'GET', url: `${BASE}/reschedule-requests`, headers: h, query: { status: 'all' } });
    expect((all.json().items as AgendaRescheduleRequestDto[])[0]!.id).toBe(pending!.id);
  });

  it('simultaneous reschedule requests of the patient keep one open request (no 500)', async () => {
    const w = await agendaWorld(t);
    const a = await createAppointment(t, w, consultBody(w, 6, '09:00'));
    const ph = await t.login(w.patient);
    const results = await Promise.all(
      ['primeiro', 'segundo', 'terceiro'].map((m) => t.app.inject({ method: 'POST', url: `${BASE}/me/appointments/${a.id}/reschedule`, headers: ph, payload: { message: m } })),
    );
    for (const r of results) expect(r.statusCode, r.body).toBe(200);
    const open = await t.db
      .select()
      .from(agendaRescheduleRequests)
      .where(and(eq(agendaRescheduleRequests.tenantId, w.tenant.id), eq(agendaRescheduleRequests.appointmentId, a.id), eq(agendaRescheduleRequests.status, 'open')));
    expect(open).toHaveLength(1);
  });

  it('two team members resolving the same request: one succeeds, the other gets 409', async () => {
    const w = await agendaWorld(t);
    const a = await createAppointment(t, w, consultBody(w, 6, '15:00'));
    const ph = await t.login(w.patient);
    await t.app.inject({ method: 'POST', url: `${BASE}/me/appointments/${a.id}/reschedule`, headers: ph, payload: { message: 'Pode ser outro dia?' } });
    const [req] = await t.db.select().from(agendaRescheduleRequests).where(and(eq(agendaRescheduleRequests.tenantId, w.tenant.id), eq(agendaRescheduleRequests.appointmentId, a.id)));
    const [h1, h2] = [await t.login(w.staff), await t.login(w.admin)];
    const results = await Promise.all(
      [h1, h2].map((h) => t.app.inject({ method: 'POST', url: `${BASE}/reschedule-requests/${req!.id}/resolve`, headers: h, payload: { resolution: 'kept' } })),
    );
    expect(results.map((r) => r.statusCode).sort()).toEqual([200, 409]);
    const kept = t.push.forUser(w.patient.id).filter((p) => p.message.title === 'Horário mantido');
    expect(kept).toHaveLength(1);
  });

  it('titles imported with privacy "full" are hidden once the clinic changes the privacy mode', async () => {
    const w = await agendaWorld(t, { settings: privacySettings('full') });
    const [conn] = await t.db.insert(agendaGoogleConnections).values({ tenantId: w.tenant.id, ownerUserId: w.doctor.id, googleEmail: 'samir@gmail.test' }).returning();
    const [link] = await t.db
      .insert(agendaCalendarLinks)
      .values({ tenantId: w.tenant.id, professionalId: w.doctor.id, connectionId: conn!.id, googleCalendarId: 'samir@gmail.test' })
      .returning();
    await t.db
      .insert(agendaExternalEvents)
      .values({ tenantId: w.tenant.id, calendarLinkId: link!.id, professionalId: w.doctor.id, googleEventId: 'g-private', title: 'Dentista (pessoal)', startsAt: at(5, '12:00'), endsAt: at(5, '13:00') });
    const h = await t.login(w.staff);
    const range = { from: iso(at(4, '00:00')), to: iso(at(7, '00:00')) };
    const list = async () => (await t.app.inject({ method: 'GET', url: `${BASE}/external-events`, headers: h, query: range })).json().items as { title: string | null }[];
    const conflictTitle = async () =>
      (await t.app.inject({ method: 'POST', url: `${BASE}/appointments`, headers: h, payload: consultBody(w, 5, '12:30') })).json().error.details.conflicts[0].title as string;

    expect((await list())[0]!.title).toBe('Dentista (pessoal)');
    expect(await conflictTitle()).toBe('Dentista (pessoal)');

    await t.factory.enableModule(w.tenant.id, 'agenda', { googleEventPrivacy: 'name_and_type' });
    expect((await list())[0]!.title).toBeNull();
    expect(await conflictTitle()).toBe('Ocupado');
  });
  it('caseId must be a journey case of the same clinic and patient (SEC-11)', async () => {
    const w = await agendaWorld(t, { modules: ['journey'] });
    const other = await agendaWorld(t, { modules: ['journey'], name: 'Clínica Aurora' });
    const caseOf = async (world: typeof w, patientId: string) =>
      (await createCase(t, world.staff, { patientId, procedureName: 'Lipoaspiração', templateId: await createTemplate(t, world.admin), surgeonId: world.doctor.id, surgeryAt: null })).id;
    const mine = await caseOf(w, w.patient.id);
    const otherPatientCase = await caseOf(w, w.otherPatient.id);
    const otherTenantCase = await caseOf(other, other.patient.id);
    const h = await t.login(w.admin);
    const surgery = (caseId: string) => ({
      patientId: w.patient.id,
      professionalId: w.doctor.id,
      typeId: w.types.surgery.id,
      startsAt: iso(at(10, '07:00')),
      locationId: w.hospital.id,
      caseId,
    });

    for (const caseId of [otherTenantCase, otherPatientCase, '00000000-0000-4000-8000-000000000000']) {
      const res = await t.app.inject({ method: 'POST', url: `${BASE}/appointments`, headers: h, payload: surgery(caseId) });
      expect(res.statusCode, res.body).toBe(400);
      expect(res.json().error.code).toBe('AGENDA_INVALID_CASE');
    }
    expect(await t.db.select().from(agendaAppointments).where(eq(agendaAppointments.tenantId, w.tenant.id))).toHaveLength(0);

    const ok = await t.app.inject({ method: 'POST', url: `${BASE}/appointments`, headers: h, payload: surgery(mine) });
    expect(ok.statusCode, ok.body).toBe(201);
    const appt = ok.json() as AgendaAppointmentDto;
    expect(appt.caseId).toBe(mine);

    // Update: another patient's case is refused; changing the patient drops the old case.
    const bad = await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${appt.id}`, headers: h, payload: { caseId: otherPatientCase } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('AGENDA_INVALID_CASE');
    const keepCaseNewPatient = await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${appt.id}`, headers: h, payload: { patientId: w.otherPatient.id, caseId: mine } });
    expect(keepCaseNewPatient.statusCode).toBe(400);
    const moved = await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${appt.id}`, headers: h, payload: { patientId: w.otherPatient.id } });
    expect(moved.statusCode, moved.body).toBe(200);
    expect((moved.json() as AgendaAppointmentDto).caseId).toBeNull();
    const linked = await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${appt.id}`, headers: h, payload: { caseId: otherPatientCase } });
    expect(linked.statusCode, linked.body).toBe(200);
    expect((linked.json() as AgendaAppointmentDto).caseId).toBe(otherPatientCase);
  });
});
