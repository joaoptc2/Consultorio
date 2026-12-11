import { and, eq } from 'drizzle-orm';
import type {
  AgendaAppointmentDetail,
  AgendaAppointmentDto,
  AgendaAvailabilityResponse,
  AgendaConflictErrorDetails,
  AgendaPatientAppointmentsStaffResponse,
  AgendaProfessionalListResponse,
} from '@jornada/shared';
import { AGENDA_SOCKET_EVENTS } from '@jornada/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLogs } from '../../core/db/schema.js';
import type { DomainEvents } from '../../core/events/types.js';
import { rooms } from '../../core/realtime/types.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { agendaExternalEvents, agendaCalendarLinks, agendaGoogleConnections } from './schema.js';
import { BASE, TZ, agendaWorld, at, consultBody, createAppointment, iso } from './test-utils.js';
import { localDateKey } from './time.js';

let t: TestApp;
beforeAll(async () => {
  t = await buildTestApp();
});
afterAll(async () => {
  await t.close();
});

function captureEvents() {
  const events: DomainEvents['agenda.appointment.changed'][] = [];
  const off = t.core.events.on('agenda.appointment.changed', (e) => {
    events.push(e);
  });
  return { events, off };
}

describe('agenda — appointments (team)', () => {
  it('creates a consultation with type defaults, emits the domain event and realtime, audits', async () => {
    const w = await agendaWorld(t);
    const cap = captureEvents();
    try {
      const created = await createAppointment(t, w, consultBody(w, 3, '09:00', { patientNotes: 'Traga seus exames.', notes: 'Paciente ansiosa' }));
      expect(created).toMatchObject({
        kind: 'consultation',
        status: 'pending_confirmation',
        typeName: 'Primeira consulta',
        title: 'Primeira consulta',
        label: 'Primeira consulta',
        durationMin: 60,
        patient: { id: w.patient.id, name: 'Mariana Costa' },
        professional: { id: w.doctor.id, shortName: 'Dr. Samir', color: '#45507A' },
        location: { name: 'Fadel Clinic' },
        notes: 'Paciente ansiosa',
        patientNotes: 'Traga seus exames.',
        origin: 'app',
        sync: { state: 'disabled', inGoogle: false },
        requiresConfirmation: true,
      });
      expect(new Date(created.endsAt).getTime() - new Date(created.startsAt).getTime()).toBe(60 * 60_000);

      expect(cap.events).toHaveLength(1);
      expect(cap.events[0]).toMatchObject({
        tenantId: w.tenant.id,
        appointmentId: created.id,
        change: 'created',
        fromGoogle: false,
        patientId: w.patient.id,
        kind: 'consultation',
        status: 'pending_confirmation',
        locationName: 'Fadel Clinic',
        professionalId: w.doctor.id,
        caseId: null,
      });
      expect(t.realtime.to(rooms.staff(w.tenant.id), AGENDA_SOCKET_EVENTS.appointment)).toHaveLength(1);
      expect(t.realtime.to(rooms.user(w.tenant.id, w.patient.id), AGENDA_SOCKET_EVENTS.appointment)).toHaveLength(1);
      // The patient is notified (in-app + push).
      expect(t.push.forUser(w.patient.id).some((p) => p.message.title === 'Novo agendamento')).toBe(true);

      const audit = await t.db
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.tenantId, w.tenant.id), eq(auditLogs.action, 'agenda.appointment.create')));
      expect(audit).toHaveLength(1);
      expect(audit[0]!.actorId).toBe(w.staff.id);
    } finally {
      cap.off();
    }
  });

  it('uses durationMin / endsAt, admission for surgeries and blocks without patient', async () => {
    const w = await agendaWorld(t);
    const surgery = await createAppointment(t, w, {
      patientId: w.patient.id,
      professionalId: w.doctor.id,
      typeId: w.types.surgery.id,
      title: 'Mastopexia com prótese',
      startsAt: iso(at(8, '07:00')),
      admissionAt: iso(at(8, '06:00')),
      durationMin: 180,
      locationId: w.hospital.id,
    });
    expect(surgery).toMatchObject({ kind: 'surgery', label: 'Cirurgia · Mastopexia com prótese', durationMin: 180, admissionAt: iso(at(8, '06:00')) });

    const block = await createAppointment(t, w, {
      professionalId: w.doctor.id,
      kind: 'other',
      title: 'Congresso',
      startsAt: iso(at(9, '08:00')),
      endsAt: iso(at(9, '18:00')),
    });
    expect(block).toMatchObject({ patient: null, typeName: 'Bloqueio', label: 'Bloqueio · Congresso', status: 'confirmed', durationMin: 600 });

    const h = await t.login(w.staff);
    const noTitle = await t.app.inject({
      method: 'POST',
      url: `${BASE}/appointments`,
      headers: h,
      payload: { professionalId: w.doctor.id, startsAt: iso(at(10, '08:00')) },
    });
    expect(noTitle.statusCode).toBe(400);
    expect(noTitle.json().error.details[0].path).toBe('body.title');

    const badAdmission = await t.app.inject({
      method: 'POST',
      url: `${BASE}/appointments`,
      headers: h,
      payload: { ...consultBody(w, 11, '10:00'), admissionAt: iso(at(11, '11:00')) },
    });
    expect(badAdmission.statusCode).toBe(400);
    expect(badAdmission.json().error.details[0].path).toBe('body.admissionAt');
  });

  it('detects conflicts with appointments of the same professional and accepts force', async () => {
    const w = await agendaWorld(t);
    const first = await createAppointment(t, w, consultBody(w, 4, '09:00'));
    const h = await t.login(w.staff);

    const overlapping = { ...consultBody(w, 4, '09:30'), patientId: w.otherPatient.id };
    const res = await t.app.inject({ method: 'POST', url: `${BASE}/appointments`, headers: h, payload: overlapping });
    expect(res.statusCode).toBe(409);
    const err = res.json().error as { code: string; details: AgendaConflictErrorDetails };
    expect(err.code).toBe('AGENDA_CONFLICT');
    expect(err.details.conflicts).toEqual([
      expect.objectContaining({ type: 'appointment', id: first.id, patientName: 'Mariana Costa', title: 'Primeira consulta' }),
    ]);

    // Back-to-back is fine; another professional is fine.
    await createAppointment(t, w, { ...consultBody(w, 4, '10:00'), patientId: w.otherPatient.id });
    await createAppointment(t, w, { ...overlapping, professionalId: w.doctor2.id });

    // "Agendar mesmo assim"
    const forced = await t.app.inject({ method: 'POST', url: `${BASE}/appointments`, headers: h, payload: { ...overlapping, force: true } });
    expect(forced.statusCode).toBe(201);
    const audit = await t.db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, w.tenant.id), eq(auditLogs.entityId, forced.json().id)));
    // 09:30–10:30 overlaps both the 09:00 and the back-to-back 10:00 appointments.
    expect(audit[0]!.metadata).toMatchObject({ forced: true, conflicts: 2 });

    // Cancelled appointments do not block.
    await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${first.id}/cancel`, headers: h, payload: {} });
    const conflicts = await t.app.inject({
      method: 'POST',
      url: `${BASE}/appointments`,
      headers: h,
      payload: { ...consultBody(w, 4, '08:30', { durationMin: 30 }), patientId: w.otherPatient.id },
    });
    expect(conflicts.statusCode).toBe(201);
  });

  it('counts Google external events ("Ocupado") as conflicts', async () => {
    const w = await agendaWorld(t);
    const [conn] = await t.db.insert(agendaGoogleConnections).values({ tenantId: w.tenant.id, ownerUserId: w.doctor.id, googleEmail: 'samir@gmail.test' }).returning();
    const [link] = await t.db
      .insert(agendaCalendarLinks)
      .values({ tenantId: w.tenant.id, professionalId: w.doctor.id, connectionId: conn!.id, googleCalendarId: 'samir@gmail.test' })
      .returning();
    const [ext] = await t.db
      .insert(agendaExternalEvents)
      .values({ tenantId: w.tenant.id, calendarLinkId: link!.id, professionalId: w.doctor.id, googleEventId: 'g1', startsAt: at(5, '12:00'), endsAt: at(5, '14:00') })
      .returning();
    const h = await t.login(w.staff);
    const res = await t.app.inject({ method: 'POST', url: `${BASE}/appointments`, headers: h, payload: consultBody(w, 5, '13:00') });
    expect(res.statusCode).toBe(409);
    expect(res.json().error.details.conflicts).toEqual([expect.objectContaining({ type: 'external', id: ext!.id, title: 'Ocupado', patientName: null })]);

    const list = await t.app.inject({ method: 'GET', url: `${BASE}/external-events`, headers: h, query: { from: iso(at(4, '00:00')), to: iso(at(7, '00:00')) } });
    expect(list.statusCode).toBe(200);
    expect(list.json().items).toEqual([expect.objectContaining({ id: ext!.id, professionalId: w.doctor.id, title: null, allDay: false })]);
  });

  it('updates time (conflict check, back to pending confirmation), location and status; cancels', async () => {
    const w = await agendaWorld(t);
    const a = await createAppointment(t, w, consultBody(w, 6, '09:00', { status: 'confirmed' }));
    expect(a.status).toBe('confirmed');
    const other = await createAppointment(t, w, { ...consultBody(w, 6, '11:00'), patientId: w.otherPatient.id });
    const h = await t.login(w.doctor);
    const cap = captureEvents();
    try {
      const clash = await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${a.id}`, headers: h, payload: { startsAt: iso(at(6, '10:30')) } });
      expect(clash.statusCode).toBe(409);
      expect(clash.json().error.details.conflicts[0].id).toBe(other.id);

      const moved = await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${a.id}`, headers: h, payload: { startsAt: iso(at(7, '14:00')), locationId: w.hospital.id } });
      expect(moved.statusCode, moved.body).toBe(200);
      const dto = moved.json() as AgendaAppointmentDto;
      expect(dto).toMatchObject({ startsAt: iso(at(7, '14:00')), endsAt: iso(at(7, '15:00')), status: 'pending_confirmation', location: { name: 'Hospital Vila Serena' } });
      expect(cap.events.at(-1)).toMatchObject({ change: 'updated', startsAt: iso(at(7, '14:00')), status: 'pending_confirmation', locationName: 'Hospital Vila Serena' });
      expect(t.push.forUser(w.patient.id).some((p) => p.message.title === 'Agendamento alterado')).toBe(true);

      // Notes only: no event change of time, no patient notification.
      const pushes = t.push.forUser(w.patient.id).length;
      const notes = await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${a.id}`, headers: h, payload: { notes: 'Ligar antes' } });
      expect(notes.json().notes).toBe('Ligar antes');
      expect(t.push.forUser(w.patient.id)).toHaveLength(pushes);

      const done = await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${a.id}`, headers: h, payload: { status: 'completed' } });
      expect(done.json().status).toBe('completed');

      const cancel = await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${other.id}/cancel`, headers: h, payload: { reason: 'Paciente desistiu' } });
      expect(cancel.statusCode).toBe(200);
      expect(cancel.json()).toMatchObject({ status: 'cancelled', cancelReason: 'Paciente desistiu' });
      expect(cap.events.at(-1)).toMatchObject({ appointmentId: other.id, change: 'cancelled', status: 'cancelled' });
      expect(t.push.forUser(w.otherPatient.id).some((p) => p.message.title === 'Agendamento cancelado')).toBe(true);

      // Cancelled cannot be edited; cancelling twice is idempotent.
      const edit = await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${other.id}`, headers: h, payload: { notes: 'x' } });
      expect(edit.statusCode).toBe(409);
      expect(edit.json().error.code).toBe('AGENDA_INVALID_STATUS');
      const again = await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${other.id}/cancel`, headers: h, payload: {} });
      expect(again.statusCode).toBe(200);
    } finally {
      cap.off();
    }
  });

  it('lists by period / professional (cancelled hidden by default) and validates the range', async () => {
    const w = await agendaWorld(t);
    const a1 = await createAppointment(t, w, consultBody(w, 2, '09:00'));
    const a2 = await createAppointment(t, w, { ...consultBody(w, 3, '09:00'), professionalId: w.doctor2.id });
    const a3 = await createAppointment(t, w, consultBody(w, 20, '09:00'));
    const h = await t.login(w.staff);
    await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${a2.id}/cancel`, headers: h, payload: {} });
    const query = { from: iso(at(1, '00:00')), to: iso(at(8, '00:00')) };

    const all = await t.app.inject({ method: 'GET', url: `${BASE}/appointments`, headers: h, query });
    expect(all.statusCode).toBe(200);
    expect((all.json().items as AgendaAppointmentDto[]).map((x) => x.id)).toEqual([a1.id]);

    const withCancelled = await t.app.inject({ method: 'GET', url: `${BASE}/appointments`, headers: h, query: { ...query, includeCancelled: 'true' } });
    expect((withCancelled.json().items as AgendaAppointmentDto[]).map((x) => x.id)).toEqual([a1.id, a2.id]);

    const byProfessional = await t.app.inject({ method: 'GET', url: `${BASE}/appointments`, headers: h, query: { ...query, professionalId: w.doctor2.id, includeCancelled: 'true' } });
    expect((byProfessional.json().items as AgendaAppointmentDto[]).map((x) => x.id)).toEqual([a2.id]);
    expect(a3.id).toBeTruthy();

    const inverted = await t.app.inject({ method: 'GET', url: `${BASE}/appointments`, headers: h, query: { from: query.to, to: query.from } });
    expect(inverted.statusCode).toBe(400);
    const tooLong = await t.app.inject({ method: 'GET', url: `${BASE}/appointments`, headers: h, query: { from: iso(at(0, '00:00')), to: iso(at(90, '00:00')) } });
    expect(tooLong.statusCode).toBe(400);
    const invalid = await t.app.inject({ method: 'GET', url: `${BASE}/appointments`, headers: h, query: { from: 'ontem', to: query.to } });
    expect(invalid.statusCode).toBe(400);
  });

  it('detail: audited, with reminder text and wa.me link; patient history tab', async () => {
    const w = await agendaWorld(t);
    const a = await createAppointment(t, w, consultBody(w, 1, '10:00'));
    const h = await t.login(w.staff);
    const res = await t.app.inject({ method: 'GET', url: `${BASE}/appointments/${a.id}`, headers: h });
    expect(res.statusCode).toBe(200);
    const detail = res.json() as AgendaAppointmentDetail;
    expect(detail.journey).toBeNull();
    expect(detail.conversationId).toBeNull();
    expect(detail.reminder.chatEnabled).toBe(false);
    expect(detail.reminder.canSendInApp).toBe(true);
    expect(detail.reminder.text).toContain('Olá, Mariana! Lembrete da Fadel Clinic: Primeira consulta amanhã');
    expect(detail.reminder.text).toContain('às 10:00');
    expect(detail.reminder.text).toContain('confirme sua presença');
    expect(detail.reminder.whatsappUrl).toMatch(/^https:\/\/wa\.me\/5511991110001\?text=Ol%C3%A1%2C%20Mariana/);
    const views = await t.db.select().from(auditLogs).where(and(eq(auditLogs.tenantId, w.tenant.id), eq(auditLogs.action, 'agenda.appointment.view')));
    expect(views).toHaveLength(1);

    const past = await createAppointment(t, w, consultBody(w, -3, '10:00', { notifyPatient: false }));
    const tab = await t.app.inject({ method: 'GET', url: `${BASE}/patients/${w.patient.id}/appointments`, headers: h });
    expect(tab.statusCode).toBe(200);
    const body = tab.json() as AgendaPatientAppointmentsStaffResponse;
    expect(body.upcoming.map((x) => x.id)).toEqual([a.id]);
    expect(body.past.map((x) => x.id)).toEqual([past.id]);
    const unknown = await t.app.inject({ method: 'GET', url: `${BASE}/patients/${w.staff.id}/appointments`, headers: h });
    expect(unknown.statusCode).toBe(404);
  });

  it('availability: slots inside the working day, busy intervals, past slots unavailable', async () => {
    const w = await agendaWorld(t, { settings: { dayStart: '08:00', dayEnd: '12:00', slotMinutes: 60 } });
    await createAppointment(t, w, consultBody(w, 5, '09:00'));
    const h = await t.login(w.staff);
    const date = localDateKey(at(5, '12:00'), TZ);
    const res = await t.app.inject({ method: 'GET', url: `${BASE}/availability`, headers: h, query: { professionalId: w.doctor.id, date } });
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json() as AgendaAvailabilityResponse;
    expect(body.timezone).toBe('America/Sao_Paulo');
    expect(body.slots.map((s) => [s.startsAt, s.available])).toEqual([
      [iso(at(5, '08:00')), true],
      [iso(at(5, '09:00')), false],
      [iso(at(5, '10:00')), true],
      [iso(at(5, '11:00')), true],
    ]);
    expect(body.busy).toHaveLength(1);
    expect(body).toMatchObject({ date, dayStart: '08:00', dayEnd: '12:00', slotMinutes: 60, durationMin: 60 });

    const notProfessional = await t.app.inject({ method: 'GET', url: `${BASE}/availability`, headers: h, query: { professionalId: w.staff.id, date: '2030-01-07' } });
    expect(notProfessional.statusCode).toBe(400);
  });

  it('professionals list: only active professionals of the tenant', async () => {
    const w = await agendaWorld(t);
    await t.factory.doctor(w.tenant, { name: 'Dr. Desligado', status: 'disabled' });
    const other = await agendaWorld(t, { name: 'Outra' });
    const res = await t.app.inject({ method: 'GET', url: `${BASE}/professionals`, headers: await t.login(w.staff) });
    expect(res.statusCode).toBe(200);
    const items = (res.json() as AgendaProfessionalListResponse).items;
    expect(items.map((p) => p.name)).toEqual(['Dr. Samir Fádels', 'Dr. Samuel Fadel']);
    expect(items.map((p) => p.id)).not.toContain(other.doctor.id);
    expect(items[0]).toMatchObject({ shortName: 'Dr. Samir', google: null });
  });

  it('rejects a patient/professional/type/location from another tenant', async () => {
    const w = await agendaWorld(t);
    const o = await agendaWorld(t, { name: 'Clínica Aurora' });
    const h = await t.login(w.staff);
    const cases: [Record<string, unknown>, string][] = [
      [{ patientId: o.patient.id }, 'body.patientId'],
      [{ professionalId: o.doctor.id }, 'body.professionalId'],
      [{ typeId: o.types.consult.id }, 'body.typeId'],
      [{ locationId: o.clinic.id }, 'body.locationId'],
      [{ professionalId: w.staff.id }, 'body.professionalId'],
      [{ patientId: w.staff.id }, 'body.patientId'],
    ];
    for (const [override, path] of cases) {
      const res = await t.app.inject({ method: 'POST', url: `${BASE}/appointments`, headers: h, payload: { ...consultBody(w, 3, '09:00'), ...override } });
      expect(res.statusCode, path).toBe(400);
      expect(res.json().error.details[0].path).toBe(path);
    }
  });
});

describe('agenda — permissions, tenant isolation and module guard', () => {
  it('patients cannot use team routes; admin/staff/doctor can', async () => {
    const w = await agendaWorld(t);
    const a = await createAppointment(t, w, consultBody(w, 3, '09:00'));
    const p = await t.login(w.patient);
    for (const [method, url] of [
      ['GET', `${BASE}/appointments?from=${encodeURIComponent(iso(at(0, '00:00')))}&to=${encodeURIComponent(iso(at(5, '00:00')))}`],
      ['GET', `${BASE}/appointments/${a.id}`],
      ['GET', `${BASE}/today`],
      ['GET', `${BASE}/stats`],
      ['GET', `${BASE}/professionals`],
      ['GET', `${BASE}/reschedule-requests`],
      ['GET', `${BASE}/google/status`],
    ] as const) {
      const res = await t.app.inject({ method, url, headers: p });
      expect(res.statusCode, url).toBe(403);
    }
    const post = await t.app.inject({ method: 'POST', url: `${BASE}/appointments`, headers: p, payload: consultBody(w, 4, '09:00') });
    expect(post.statusCode).toBe(403);
    const cancel = await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${a.id}/cancel`, headers: p, payload: {} });
    expect(cancel.statusCode).toBe(403);

    for (const user of [w.admin, w.staff, w.doctor]) {
      const res = await t.app.inject({ method: 'GET', url: `${BASE}/appointments/${a.id}`, headers: await t.login(user) });
      expect(res.statusCode).toBe(200);
    }
    const anon = await t.app.inject({ method: 'GET', url: `${BASE}/today`, headers: t.anon(w.tenant) });
    expect(anon.statusCode).toBe(401);
  });

  it('isolates tenants: another clinic cannot read, change or list appointments', async () => {
    const w = await agendaWorld(t);
    const o = await agendaWorld(t, { name: 'Clínica Aurora' });
    const a = await createAppointment(t, w, consultBody(w, 3, '09:00'));
    const h = await t.login(o.admin);
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/appointments/${a.id}`, headers: h })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${a.id}`, headers: h, payload: { notes: 'x' } })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${a.id}/cancel`, headers: h, payload: {} })).statusCode).toBe(404);
    expect((await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${a.id}/remind`, headers: h, payload: {} })).statusCode).toBe(404);
    const list = await t.app.inject({ method: 'GET', url: `${BASE}/appointments`, headers: h, query: { from: iso(at(0, '00:00')), to: iso(at(10, '00:00')) } });
    expect(list.json().items).toEqual([]);
    const today = await t.app.inject({ method: 'GET', url: `${BASE}/patients/${w.patient.id}/appointments`, headers: h });
    expect(today.statusCode).toBe(404);
    // A session of clinic A sent to clinic B's host is rejected.
    const cross = await t.app.inject({ method: 'GET', url: `${BASE}/appointments/${a.id}`, headers: { ...(await t.login(w.staff)), host: o.tenant.host } });
    expect(cross.statusCode).toBe(401);
    // The other tenant's conflict check never sees our appointments.
    const sameSlot = await t.app.inject({
      method: 'POST',
      url: `${BASE}/appointments`,
      headers: await t.login(o.staff),
      payload: { patientId: o.patient.id, professionalId: o.doctor.id, typeId: o.types.consult.id, startsAt: iso(at(3, '09:00')) },
    });
    expect(sameSlot.statusCode).toBe(201);
  });

  it('module disabled → 403 MODULE_DISABLED on every route', async () => {
    const w = await agendaWorld(t);
    await t.factory.disableModule(w.tenant.id, 'agenda');
    for (const user of [w.staff, w.patient]) {
      const res = await t.app.inject({ method: 'GET', url: user.role === 'patient' ? `${BASE}/me/appointments` : `${BASE}/today`, headers: await t.login(user) });
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('MODULE_DISABLED');
    }
  });

  it('mutations require the CSRF header', async () => {
    const w = await agendaWorld(t);
    const h = await t.login(w.staff);
    const { 'x-requested-with': _csrf, ...noCsrf } = h;
    const res = await t.app.inject({ method: 'POST', url: `${BASE}/appointments`, headers: noCsrf, payload: consultBody(w, 3, '09:00') });
    expect(res.statusCode).toBe(403);
  });
});
