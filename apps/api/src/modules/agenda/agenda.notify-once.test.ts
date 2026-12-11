/**
 * E2E-3 (one event, one notification) and WL-2 (patient-facing texts use the brand, not the
 * registered company name). The agenda posts copies of its events into the patient's chat; those
 * copies must not create a second bell/push nor an unread badge for something the patient already
 * knows about (her own request) or was already notified of (the reminder).
 */
import { and, eq } from 'drizzle-orm';
import type { AgendaRemindResponse } from '@jornada/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { notifications, tenants } from '../../core/db/schema.js';
import { initialTheme } from '../../core/platform/tenants.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { AGENDA_JOBS } from './google/sync.js';
import { agendaAppointments } from './schema.js';
import { BASE, agendaWorld, consultBody, createAppointment, iso } from './test-utils.js';

let t: TestApp;
beforeAll(async () => {
  t = await buildTestApp();
});
afterAll(async () => {
  await t.close();
});

const HOUR = 3_600_000;

async function notificationsOf(tenantId: string, userId: string) {
  return t.db
    .select({ type: notifications.type, title: notifications.title, body: notifications.body })
    .from(notifications)
    .where(and(eq(notifications.tenantId, tenantId), eq(notifications.userId, userId)));
}

async function patientUnread(headers: Record<string, string>): Promise<number> {
  const res = await t.app.inject({ method: 'GET', url: '/api/m/chat/me/unread-count', headers });
  expect(res.statusCode, res.body).toBe(200);
  return (res.json() as { count: number }).count;
}

describe('agenda → chat copies (E2E-3)', () => {
  it('the patient’s own reschedule request creates no chat notification and no unread badge for her', async () => {
    const w = await agendaWorld(t, { modules: ['chat'] });
    const appt = await createAppointment(t, w, { ...consultBody(w, 4, '09:00'), notifyPatient: false });
    const ph = await t.login(w.patient);
    t.jobs.reset();

    const res = await t.app.inject({ method: 'POST', url: `${BASE}/me/appointments/${appt.id}/reschedule`, headers: ph, payload: { message: 'Vou viajar.' } });
    expect(res.statusCode, res.body).toBe(200);
    await t.jobs.drain({ throwOnError: true });

    expect(await notificationsOf(w.tenant.id, w.patient.id)).toEqual([]);
    expect(t.push.forUser(w.patient.id)).toEqual([]);
    expect(await patientUnread(ph)).toBe(0);
    // The team is still told (once, by the agenda notification).
    const staffNotes = await notificationsOf(w.tenant.id, w.staff.id);
    expect(staffNotes.map((n) => n.type)).toEqual(['agenda.reschedule.requested']);

    // A real answer from the team afterwards is unread and notified as usual.
    const sh = await t.login(w.staff);
    const conv = await t.core.services.get('chat')!.getConversationIdForPatient(w.tenant.id, w.patient.id);
    const reply = await t.app.inject({ method: 'POST', url: `/api/m/chat/conversations/${conv}/messages`, headers: sh, payload: { body: 'Claro, vamos ver.' } });
    expect(reply.statusCode, reply.body).toBe(201);
    await t.jobs.drain({ throwOnError: true });
    expect(await patientUnread(ph)).toBe(1);
    expect((await notificationsOf(w.tenant.id, w.patient.id)).map((n) => n.type)).toEqual(['chat.message']);
  });

  it('an automatic reminder notifies exactly once (no extra chat bell/push)', async () => {
    const w = await agendaWorld(t, { modules: ['chat'] });
    const startsAt = new Date(Math.floor((Date.now() + 20 * HOUR) / 60_000) * 60_000);
    const appt = await createAppointment(t, w, { ...consultBody(w, 0, '00:00'), startsAt: iso(startsAt), notifyPatient: false });
    await t.db
      .update(agendaAppointments)
      .set({ createdAt: new Date(Date.now() - 5 * 24 * HOUR) })
      .where(eq(agendaAppointments.id, appt.id));
    t.jobs.reset();

    await t.jobs.trigger(AGENDA_JOBS.reminders);
    await t.jobs.drain({ throwOnError: true });

    const notes = await notificationsOf(w.tenant.id, w.patient.id);
    expect(notes.map((n) => n.type)).toEqual(['agenda.reminder']);
    expect(t.push.forUser(w.patient.id)).toHaveLength(1);
    // The chat copy is still there to read (and counts as unread: it is news in the conversation).
    const ph = await t.login(w.patient);
    const messages = (await t.app.inject({ method: 'GET', url: '/api/m/chat/me/messages', headers: ph })).json() as { items: { body: string }[] };
    expect(messages.items.some((m) => m.body.includes('Lembrete da Fadel Clinic'))).toBe(true);
  });

  it('"Enviar lembrete" via app notifies exactly once', async () => {
    const w = await agendaWorld(t, { modules: ['chat'] });
    const appt = await createAppointment(t, w, { ...consultBody(w, 2, '10:00'), notifyPatient: false }, w.staff);
    t.jobs.reset();
    const res = await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${appt.id}/remind`, headers: await t.login(w.staff), payload: {} });
    expect(res.statusCode, res.body).toBe(200);
    expect((res.json() as AgendaRemindResponse).chatMessageId).not.toBeNull();
    await t.jobs.drain({ throwOnError: true });
    expect((await notificationsOf(w.tenant.id, w.patient.id)).map((n) => n.type)).toEqual(['agenda.reminder']);
    expect(t.push.forUser(w.patient.id)).toHaveLength(1);
  });
});

describe('patient-facing texts use the brand (WL-2)', () => {
  it('reminder text, chat team name/initials and .ics use theme.brand, not the registered name', async () => {
    const w = await agendaWorld(t, { modules: ['chat'], name: 'Fadel Serviços Médicos Ltda' });
    // The admin set the brand in "Aparência": what patients see.
    const theme = initialTheme('Clínica Aurora');
    await t.db.update(tenants).set({ theme }).where(eq(tenants.id, w.tenant.id));
    t.core.tenants.invalidateLocal();

    const appt = await createAppointment(t, w, { ...consultBody(w, 2, '10:00'), notifyPatient: false }, w.staff);
    const sh = await t.login(w.staff);
    const remind = (await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${appt.id}/remind`, headers: sh, payload: { via: 'whatsapp' } })).json() as AgendaRemindResponse;
    expect(remind.text).toMatch(/^Olá, Mariana! Lembrete da Clínica Aurora: Primeira consulta/);
    expect(remind.text).not.toContain('Ltda');

    const ph = await t.login(w.patient);
    const conv = (await t.app.inject({ method: 'GET', url: '/api/m/chat/me/conversation', headers: ph })).json() as { team: { name: string; initials: string } };
    expect(conv.team).toMatchObject({ name: 'Equipe Clínica Aurora', initials: 'CA' });

    const ics = await t.app.inject({ method: 'GET', url: `${BASE}/me/appointments/${appt.id}/ics`, headers: ph });
    expect(ics.statusCode).toBe(200);
    expect(ics.body).toContain('Clínica Aurora');
    expect(ics.body).not.toContain('Ltda');
  });
});

describe('clinic copy of agenda notifications (WL-7)', () => {
  it('the reminder title/body can be rewritten per clinic with the notification placeholders', async () => {
    const w = await agendaWorld(t, { modules: ['chat'] });
    const theme = { ...initialTheme('Fadel Clinic'), copy: { 'notify.agenda.reminder.title': '⏰ {appointment}', 'notify.agenda.reminder.body': '{clinic} espera você {day}{when}.{hint}' } };
    await t.db.update(tenants).set({ theme }).where(eq(tenants.id, w.tenant.id));
    const appt = await createAppointment(t, w, { ...consultBody(w, 2, '10:00'), notifyPatient: false }, w.staff);
    const res = await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${appt.id}/remind`, headers: await t.login(w.staff), payload: {} });
    expect(res.statusCode, res.body).toBe(200);
    const [note] = await notificationsOf(w.tenant.id, w.patient.id);
    expect(note!.title).toBe('⏰ Primeira consulta');
    expect(note!.body).toMatch(/^Fadel Clinic espera você .+ Toque para confirmar sua presença\.$/);
  });
});
