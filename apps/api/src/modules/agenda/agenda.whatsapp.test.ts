/**
 * Seams of the agenda for an external channel module (WhatsApp): the `agenda.reminder.sent` event
 * (auto and manual reminders) and the `whatsapp.button.reply` listener (template quick replies).
 */
import { and, eq } from 'drizzle-orm';
import type { AgendaAppointmentDetail } from '@jornada/shared';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { auditLogs, users } from '../../core/db/schema.js';
import type { DomainEvents } from '../../core/events/types.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { AGENDA_BUTTON_PAYLOADS, WHATSAPP_RESCHEDULE_MESSAGE } from './buttons.js';
import { AGENDA_JOBS } from './google/sync.js';
import { agendaAppointments } from './schema.js';
import { type AgendaWorld, BASE, agendaWorld, consultBody, createAppointment, iso } from './test-utils.js';

let t: TestApp;
beforeAll(async () => {
  t = await buildTestApp();
});
afterAll(async () => {
  await t.close();
});

const HOUR = 3_600_000;

function inHours(hours: number): Date {
  return new Date(Math.floor((Date.now() + hours * HOUR) / 60_000) * 60_000);
}

/** Appointment created "days ago" (automatic reminders only fire for moments after the creation). */
async function oldAppointment(w: AgendaWorld, startsAt: Date, extra: Record<string, unknown> = {}) {
  const appt = await createAppointment(t, w, { ...consultBody(w, 0, '00:00'), startsAt: iso(startsAt), notifyPatient: false, ...extra });
  await t.db
    .update(agendaAppointments)
    .set({ createdAt: new Date(Date.now() - 5 * 24 * HOUR) })
    .where(eq(agendaAppointments.id, appt.id));
  return appt;
}

function collect<K extends keyof DomainEvents>(name: K): { events: DomainEvents[K][]; off: () => void } {
  const events: DomainEvents[K][] = [];
  const off = t.core.events.on(name, (e) => {
    events.push(e);
  });
  return { events, off };
}

async function reply(tenantId: string, patientId: string, payload: string) {
  await t.core.events.emit('whatsapp.button.reply', { tenantId, patientId, payload, at: new Date().toISOString() });
}

async function detail(w: AgendaWorld, id: string): Promise<AgendaAppointmentDetail> {
  const res = await t.app.inject({ method: 'GET', url: `${BASE}/appointments/${id}`, headers: await t.login(w.staff) });
  expect(res.statusCode, res.body).toBe(200);
  return res.json() as AgendaAppointmentDetail;
}

describe('agenda — WhatsApp seams', () => {
  it('emits agenda.reminder.sent for automatic and manual (app) reminders, never for the wa.me link', async () => {
    const w = await agendaWorld(t, { modules: ['chat'] });
    const appt = await oldAppointment(w, inHours(20));
    const sent = collect('agenda.reminder.sent');
    try {
      await t.jobs.trigger(AGENDA_JOBS.reminders);
      expect(sent.events).toHaveLength(1);
      expect(sent.events[0]).toMatchObject({
        tenantId: w.tenant.id,
        appointmentId: appt.id,
        patientId: w.patient.id,
        startsAt: appt.startsAt,
        endsAt: appt.endsAt,
        locationName: 'Fadel Clinic',
        needsConfirmation: true,
        manual: false,
      });
      expect(typeof sent.events[0]!.chatMessageId).toBe('string');

      const h = await t.login(w.staff);
      const viaWa = await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${appt.id}/remind`, headers: h, payload: { via: 'whatsapp' } });
      expect(viaWa.statusCode, viaWa.body).toBe(200);
      expect(sent.events).toHaveLength(1);

      const viaApp = await t.app.inject({ method: 'POST', url: `${BASE}/appointments/${appt.id}/remind`, headers: h, payload: { via: 'app' } });
      expect(viaApp.statusCode, viaApp.body).toBe(200);
      expect(sent.events).toHaveLength(2);
      expect(sent.events[1]).toMatchObject({ appointmentId: appt.id, patientId: w.patient.id, manual: true, needsConfirmation: true });
      expect(sent.events[1]!.chatMessageId).toBe((viaApp.json() as { chatMessageId: string | null }).chatMessageId);
    } finally {
      sent.off();
    }
  });

  it('agenda.reminder.sent carries chatMessageId null without the chat module', async () => {
    const w = await agendaWorld(t);
    const appt = await oldAppointment(w, inHours(20));
    const sent = collect('agenda.reminder.sent');
    try {
      await t.jobs.trigger(AGENDA_JOBS.reminders);
      const mine = sent.events.filter((e) => e.appointmentId === appt.id);
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({ manual: false, chatMessageId: null });
    } finally {
      sent.off();
    }
  });

  it('button "agenda.confirm:<id>" confirms the appointment with the app rules and acks on the external channel', async () => {
    const w = await agendaWorld(t, { modules: ['chat'] });
    const appt = await createAppointment(t, w, consultBody(w, 3, '10:00', { notifyPatient: false }));
    expect(appt.status).toBe('pending_confirmation');
    const chat = t.core.services.get('chat')!;
    const spy = vi.spyOn(chat, 'postMessage');
    try {
      // The appointment id is matched case-insensitively.
      await reply(w.tenant.id, w.patient.id, `agenda.confirm:${appt.id.toUpperCase()}`);
      expect((await detail(w, appt.id)).status).toBe('confirmed');
      const audit = await t.db
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.entityId, appt.id), eq(auditLogs.action, 'agenda.appointment.confirm')));
      expect(audit).toHaveLength(1);
      expect(audit[0]).toMatchObject({ actorType: 'user', actorId: w.patient.id, metadata: { via: 'whatsapp' } });

      expect(spy).toHaveBeenCalledTimes(1);
      const [tenantId, input] = spy.mock.calls[0]!;
      expect(tenantId).toBe(w.tenant.id);
      expect(input).toMatchObject({ patientId: w.patient.id, senderType: 'system', notify: false, external: true, readByPatient: true });
      expect(input.body).toMatch(/^Presença confirmada: Primeira consulta — .+\. Obrigado!$/);

      // Second tap: already confirmed → refused by the rules, nothing new.
      await reply(w.tenant.id, w.patient.id, AGENDA_BUTTON_PAYLOADS.confirm(appt.id));
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('confirming through the app does not post the WhatsApp ack', async () => {
    const w = await agendaWorld(t, { modules: ['chat'] });
    const appt = await createAppointment(t, w, consultBody(w, 3, '10:00', { notifyPatient: false }));
    const chat = t.core.services.get('chat')!;
    const spy = vi.spyOn(chat, 'postMessage');
    try {
      const res = await t.app.inject({ method: 'POST', url: `${BASE}/me/appointments/${appt.id}/confirm`, headers: await t.login(w.patient) });
      expect(res.statusCode, res.body).toBe(200);
      expect(spy).not.toHaveBeenCalled();
      const audit = await t.db
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.entityId, appt.id), eq(auditLogs.action, 'agenda.appointment.confirm')));
      expect(audit[0]!.metadata).not.toHaveProperty('via');
    } finally {
      spy.mockRestore();
    }
  });

  it('button "agenda.reschedule:<id>" opens a reschedule request echoed on the external channel', async () => {
    const w = await agendaWorld(t, { modules: ['chat'] });
    const appt = await createAppointment(t, w, consultBody(w, 3, '10:00', { notifyPatient: false }));
    const chat = t.core.services.get('chat')!;
    const spy = vi.spyOn(chat, 'postMessage');
    try {
      await reply(w.tenant.id, w.patient.id, ` ${AGENDA_BUTTON_PAYLOADS.reschedule(appt.id)} `);
      const d = await detail(w, appt.id);
      expect(d.status).toBe('reschedule_requested');
      expect(d.rescheduleRequest).toMatchObject({ message: WHATSAPP_RESCHEDULE_MESSAGE, preferredPeriods: null });
      const audit = await t.db
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.entityId, appt.id), eq(auditLogs.action, 'agenda.reschedule.request')));
      expect(audit[0]).toMatchObject({ actorType: 'user', actorId: w.patient.id, metadata: { via: 'whatsapp' } });
      expect(spy).toHaveBeenCalledTimes(1);
      expect(spy.mock.calls[0]![1]).toMatchObject({ patientId: w.patient.id, external: true });
    } finally {
      spy.mockRestore();
    }
  });

  it('ignores replies that the app rules or the tenant boundary refuse', async () => {
    const w = await agendaWorld(t, { modules: ['chat'] });
    const other = await agendaWorld(t, { name: 'Clínica Aurora', modules: ['chat'] });
    const appt = await createAppointment(t, w, consultBody(w, 3, '10:00', { notifyPatient: false }));
    const pending = async () => expect((await detail(w, appt.id)).status).toBe('pending_confirmation');

    // Unknown / malformed payloads.
    await reply(w.tenant.id, w.patient.id, 'journey.task:abc');
    await reply(w.tenant.id, w.patient.id, 'agenda.confirm:not-a-uuid');
    await reply(w.tenant.id, w.patient.id, `agenda.cancel:${appt.id}`);
    await pending();
    // Another patient of the same clinic.
    await reply(w.tenant.id, w.otherPatient.id, AGENDA_BUTTON_PAYLOADS.confirm(appt.id));
    await pending();
    // Same appointment id announced for another tenant / a patient of another tenant.
    await reply(other.tenant.id, other.patient.id, AGENDA_BUTTON_PAYLOADS.confirm(appt.id));
    await reply(other.tenant.id, w.patient.id, AGENDA_BUTTON_PAYLOADS.confirm(appt.id));
    await reply(w.tenant.id, other.patient.id, AGENDA_BUTTON_PAYLOADS.confirm(appt.id));
    await pending();
    // A staff user id is never treated as the patient.
    await reply(w.tenant.id, w.staff.id, AGENDA_BUTTON_PAYLOADS.confirm(appt.id));
    await pending();

    // Disabled patient.
    await t.db.update(users).set({ status: 'disabled' }).where(eq(users.id, w.patient.id));
    await reply(w.tenant.id, w.patient.id, AGENDA_BUTTON_PAYLOADS.confirm(appt.id));
    await pending();
    await t.db.update(users).set({ status: 'active' }).where(eq(users.id, w.patient.id));

    // Clinic does not let patients reschedule (the confirm button still works there).
    const strict = await agendaWorld(t, { name: 'Clínica Estrita', modules: ['chat'], settings: { patientCanReschedule: false } });
    const strictAppt = await createAppointment(t, strict, consultBody(strict, 3, '11:00', { notifyPatient: false }));
    await reply(strict.tenant.id, strict.patient.id, AGENDA_BUTTON_PAYLOADS.reschedule(strictAppt.id));
    expect((await detail(strict, strictAppt.id)).status).toBe('pending_confirmation');
    await reply(strict.tenant.id, strict.patient.id, AGENDA_BUTTON_PAYLOADS.confirm(strictAppt.id));
    expect((await detail(strict, strictAppt.id)).status).toBe('confirmed');

    // Agenda disabled for the clinic.
    await t.factory.disableModule(w.tenant.id, 'agenda');
    await reply(w.tenant.id, w.patient.id, AGENDA_BUTTON_PAYLOADS.confirm(appt.id));
    const [row] = await t.db.select().from(agendaAppointments).where(eq(agendaAppointments.id, appt.id));
    expect(row!.status).toBe('pending_confirmation');
  });
});
