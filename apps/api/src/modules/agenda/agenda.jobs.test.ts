import { and, eq } from 'drizzle-orm';
import type { AgendaAppointmentDetail, AgendaRemindResponse, AgendaStatsDto, AgendaTodayResponse } from '@jornada/shared';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { auditLogs, notifications } from '../../core/db/schema.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { createCase, createTemplate } from '../journey/test-utils.js';
import { AGENDA_JOBS } from './google/sync.js';
import { AGENDA_REMINDERS_CRON, AGENDA_TICK_CRON } from './index.js';
import { agendaAppointments, agendaReminderLog } from './schema.js';
import { type AgendaWorld, BASE, agendaWorld, at, consultBody, createAppointment, iso } from './test-utils.js';
import { addDays, localDateKey, mondayOf, zonedTimeToUtc } from './time.js';

let t: TestApp;
beforeAll(async () => {
  t = await buildTestApp();
});
afterAll(async () => {
  await t.close();
});

const HOUR = 3_600_000;

/** Minute-aligned instant `hours` from now. */
function inHours(hours: number): Date {
  return new Date(Math.floor((Date.now() + hours * HOUR) / 60_000) * 60_000);
}

/** Appointment created "days ago" (reminders only fire for moments after the creation). */
async function oldAppointment(w: AgendaWorld, startsAt: Date, extra: Record<string, unknown> = {}) {
  const appt = await createAppointment(t, w, { ...consultBody(w, 0, '00:00'), startsAt: iso(startsAt), notifyPatient: false, ...extra });
  await t.db
    .update(agendaAppointments)
    .set({ createdAt: new Date(Date.now() - 5 * 24 * HOUR) })
    .where(eq(agendaAppointments.id, appt.id));
  return appt;
}

async function reminderNotifications(tenantId: string, userId: string) {
  return t.db
    .select()
    .from(notifications)
    .where(and(eq(notifications.tenantId, tenantId), eq(notifications.userId, userId), eq(notifications.type, 'agenda.reminder')));
}

describe('agenda — jobs', () => {
  it('registers the queues and schedules the cron jobs', () => {
    for (const name of Object.values(AGENDA_JOBS)) expect(t.jobs.handlers.has(name), name).toBe(true);
    expect(t.jobs.schedules.get(AGENDA_JOBS.tick)?.cron).toBe(AGENDA_TICK_CRON);
    expect(t.jobs.schedules.get(AGENDA_JOBS.reminders)?.cron).toBe(AGENDA_REMINDERS_CRON);
  });

  it('sends automatic reminders once per start time (notification + push + chat), re-armed by a reschedule', async () => {
    const w = await agendaWorld(t, { modules: ['chat'] });
    const appt = await oldAppointment(w, inHours(20));
    const confirmed = await oldAppointment(w, inHours(22), { patientId: w.otherPatient.id, status: 'confirmed' });
    const cancelled = await oldAppointment(w, inHours(23), { professionalId: w.doctor2.id });
    await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${cancelled.id}/cancel`, headers: await t.login(w.staff), payload: { notifyPatient: false } });
    // Created now, already inside the window: the patient was just told, no reminder.
    await createAppointment(t, w, { ...consultBody(w, 0, '00:00'), startsAt: iso(inHours(21)), professionalId: w.doctor2.id, notifyPatient: false });
    // Too far away.
    await oldAppointment(w, inHours(30), { professionalId: w.doctor2.id });

    const chat = t.core.services.get('chat')!;
    const spy = vi.spyOn(chat, 'postMessage');
    try {
      await t.jobs.trigger(AGENDA_JOBS.reminders);
      const mine = await reminderNotifications(w.tenant.id, w.patient.id);
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ title: 'Lembrete: Primeira consulta', url: '/agenda' });
      expect(mine[0]!.body).toMatch(/Fadel Clinic\. Toque para confirmar sua presença\.$/);
      expect(t.push.forUser(w.patient.id).some((p) => p.message.title === 'Lembrete: Primeira consulta')).toBe(true);
      const theirs = await reminderNotifications(w.tenant.id, w.otherPatient.id);
      expect(theirs).toHaveLength(1);
      expect(theirs[0]!.body).not.toContain('confirmar');

      expect(spy).toHaveBeenCalledTimes(2);
      const toMariana = spy.mock.calls.find(([, input]) => input.patientId === w.patient.id)!;
      expect(toMariana[1]).toMatchObject({ senderType: 'system' });
      expect(toMariana[1].body).toMatch(/^Olá, Mariana! Lembrete da Fadel Clinic: Primeira consulta (hoje|amanhã) \(/);
      expect(toMariana[1].body).toContain('Local: Fadel Clinic. Por favor, confirme sua presença pelo app.');

      const [row] = await t.db.select().from(agendaAppointments).where(eq(agendaAppointments.id, appt.id));
      expect(row!.lastReminderAt).not.toBeNull();
      const audit = await t.db
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.entityId, appt.id), eq(auditLogs.action, 'agenda.appointment.remind')));
      expect(audit[0]).toMatchObject({ actorType: 'system', metadata: { via: 'auto', hoursBefore: 24 } });

      // Next tick: nothing new.
      await t.jobs.trigger(AGENDA_JOBS.reminders);
      expect(await reminderNotifications(w.tenant.id, w.patient.id)).toHaveLength(1);
      expect(spy).toHaveBeenCalledTimes(2);

      // Rescheduled to another time still inside the window → one more reminder for the new time.
      const moved = await t.app.inject({
        method: 'PATCH',
        url: `${BASE}/appointments/${appt.id}`,
        headers: await t.login(w.staff),
        payload: { startsAt: iso(inHours(19)), notifyPatient: false },
      });
      expect(moved.statusCode, moved.body).toBe(200);
      await t.jobs.trigger(AGENDA_JOBS.reminders);
      expect(await reminderNotifications(w.tenant.id, w.patient.id)).toHaveLength(2);
      const log = await t.db.select().from(agendaReminderLog).where(eq(agendaReminderLog.appointmentId, appt.id));
      expect(log).toHaveLength(2);
      void confirmed;
    } finally {
      spy.mockRestore();
    }
  });

  it('uses the clinic reminder settings and skips tenants without the module', async () => {
    const w = await agendaWorld(t, { settings: { reminderHoursBefore: [48, 2] } });
    const off = await agendaWorld(t, { name: 'Clínica Aurora' });
    await oldAppointment(w, inHours(40));
    await oldAppointment(w, inHours(1.5), { professionalId: w.doctor2.id });
    await oldAppointment(off, inHours(20));
    await t.factory.disableModule(off.tenant.id, 'agenda');

    await t.jobs.trigger(AGENDA_JOBS.reminders);
    const logs = await t.db.select().from(agendaReminderLog).where(eq(agendaReminderLog.tenantId, w.tenant.id));
    // 40h away → the 48h reminder; 1.5h away → only the latest due one (2h), the 48h one is marked as skipped.
    expect(logs.map((l) => l.hoursBefore).sort((a, b) => a - b)).toEqual([2, 48, 48]);
    expect(await reminderNotifications(w.tenant.id, w.patient.id)).toHaveLength(2);
    expect(await reminderNotifications(off.tenant.id, off.patient.id)).toHaveLength(0);
  });

  it('"Enviar lembrete": via app (notification + chat as the staff member) or via WhatsApp link', async () => {
    const w = await agendaWorld(t, { modules: ['chat'] });
    const appt = await createAppointment(t, w, consultBody(w, 2, '10:00'), w.staff);
    const h = await t.login(w.staff);

    const wa = await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${appt.id}/remind`, headers: h, payload: { via: 'whatsapp' } });
    expect(wa.statusCode).toBe(200);
    const waBody = wa.json() as AgendaRemindResponse;
    expect(waBody).toMatchObject({ via: 'whatsapp', notified: false, chatMessageId: null });
    expect(waBody.whatsappUrl).toBe(`https://wa.me/5511991110001?text=${encodeURIComponent(waBody.text)}`);
    expect(await t.db.select().from(notifications).where(eq(notifications.type, 'agenda.reminder'))).toHaveLength(0);

    const app = await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${appt.id}/remind`, headers: h, payload: {} });
    expect(app.statusCode).toBe(200);
    const appBody = app.json() as AgendaRemindResponse;
    expect(appBody).toMatchObject({ via: 'app', notified: true });
    expect(appBody.chatMessageId).not.toBeNull();
    expect(appBody.text).toMatch(/^Olá, Mariana! Lembrete da Fadel Clinic: Primeira consulta/);
    const detail = (await t.app.inject({ method: 'GET', url: `${BASE}/appointments/${appt.id}`, headers: h })).json() as AgendaAppointmentDetail;
    expect(detail.lastReminderAt).toBe(appBody.remindedAt);
    expect(detail.conversationId).not.toBeNull();
    expect(detail.reminder).toMatchObject({ canSendInApp: true, chatEnabled: true });

    const audits = await t.db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.entityId, appt.id), eq(auditLogs.action, 'agenda.appointment.remind')));
    expect(audits.map((a) => (a.metadata as { via: string }).via).sort()).toEqual(['app', 'whatsapp']);

    // Blocks and cancelled appointments cannot be reminded.
    const block = await createAppointment(t, w, { professionalId: w.doctor.id, startsAt: iso(at(3, '12:00')), durationMin: 60, title: 'Almoço' });
    const r1 = await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${block.id}/remind`, headers: h, payload: {} });
    expect(r1.statusCode).toBe(409);
    await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${appt.id}/cancel`, headers: h, payload: {} });
    const r2 = await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${appt.id}/remind`, headers: h, payload: {} });
    expect(r2.json().error.code).toBe('AGENDA_INVALID_STATUS');
  });
});

describe('agenda — dashboard numbers', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('stats: surgeries next week by professional, consultations today, awaiting confirmation', async () => {
    // Freeze the clock at local noon: "today" consultations at 23:00/23:30 are still upcoming (counted
    // as awaiting confirmation) whatever the real time of the run — the test failed between 23:00 and
    // midnight in São Paulo. Only Date is faked (timers and I/O stay real).
    const today = localDateKey(new Date(), 'America/Sao_Paulo');
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(zonedTimeToUtc(today, '12:00', 'America/Sao_Paulo'));
    const w = await agendaWorld(t);
    const nextMonday = addDays(mondayOf(today), 7);
    const day = (offset: number, time: string) => iso(zonedTimeToUtc(addDays(nextMonday, offset), time, 'America/Sao_Paulo'));
    const surgery = (professionalId: string, startsAt: string, patientId = w.patient.id) =>
      createAppointment(t, w, { patientId, professionalId, typeId: w.types.surgery.id, startsAt, title: 'Lipoaspiração', locationId: w.hospital.id });
    await surgery(w.doctor.id, day(0, '07:00'));
    await surgery(w.doctor.id, day(2, '07:00'), w.otherPatient.id);
    await surgery(w.doctor2.id, day(3, '13:00'));
    const cancelledSurgery = await surgery(w.doctor2.id, day(4, '07:00'), w.otherPatient.id);
    await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${cancelledSurgery.id}/cancel`, headers: await t.login(w.staff), payload: {} });
    // This week / the week after do not count.
    await surgery(w.doctor.id, day(7, '07:00'));

    // Today: two consultations (one confirmed) + a block (not counted). Placed at 23:00/23:30 local
    // to stay "today" whatever the current time.
    const late1 = iso(zonedTimeToUtc(today, '23:00', 'America/Sao_Paulo'));
    const late2 = iso(zonedTimeToUtc(today, '23:30', 'America/Sao_Paulo'));
    await createAppointment(t, w, { ...consultBody(w, 0, '23:00'), startsAt: late1, durationMin: 30 });
    await createAppointment(t, w, { ...consultBody(w, 0, '23:30'), startsAt: late2, durationMin: 30, patientId: w.otherPatient.id, status: 'confirmed' });
    await createAppointment(t, w, { professionalId: w.doctor2.id, startsAt: late1, durationMin: 30, title: 'Reunião' });

    const h = await t.login(w.staff);
    const stats = (await t.app.inject({ method: 'GET', url: `${BASE}/stats`, headers: h })).json() as AgendaStatsDto;
    expect(stats.surgeriesNextWeek.total).toBe(3);
    expect(stats.surgeriesNextWeek.from).toBe(zonedTimeToUtc(nextMonday, '00:00', 'America/Sao_Paulo').toISOString());
    expect(stats.surgeriesNextWeek.byProfessional).toEqual([
      { professionalId: w.doctor.id, name: 'Dr. Samir Fádels', shortName: expect.any(String), count: 2 },
      { professionalId: w.doctor2.id, name: 'Dr. Samuel Fadel', shortName: expect.any(String), count: 1 },
    ]);
    expect(stats.consultationsToday).toEqual({ total: 2, awaitingConfirmation: 1 });
    // pending: 4 live surgeries (1 cancelled) + 1 consultation today.
    expect(stats.awaitingConfirmation).toBe(5);
    expect(stats.openRescheduleRequests).toBe(0);

    const todayRes = (await t.app.inject({ method: 'GET', url: `${BASE}/today`, headers: h })).json() as AgendaTodayResponse;
    expect(todayRes).toMatchObject({ date: today, timezone: 'America/Sao_Paulo' });
    expect(todayRes.items).toHaveLength(3);
    const samirToday = (await t.app.inject({ method: 'GET', url: `${BASE}/today?professionalId=${w.doctor2.id}`, headers: h })).json() as AgendaTodayResponse;
    expect(samirToday.items.map((i) => i.title)).toEqual(['Reunião']);
  });
});

describe('agenda — services and events with other modules', () => {
  it('AgendaService: upcoming and next surgery of a patient (tenant scoped, disabled → empty)', async () => {
    const w = await agendaWorld(t);
    const other = await agendaWorld(t, { name: 'Clínica Aurora' });
    const c = await createAppointment(t, w, consultBody(w, 3, '10:00'));
    const s = await createAppointment(t, w, {
      patientId: w.patient.id,
      professionalId: w.doctor.id,
      typeId: w.types.surgery.id,
      startsAt: iso(at(9, '07:00')),
      admissionAt: iso(at(9, '06:00')),
      locationId: w.hospital.id,
      title: 'Mastopexia com prótese',
    });
    const cancelled = await createAppointment(t, w, consultBody(w, 4, '10:00'));
    await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${cancelled.id}/cancel`, headers: await t.login(w.staff), payload: {} });

    const svc = t.core.services.get('agenda')!;
    const upcoming = await svc.getUpcomingForPatient(w.tenant.id, w.patient.id);
    expect(upcoming.map((u) => u.id)).toEqual([c.id, s.id]);
    expect(upcoming[1]).toEqual({
      id: s.id,
      kind: 'surgery',
      title: 'Cirurgia · Mastopexia com prótese',
      startsAt: iso(at(9, '07:00')),
      endsAt: iso(at(9, '10:00')),
      admissionAt: iso(at(9, '06:00')),
      status: 'pending_confirmation',
      professionalId: w.doctor.id,
      professionalName: 'Dr. Samir Fádels',
      locationName: 'Hospital Vila Serena',
    });
    expect(await svc.getUpcomingForPatient(w.tenant.id, w.patient.id, 1)).toHaveLength(1);
    expect((await svc.getNextSurgeryForPatient(w.tenant.id, w.patient.id))?.id).toBe(s.id);
    // Wrong tenant → nothing.
    expect(await svc.getUpcomingForPatient(other.tenant.id, w.patient.id)).toEqual([]);
    expect(await svc.getNextSurgeryForPatient(other.tenant.id, w.patient.id)).toBeNull();
    await t.factory.disableModule(w.tenant.id, 'agenda');
    expect(await svc.getUpcomingForPatient(w.tenant.id, w.patient.id)).toEqual([]);
  });

  it('journey: a surgery appointment updates the active case; moving/cancelling it follows', async () => {
    const w = await agendaWorld(t, { modules: ['journey'] });
    const templateId = await createTemplate(t, w.admin);
    const kase = await createCase(t, w.staff, {
      patientId: w.patient.id,
      procedureName: 'Mastopexia com prótese',
      templateId,
      surgeonId: w.doctor.id,
      surgeryAt: null,
    });
    const journey = t.core.services.get('journey')!;
    expect((await journey.getPatientSummary(w.tenant.id, w.patient.id))?.surgeryAt).toBeNull();

    // No title / caseId given: both come from the journey.
    const appt = await createAppointment(t, w, {
      patientId: w.patient.id,
      professionalId: w.doctor.id,
      typeId: w.types.surgery.id,
      startsAt: iso(at(12, '07:00')),
      admissionAt: iso(at(12, '05:30')),
      locationId: w.hospital.id,
    });
    expect(appt).toMatchObject({ title: 'Mastopexia com prótese', caseId: kase.id, label: 'Cirurgia · Mastopexia com prótese' });
    let summary = await journey.getPatientSummary(w.tenant.id, w.patient.id);
    expect(summary).toMatchObject({ caseId: kase.id, surgeryAt: iso(at(12, '07:00')), admissionTime: '05:30', location: 'Hospital Vila Serena', status: 'surgery_scheduled' });

    // The detail shows the journey context.
    const detail = (await t.app.inject({ method: 'GET', url: `${BASE}/appointments/${appt.id}`, headers: await t.login(w.staff) })).json() as AgendaAppointmentDetail;
    expect(detail.journey).toMatchObject({ caseId: kase.id, procedureName: 'Mastopexia com prótese', surgeonName: 'Dr. Samir Fádels' });

    const h = await t.login(w.staff);
    await t.app.inject({ method: 'PATCH', url: `${BASE}/appointments/${appt.id}`, headers: h, payload: { startsAt: iso(at(14, '08:00')), admissionAt: iso(at(14, '06:00')) } });
    summary = await journey.getPatientSummary(w.tenant.id, w.patient.id);
    expect(summary).toMatchObject({ surgeryAt: iso(at(14, '08:00')), admissionTime: '06:00' });

    await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${appt.id}/cancel`, headers: h, payload: {} });
    summary = await journey.getPatientSummary(w.tenant.id, w.patient.id);
    expect(summary?.surgeryAt).toBeNull();
  });
});
