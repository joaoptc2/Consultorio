import { randomUUID } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JourneyCaseDetailDto } from '@jornada/shared';
import { notifications } from '../../core/db/schema.js';
import type { DomainEvents } from '../../core/events/types.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { journeyModule } from './index.js';
import { JOURNEY_TENANT_TICK_JOB, JOURNEY_TICK_CRON, JOURNEY_TICK_JOB } from './runtime.js';
import { journeyCaseTasks, journeyCases } from './schema.js';
import { BASE, dayAt, journeyWorld, sampleCase, uploadFile } from './test-utils.js';

type AgendaEvent = DomainEvents['agenda.appointment.changed'];

function agendaEvent(over: Partial<AgendaEvent> & Pick<AgendaEvent, 'tenantId'>): AgendaEvent {
  const startsAt = over.startsAt ?? dayAt(20).toISOString();
  return {
    appointmentId: randomUUID(),
    change: 'created',
    fromGoogle: false,
    patientId: null,
    kind: 'surgery',
    status: 'scheduled',
    startsAt,
    endsAt: new Date(new Date(startsAt).getTime() + 3 * 3_600_000).toISOString(),
    admissionAt: null,
    locationName: null,
    professionalId: null,
    caseId: null,
    ...over,
  } as AgendaEvent;
}

describe('journey — jobs, agenda listener and service', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ modules: [journeyModule] });
  });
  afterAll(async () => {
    await t.close();
  });

  async function detail(user: { id: string; tenantId: string; role: string }, id: string): Promise<JourneyCaseDetailDto> {
    const res = await t.app.inject({ method: 'GET', url: `${BASE}/cases/${id}`, headers: await t.login(user) });
    return res.json() as JourneyCaseDetailDto;
  }

  // ---------------------------------------------------------------------------------------------- jobs

  it('registers the hourly tick and fans out only to tenants with the module enabled', async () => {
    expect(t.jobs.schedules.get(JOURNEY_TICK_JOB)?.cron).toBe(JOURNEY_TICK_CRON);
    const on = await journeyWorld(t);
    const off = await journeyWorld(t, { name: 'Sem jornada' });
    await t.factory.disableModule(off.tenant.id, 'journey');

    await t.jobs.trigger(JOURNEY_TICK_JOB);
    const queued = t.jobs.pending(JOURNEY_TENANT_TICK_JOB).map((j) => (j.data as { tenantId: string }).tenantId);
    expect(queued).toContain(on.tenant.id);
    expect(queued).not.toContain(off.tenant.id);
    // Deduplicated per tenant while queued.
    await t.jobs.trigger(JOURNEY_TICK_JOB);
    expect(t.jobs.pending(JOURNEY_TENANT_TICK_JOB).filter((j) => (j.data as { tenantId: string }).tenantId === on.tenant.id)).toHaveLength(1);
    const result = await t.jobs.drain();
    expect(result.failed).toEqual([]);
  });

  it('tenant tick advances statuses (surgery passed → post_op) and syncs stage statuses', async () => {
    const w = await journeyWorld(t);
    const c = await sampleCase(t, w, { surgeryDays: 3 });
    // Simulate time passing: the surgery happened yesterday.
    await t.db.update(journeyCases).set({ surgeryAt: dayAt(-1) }).where(eq(journeyCases.id, c.id));
    const events: unknown[] = [];
    const off = t.core.events.on('journey.case.updated', (e) => {
      events.push(e);
    });
    try {
      await t.jobs.send(JOURNEY_TENANT_TICK_JOB, { tenantId: w.tenant.id });
      await t.jobs.drain();
    } finally {
      off();
    }
    const [row] = await t.db.select().from(journeyCases).where(eq(journeyCases.id, c.id));
    expect(row!.status).toBe('post_op');
    expect(events).toEqual([{ tenantId: w.tenant.id, caseId: c.id, patientId: w.patient.id, status: 'post_op', surgeryAt: dayAt(-1).toISOString() }]);
    const d = await detail(w.staff, c.id);
    expect(d.stages.find((s) => s.kind === 'surgery')!.status).toBe('done');
    expect(d.phase.label).toBe('Pós · 1º dia');
  });

  it('tenant tick is a no-op when the module is disabled', async () => {
    const w = await journeyWorld(t);
    const c = await sampleCase(t, w, { surgeryDays: 3 });
    await t.db.update(journeyCases).set({ surgeryAt: dayAt(-1) }).where(eq(journeyCases.id, c.id));
    await t.factory.disableModule(w.tenant.id, 'journey');
    await t.jobs.send(JOURNEY_TENANT_TICK_JOB, { tenantId: w.tenant.id });
    await t.jobs.drain();
    const [row] = await t.db.select().from(journeyCases).where(eq(journeyCases.id, c.id));
    expect(row!.status).toBe('pre_op');
  });

  it('sends one reminder per patient for pending tasks due tomorrow, only once', async () => {
    const w = await journeyWorld(t, { settings: { reminderHour: 0 } });
    // Surgery in 2 days → "Jejum de 8 horas" (-1) is due tomorrow.
    const c = await sampleCase(t, w, { surgeryDays: 2 });
    const reminders: DomainEvents['journey.task.reminder.sent'][] = [];
    const off = t.core.events.on('journey.task.reminder.sent', (e) => {
      reminders.push(e);
    });
    await t.jobs.send(JOURNEY_TENANT_TICK_JOB, { tenantId: w.tenant.id });
    await t.jobs.drain();
    off();
    const notes = await t.db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, w.patient.id), eq(notifications.type, 'journey.task.reminder')));
    expect(notes).toHaveLength(1);
    expect(notes[0]!.body).toContain('Jejum de 8 horas');
    expect(notes[0]!.url).toBe('/orientacoes');
    expect(t.push.forUser(w.patient.id)).toHaveLength(1);

    const [jejum] = await t.db
      .select()
      .from(journeyCaseTasks)
      .where(and(eq(journeyCaseTasks.caseId, c.id), eq(journeyCaseTasks.title, 'Jejum de 8 horas')));
    expect(jejum!.reminderSentAt).not.toBeNull();
    // One event per patient for external channels (no task titles: no clinical content).
    expect(reminders).toEqual([{ tenantId: w.tenant.id, patientId: w.patient.id, caseId: c.id, count: 1, dueAt: jejum!.dueAt!.toISOString() }]);

    await t.jobs.send(JOURNEY_TENANT_TICK_JOB, { tenantId: w.tenant.id });
    await t.jobs.drain();
    const again = await t.db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, w.patient.id), eq(notifications.type, 'journey.task.reminder')));
    expect(again).toHaveLength(1);
  });

  it('does not remind when taskReminders is off or the task is done', async () => {
    const w = await journeyWorld(t, { settings: { reminderHour: 0, taskReminders: false } });
    await sampleCase(t, w, { surgeryDays: 2 });
    await t.jobs.send(JOURNEY_TENANT_TICK_JOB, { tenantId: w.tenant.id });
    await t.jobs.drain();
    expect(t.push.forUser(w.patient.id)).toHaveLength(0);

    const w2 = await journeyWorld(t, { settings: { reminderHour: 0 } });
    const c2 = await sampleCase(t, w2, { surgeryDays: 2 });
    const jejum = c2.tasks.find((x) => x.title === 'Jejum de 8 horas')!;
    await t.app.inject({ method: 'POST', url: `${BASE}/me/tasks/${jejum.id}/complete`, headers: await t.login(w2.patient) });
    await t.jobs.send(JOURNEY_TENANT_TICK_JOB, { tenantId: w2.tenant.id });
    await t.jobs.drain();
    expect(t.push.forUser(w2.patient.id)).toHaveLength(0);
  });

  // ---------------------------------------------------------------------------------------------- agenda listener

  it('a surgery appointment sets the date, admission time and location of the active case (status surgery_scheduled)', async () => {
    const w = await journeyWorld(t);
    const c = await sampleCase(t, w, { surgeryDays: null });
    expect(c.status).toBe('evaluation');
    const startsAt = dayAt(20, 7, 0);
    const appointmentId = randomUUID();
    await t.core.events.emit(
      'agenda.appointment.changed',
      agendaEvent({
        tenantId: w.tenant.id,
        appointmentId,
        patientId: w.patient.id,
        startsAt: startsAt.toISOString(),
        admissionAt: dayAt(20, 6, 0).toISOString(),
        locationName: 'Hospital Vila Serena',
      }),
    );
    const d = await detail(w.staff, c.id);
    expect(d).toMatchObject({
      status: 'surgery_scheduled',
      admissionTime: '06:00',
      location: 'Hospital Vila Serena',
      surgeryAppointmentId: appointmentId,
      daysUntilSurgery: 20,
    });
    expect(new Date(d.tasks.find((x) => x.title === 'Jejum de 8 horas')!.dueAt!).getTime()).toBe(dayAt(19).getTime());

    // Rescheduled in the agenda → due dates follow.
    await t.core.events.emit(
      'agenda.appointment.changed',
      agendaEvent({ tenantId: w.tenant.id, appointmentId, change: 'updated', patientId: w.patient.id, startsAt: dayAt(25).toISOString() }),
    );
    const moved = await detail(w.staff, c.id);
    expect(moved.daysUntilSurgery).toBe(25);
    expect(moved.location).toBe('Hospital Vila Serena');

    // Cancelled → back to "A definir" and pre_op.
    await t.core.events.emit(
      'agenda.appointment.changed',
      agendaEvent({ tenantId: w.tenant.id, appointmentId, change: 'cancelled', status: 'cancelled', patientId: w.patient.id, startsAt: dayAt(25).toISOString() }),
    );
    const cancelled = await detail(w.staff, c.id);
    expect(cancelled).toMatchObject({ surgeryAt: null, status: 'pre_op', surgeryAppointmentId: null });
  });

  it('ignores non-surgery appointments, other dates, other tenants and disabled tenants', async () => {
    const w = await journeyWorld(t);
    const c = await sampleCase(t, w, { surgeryDays: 8 });
    const before = c.surgeryAt;
    // Consultation: ignored.
    await t.core.events.emit('agenda.appointment.changed', agendaEvent({ tenantId: w.tenant.id, patientId: w.patient.id, kind: 'consultation' }));
    // Surgery on another date while the case already has a date (not linked): ignored.
    await t.core.events.emit('agenda.appointment.changed', agendaEvent({ tenantId: w.tenant.id, patientId: w.patient.id, startsAt: dayAt(30).toISOString() }));
    // Linked by caseId but from another tenant: ignored.
    const other = await journeyWorld(t);
    await t.core.events.emit('agenda.appointment.changed', agendaEvent({ tenantId: other.tenant.id, caseId: c.id, startsAt: dayAt(30).toISOString() }));
    expect((await detail(w.staff, c.id)).surgeryAt).toBe(before);

    // Explicit caseId links even when a date exists.
    await t.core.events.emit('agenda.appointment.changed', agendaEvent({ tenantId: w.tenant.id, caseId: c.id, patientId: w.patient.id, startsAt: dayAt(12).toISOString() }));
    expect((await detail(w.staff, c.id)).daysUntilSurgery).toBe(12);

    await t.factory.disableModule(w.tenant.id, 'journey');
    await t.core.events.emit('agenda.appointment.changed', agendaEvent({ tenantId: w.tenant.id, caseId: c.id, patientId: w.patient.id, startsAt: dayAt(40).toISOString() }));
    const [row] = await t.db.select().from(journeyCases).where(eq(journeyCases.id, c.id));
    expect(row!.surgeryAt!.getTime()).toBe(dayAt(12).getTime());
  });

  // ---------------------------------------------------------------------------------------------- service

  it('provides the journey service (summary of the active case; null when disabled or without case)', async () => {
    const w = await journeyWorld(t);
    const c = await sampleCase(t, w, { surgeryDays: 8 });
    const file = await uploadFile(t, w.patient);
    await t.app.inject({
      method: 'POST',
      url: `${BASE}/me/exams/${c.exams.find((e) => e.name === 'ECG')!.id}/files`,
      headers: await t.login(w.patient),
      payload: { fileIds: [file.id] },
    });
    const svc = t.core.services.require('journey');
    const summary = await svc.getPatientSummary(w.tenant.id, w.patient.id);
    expect(summary).toEqual({
      caseId: c.id,
      procedureName: 'Mastopexia com prótese',
      surgeonId: w.doctor.id,
      surgeonName: 'Dr. Samir Fádels',
      surgeryAt: dayAt(8).toISOString(),
      admissionTime: '06:00',
      location: 'Hospital Vila Serena',
      status: 'pre_op',
      phaseLabel: 'Pré · exames pendentes',
      phaseTone: 'accent',
      pendingLabel: 'Hemograma, coagulograma e glicemia',
      nextStep: 'Cobrar hemograma, coagulograma e glicemia',
    });
    expect(await svc.getPatientSummary(w.tenant.id, w.otherPatient.id)).toBeNull();
    const map = await svc.getPatientSummaries(w.tenant.id, [w.patient.id, w.otherPatient.id]);
    expect([...map.keys()]).toEqual([w.patient.id]);
    // Another tenant id never returns this patient's data.
    const other = await journeyWorld(t);
    expect(await svc.getPatientSummary(other.tenant.id, w.patient.id)).toBeNull();

    await t.factory.disableModule(w.tenant.id, 'journey');
    expect(await svc.getPatientSummary(w.tenant.id, w.patient.id)).toBeNull();
    expect((await svc.getPatientSummaries(w.tenant.id, [w.patient.id])).size).toBe(0);
  });

  it('exposes public settings in the bootstrap and keeps defaults', async () => {
    const w = await journeyWorld(t, { settings: { patientExamUpload: false, maxFilesPerExam: 3 } });
    const res = await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: t.anon(w.tenant) });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { modules: { key: string; settings: Record<string, unknown> }[] };
    const journey = body.modules.find((m) => m.key === 'journey');
    expect(journey?.settings).toEqual({ patientExamUpload: false, maxFilesPerExam: 3 });
    expect(journeyModule.settingsSchema.parse({})).toEqual({
      pendingExamsWindowDays: 10,
      todoWindowDays: 10,
      taskReminders: true,
      reminderHour: 9,
      notifyStaffOnExamSubmitted: true,
      patientExamUpload: true,
      maxFilesPerExam: 10,
    });
  });
});
