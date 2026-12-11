import { and, eq } from 'drizzle-orm';
import type {
  AgendaAppointmentDetail,
  AgendaPatientAppointmentDto,
  AgendaPatientAppointmentsResponse,
  AgendaRescheduleListResponse,
  AgendaRescheduleRequestDto,
} from '@jornada/shared';
import { AGENDA_SOCKET_EVENTS } from '@jornada/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { auditLogs, notifications } from '../../core/db/schema.js';
import type { DomainEvents } from '../../core/events/types.js';
import { rooms } from '../../core/realtime/types.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { agendaAppointments, agendaRescheduleRequests } from './schema.js';
import { BASE, agendaWorld, at, consultBody, createAppointment, iso } from './test-utils.js';

let t: TestApp;
beforeAll(async () => {
  t = await buildTestApp();
});
afterAll(async () => {
  await t.close();
});

describe('agenda — patient side', () => {
  it('lists only the session patient’s own appointments (upcoming + recent, no cancelled)', async () => {
    const w = await agendaWorld(t);
    const mine = await createAppointment(t, w, consultBody(w, 3, '10:00'));
    const surgery = await createAppointment(t, w, {
      patientId: w.patient.id,
      professionalId: w.doctor.id,
      typeId: w.types.surgery.id,
      startsAt: iso(at(10, '07:00')),
      admissionAt: iso(at(10, '05:30')),
      locationId: w.hospital.id,
      title: 'Mamoplastia de aumento',
      patientNotes: 'Jejum de 8 horas.',
    });
    const cancelled = await createAppointment(t, w, consultBody(w, 5, '10:00'));
    await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${cancelled.id}/cancel`, headers: await t.login(w.staff), payload: {} });
    await createAppointment(t, w, { ...consultBody(w, 3, '15:00'), patientId: w.otherPatient.id });
    // A finished appointment (moved to the past directly in the database).
    const past = await createAppointment(t, w, consultBody(w, 6, '09:00'));
    await t.db
      .update(agendaAppointments)
      .set({ startsAt: at(-3, '09:00'), endsAt: at(-3, '10:00'), status: 'completed' })
      .where(eq(agendaAppointments.id, past.id));

    const res = await t.app.inject({ method: 'GET', url: `${BASE}/me/appointments`, headers: await t.login(w.patient) });
    expect(res.statusCode).toBe(200);
    const body = res.json() as AgendaPatientAppointmentsResponse;
    expect(body.upcoming.map((a) => a.id)).toEqual([mine.id, surgery.id]);
    expect(body.recent.map((a) => a.id)).toEqual([past.id]);
    const s = body.upcoming[1]!;
    expect(s).toMatchObject({
      kind: 'surgery',
      label: 'Cirurgia · Mamoplastia de aumento',
      status: 'pending_confirmation',
      admissionAt: iso(at(10, '05:30')),
      professional: { id: w.doctor.id, name: 'Dr. Samir Fádels' },
      location: { name: 'Hospital Vila Serena', address: 'Av. Brigadeiro, 1200', kind: 'hospital' },
      patientNotes: 'Jejum de 8 horas.',
      canConfirm: true,
      canReschedule: true,
      rescheduleRequest: null,
    });
    // Internal notes never reach the patient.
    expect(s).not.toHaveProperty('notes');
    expect(body.recent[0]).toMatchObject({ status: 'completed', canConfirm: false, canReschedule: false });

    // The other patient sees only her own.
    const other = await t.app.inject({ method: 'GET', url: `${BASE}/me/appointments`, headers: await t.login(w.otherPatient) });
    expect((other.json() as AgendaPatientAppointmentsResponse).upcoming).toHaveLength(1);
  });

  it('confirms presence: status, staff realtime, domain event, audit; idempotent; others’ ids are 404', async () => {
    const w = await agendaWorld(t);
    const appt = await createAppointment(t, w, consultBody(w, 2, '14:00'));
    const h = await t.login(w.patient);
    const events: DomainEvents['agenda.appointment.changed'][] = [];
    const off = t.core.events.on('agenda.appointment.changed', (e) => {
      events.push(e);
    });
    t.realtime.reset();
    try {
      const res = await t.app.inject({ method: 'POST', url: `${BASE}/me/appointments/${appt.id}/confirm`, headers: h });
      expect(res.statusCode).toBe(200);
      const dto = res.json() as AgendaPatientAppointmentDto;
      expect(dto).toMatchObject({ id: appt.id, status: 'confirmed', canConfirm: false, canReschedule: true });
      expect(dto.confirmedAt).not.toBeNull();
      expect(events).toEqual([expect.objectContaining({ appointmentId: appt.id, change: 'updated', status: 'confirmed', fromGoogle: false })]);
      const staffMsgs = t.realtime.to(rooms.staff(w.tenant.id), AGENDA_SOCKET_EVENTS.appointment);
      expect(staffMsgs.at(-1)?.payload).toMatchObject({ appointmentId: appt.id, change: 'confirmed', status: 'confirmed' });
      const audit = await t.db
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.tenantId, w.tenant.id), eq(auditLogs.action, 'agenda.appointment.confirm')));
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ actorType: 'user', actorId: w.patient.id, entityId: appt.id });

      // Confirming again is a no-op.
      const again = await t.app.inject({ method: 'POST', url: `${BASE}/me/appointments/${appt.id}/confirm`, headers: h });
      expect(again.statusCode).toBe(200);
      expect(events).toHaveLength(1);
    } finally {
      off();
    }

    // Someone else's appointment: indistinguishable from a missing one.
    const others = await createAppointment(t, w, { ...consultBody(w, 2, '16:00'), patientId: w.otherPatient.id });
    for (const path of ['confirm', 'reschedule']) {
      const res = await t.app.inject({
        method: 'POST',
        url: `${BASE}/me/appointments/${others.id}/${path}`,
        headers: h,
        payload: path === 'reschedule' ? { message: 'Preciso remarcar' } : undefined,
      });
      expect(res.statusCode, path).toBe(404);
    }
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/me/appointments/${others.id}/ics`, headers: h })).statusCode).toBe(404);

    // Cancelled → 409.
    await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${appt.id}/cancel`, headers: await t.login(w.staff), payload: {} });
    const late = await t.app.inject({ method: 'POST', url: `${BASE}/me/appointments/${appt.id}/confirm`, headers: h });
    expect(late.statusCode).toBe(409);
    expect(late.json().error.code).toBe('AGENDA_INVALID_STATUS');
  });

  it('requests a reschedule: request stored, team notified, chat message posted, staff can resolve', async () => {
    const w = await agendaWorld(t, { modules: ['chat'] });
    const appt = await createAppointment(t, w, consultBody(w, 4, '09:00'));
    const chat = t.core.services.get('chat')!;
    const spy = vi.spyOn(chat, 'postMessage');
    t.realtime.reset();
    try {
      const h = await t.login(w.patient);
      const invalid = await t.app.inject({ method: 'POST', url: `${BASE}/me/appointments/${appt.id}/reschedule`, headers: h, payload: { message: '  ' } });
      expect(invalid.statusCode).toBe(400);
      expect(invalid.json().error.details[0].path).toBe('body.message');

      const res = await t.app.inject({
        method: 'POST',
        url: `${BASE}/me/appointments/${appt.id}/reschedule`,
        headers: h,
        payload: { message: 'Vou estar viajando nessa semana.', preferredPeriods: 'Manhãs, seg a qua' },
      });
      expect(res.statusCode, res.body).toBe(200);
      const dto = res.json() as AgendaPatientAppointmentDto;
      expect(dto).toMatchObject({
        status: 'reschedule_requested',
        canConfirm: true,
        canReschedule: false,
        rescheduleRequest: { message: 'Vou estar viajando nessa semana.', preferredPeriods: 'Manhãs, seg a qua' },
      });

      // Team notified (admin, staff and the professional), not the other patient.
      const notes = await t.db.select().from(notifications).where(and(eq(notifications.tenantId, w.tenant.id), eq(notifications.type, 'agenda.reschedule.requested')));
      expect(new Set(notes.map((n) => n.userId))).toEqual(new Set([w.admin.id, w.staff.id, w.doctor.id]));
      expect(notes[0]!.body).toContain('Mariana Costa pediu para remarcar Primeira consulta');

      // Chat (enabled) gets a system message in the patient's conversation.
      expect(spy).toHaveBeenCalledTimes(1);
      const [tenantArg, input] = spy.mock.calls[0]!;
      expect(tenantArg).toBe(w.tenant.id);
      expect(input).toMatchObject({ patientId: w.patient.id, senderType: 'system' });
      expect(input.body).toContain('Pedido de remarcação: Primeira consulta');
      expect(input.body).toContain('Mensagem: Vou estar viajando nessa semana.');
      expect(input.body).toContain('Períodos preferidos: Manhãs, seg a qua');
      expect(await chat.getConversationIdForPatient(w.tenant.id, w.patient.id)).not.toBeNull();

      expect(t.realtime.to(rooms.staff(w.tenant.id), AGENDA_SOCKET_EVENTS.rescheduleRequest).at(-1)?.payload).toMatchObject({
        appointmentId: appt.id,
        status: 'open',
      });

      // A second request updates the open one instead of creating another.
      await t.app.inject({ method: 'POST', url: `${BASE}/me/appointments/${appt.id}/reschedule`, headers: h, payload: { message: 'Melhor à tarde.' } });
      const rows = await t.db.select().from(agendaRescheduleRequests).where(eq(agendaRescheduleRequests.appointmentId, appt.id));
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ status: 'open', message: 'Melhor à tarde.', preferredPeriods: null });
    } finally {
      spy.mockRestore();
    }

    // Staff side: list + detail carry the request; resolving by moving the appointment.
    const sh = await t.login(w.staff);
    const list = (await t.app.inject({ method: 'GET', url: `${BASE}/reschedule-requests`, headers: sh })).json() as AgendaRescheduleListResponse;
    expect(list.items).toHaveLength(1);
    const req = list.items[0]!;
    expect(req).toMatchObject({ status: 'open', patient: { id: w.patient.id, name: 'Mariana Costa' }, appointment: { id: appt.id, status: 'reschedule_requested' } });
    const detail = (await t.app.inject({ method: 'GET', url: `${BASE}/appointments/${appt.id}`, headers: sh })).json() as AgendaAppointmentDetail;
    expect(detail.rescheduleRequest?.id).toBe(req.id);
    const stats = (await t.app.inject({ method: 'GET', url: `${BASE}/stats`, headers: sh })).json();
    expect(stats.openRescheduleRequests).toBe(1);

    // Moving the appointment resolves the open request as "rescheduled" automatically.
    const moved = await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${appt.id}`, headers: sh, payload: { startsAt: iso(at(5, '14:00')) } });
    expect(moved.statusCode, moved.body).toBe(200);
    expect(moved.json()).toMatchObject({ status: 'pending_confirmation', rescheduleRequest: null });
    const resolved = (await t.app.inject({ method: 'GET', url: `${BASE}/reschedule-requests?status=resolved`, headers: sh })).json() as AgendaRescheduleListResponse;
    expect(resolved.items[0]).toMatchObject({ id: req.id, status: 'resolved', resolution: 'rescheduled', resolvedBy: { id: w.staff.id } });
    const again = await t.app.inject({ method: 'POST', url: `${BASE}/reschedule-requests/${req.id}/resolve`, headers: sh, payload: { resolution: 'kept' } });
    expect(again.statusCode).toBe(409);
  });

  it('staff resolves a request as "kept" (patient notified) or "cancelled" (appointment cancelled)', async () => {
    const w = await agendaWorld(t);
    const ph = await t.login(w.patient);
    const sh = await t.login(w.staff);
    const a1 = await createAppointment(t, w, consultBody(w, 4, '09:00'));
    const a2 = await createAppointment(t, w, consultBody(w, 6, '09:00'));
    for (const a of [a1, a2]) {
      const r = await t.app.inject({ method: 'POST', url: `${BASE}/me/appointments/${a.id}/reschedule`, headers: ph, payload: { message: 'Não posso nesse dia' } });
      expect(r.statusCode).toBe(200);
    }
    const list = (await t.app.inject({ method: 'GET', url: `${BASE}/reschedule-requests`, headers: sh })).json() as AgendaRescheduleListResponse;
    const byAppt = new Map(list.items.map((x) => [x.appointment.id, x]));

    const kept = await t.app.inject({
      method: 'POST',
      url: `${BASE}/reschedule-requests/${byAppt.get(a1.id)!.id}/resolve`,
      headers: sh,
      payload: { resolution: 'kept', note: 'Não há outro horário com o Dr. Samir nesta semana.' },
    });
    expect(kept.statusCode, kept.body).toBe(200);
    expect(kept.json() as AgendaRescheduleRequestDto).toMatchObject({ status: 'resolved', resolution: 'kept', appointment: { status: 'pending_confirmation' } });
    expect(t.push.forUser(w.patient.id).some((p) => p.message.title === 'Horário mantido' && p.message.body.includes('Não há outro horário'))).toBe(true);

    const cancelled = await t.app.inject({ method: 'POST', url: `${BASE}/reschedule-requests/${byAppt.get(a2.id)!.id}/resolve`, headers: sh, payload: { resolution: 'cancelled' } });
    expect(cancelled.statusCode, cancelled.body).toBe(200);
    expect(cancelled.json()).toMatchObject({ resolution: 'cancelled', appointment: { status: 'cancelled' } });
    expect((await t.app.inject({ method: 'GET', url: `${BASE}/reschedule-requests`, headers: sh })).json().items).toHaveLength(0);

    // Patients cannot resolve.
    const forbidden = await t.app.inject({ method: 'POST', url: `${BASE}/reschedule-requests/${byAppt.get(a1.id)!.id}/resolve`, headers: ph, payload: { resolution: 'kept' } });
    expect(forbidden.statusCode).toBe(403);
  });

  it('respects patientCanReschedule = false', async () => {
    const w = await agendaWorld(t, { settings: { patientCanReschedule: false } });
    const appt = await createAppointment(t, w, consultBody(w, 4, '09:00'));
    const h = await t.login(w.patient);
    const list = (await t.app.inject({ method: 'GET', url: `${BASE}/me/appointments`, headers: h })).json() as AgendaPatientAppointmentsResponse;
    expect(list.upcoming[0]).toMatchObject({ canConfirm: true, canReschedule: false });
    const res = await t.app.inject({ method: 'POST', url: `${BASE}/me/appointments/${appt.id}/reschedule`, headers: h, payload: { message: 'Preciso remarcar' } });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('AGENDA_RESCHEDULE_DISABLED');

    // The flag is part of the public settings (bootstrap).
    const boot = await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: w.tenant.host } });
    const agenda = (boot.json().modules as { key: string; settings: Record<string, unknown> }[]).find((m) => m.key === 'agenda');
    expect(agenda?.settings).toEqual({ weekDays: [1, 2, 3, 4, 5, 6], dayStart: '07:00', dayEnd: '19:00', slotMinutes: 30, patientCanReschedule: false });
  });

  it('downloads an .ics of the appointment (patient and team)', async () => {
    const w = await agendaWorld(t);
    const appt = await createAppointment(t, w, {
      patientId: w.patient.id,
      professionalId: w.doctor.id,
      typeId: w.types.surgery.id,
      startsAt: iso(at(10, '07:00')),
      admissionAt: iso(at(10, '05:30')),
      locationId: w.hospital.id,
      title: 'Mamoplastia; aumento, com prótese',
      patientNotes: 'Jejum de 8 horas.',
    });
    const res = await t.app.inject({ method: 'GET', url: `${BASE}/me/appointments/${appt.id}/ics`, headers: await t.login(w.patient) });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/calendar; charset=utf-8');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="agendamento-\d{4}-\d{2}-\d{2}\.ics"$/);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const ics = res.body;
    expect(ics.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
    expect(ics).toContain(`UID:${appt.id}@`);
    expect(ics).toContain(`DTSTART:${compact(at(10, '07:00'))}`);
    expect(ics).toContain(`DTEND:${compact(at(10, '10:00'))}`);
    expect(ics).toContain('SUMMARY:Cirurgia · Mamoplastia\\; aumento\\, com prótese · Fadel Clinic');
    expect(ics).toContain('LOCATION:Hospital Vila Serena\\, Av. Brigadeiro\\, 1200');
    expect(ics).toContain('STATUS:TENTATIVE');
    expect(ics).toContain('BEGIN:VALARM');
    expect(ics.trimEnd().endsWith('END:VCALENDAR')).toBe(true);
    for (const line of ics.split('\r\n')) expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);

    const staff = await t.app.inject({ method: 'GET', url: `${BASE}/appointments/${appt.id}/ics`, headers: await t.login(w.staff) });
    expect(staff.statusCode).toBe(200);
    expect(staff.body).toContain(`UID:${appt.id}@`);
  });
});

/** `20261210T100000Z` */
function compact(d: Date): string {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}
