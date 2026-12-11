import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { BASE as AGENDA, agendaWorld, consultBody, createAppointment } from '../../modules/agenda/test-utils.js';
import { BASE as CHAT, startConversation } from '../../modules/chat/test-utils.js';
import { BASE as JOURNEY, sampleCase, uploadFile } from '../../modules/journey/test-utils.js';
import { auditLogs } from '../db/schema.js';

/** SEC-3: list/search reads are minimized and every staff read of patient data is audited. */
describe('patient data reads: minimization and audit', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ rateLimit: false, socket: false });
  });
  afterAll(async () => {
    await t.close();
  });

  const auditsBy = (actorId: string, action: string) =>
    t.db.select().from(auditLogs).where(and(eq(auditLogs.actorId, actorId), eq(auditLogs.action, action)));

  it('GET /api/patients returns no CPF, birth date or internal notes, and audits the list without the typed text', async () => {
    const tenant = await t.factory.tenant();
    const doctor = await t.factory.doctor(tenant);
    const staff = await t.factory.staff(tenant);
    const created = await t.app.inject({
      method: 'POST',
      url: '/api/patients',
      headers: await t.login(staff),
      payload: { name: 'Juliana Prado', email: 'juliana@exemplo.test', cpf: '529.982.247-25', birthDate: '1987-07-22', notes: 'Alergia a dipirona (nota interna)' },
    });
    expect(created.statusCode).toBe(201);
    const patientId = created.json().id as string;

    const list = await t.app.inject({ method: 'GET', url: '/api/patients?pageSize=100&q=juliana', headers: await t.login(doctor) });
    expect(list.statusCode).toBe(200);
    const [item] = list.json().items;
    expect(item).toMatchObject({ id: patientId, name: 'Juliana Prado', email: 'juliana@exemplo.test' });
    for (const field of ['cpf', 'birthDate', 'notes', 'consentAt']) expect(item).not.toHaveProperty(field);
    expect(list.body).not.toContain('52998224725');
    expect(list.body).not.toContain('dipirona');

    const [audit] = await auditsBy(doctor.id, 'patient.list');
    expect(audit).toBeDefined();
    expect(audit!.metadata).toMatchObject({ search: true, queryLength: 7, resultCount: 1, patientIds: [patientId] });
    expect(JSON.stringify(audit!.metadata)).not.toContain('juliana');

    // The full record keeps the sensitive fields (and stays audited as patient.view).
    const record = await t.app.inject({ method: 'GET', url: `/api/patients/${patientId}`, headers: await t.login(doctor) });
    expect(record.json()).toMatchObject({ cpf: '52998224725', notes: 'Alergia a dipirona (nota interna)' });
    expect(await auditsBy(doctor.id, 'patient.view')).toHaveLength(1);
  });

  it('audits journey patient cases/summary/search, chat conversation detail and file metadata reads', async () => {
    const tenant = await t.factory.tenant({ modules: ['journey', 'chat'] });
    const admin = await t.factory.admin(tenant);
    const staff = await t.factory.staff(tenant);
    const doctor = await t.factory.doctor(tenant);
    const patient = await t.factory.patient(tenant, { name: 'Mariana Costa' });
    const otherPatient = await t.factory.patient(tenant, { name: 'Carla Mendes' });
    const w = { tenant, admin, staff, doctor, doctor2: doctor, patient, otherPatient };
    await sampleCase(t, w);
    const h = await t.login(staff);

    expect((await t.app.inject({ method: 'GET', url: `${JOURNEY}/patients/${patient.id}/cases`, headers: h })).statusCode).toBe(200);
    expect((await t.app.inject({ method: 'GET', url: `${JOURNEY}/patients/${patient.id}/summary`, headers: h })).statusCode).toBe(200);
    expect((await t.app.inject({ method: 'GET', url: `${JOURNEY}/cases?q=mariana`, headers: h })).statusCode).toBe(200);
    expect((await t.app.inject({ method: 'GET', url: `${JOURNEY}/cases`, headers: h })).statusCode).toBe(200);
    expect(await auditsBy(staff.id, 'journey.patient_cases.view')).toMatchObject([{ entityId: patient.id }]);
    expect(await auditsBy(staff.id, 'journey.patient_summary.view')).toMatchObject([{ entityId: patient.id }]);
    const searches = await auditsBy(staff.id, 'journey.case.search');
    expect(searches).toHaveLength(1); // the unfiltered dashboard list is not a search
    expect(searches[0]!.metadata).toMatchObject({ search: true, patientIds: [patient.id] });

    const { conversationId } = await startConversation(t, patient);
    expect((await t.app.inject({ method: 'GET', url: `${CHAT}/conversations/${conversationId}`, headers: h })).statusCode).toBe(200);
    expect((await t.app.inject({ method: 'GET', url: `${CHAT}/patients/${patient.id}/conversation`, headers: h })).statusCode).toBe(200);
    expect((await t.app.inject({ method: 'GET', url: `${CHAT}/conversations?q=mari`, headers: h })).statusCode).toBe(200);
    expect(await auditsBy(staff.id, 'chat.conversation.detail')).toHaveLength(2);
    expect(await auditsBy(staff.id, 'chat.conversation.search')).toHaveLength(1);

    const file = await uploadFile(t, patient);
    expect((await t.app.inject({ method: 'GET', url: `/api/files/${file.id}/meta`, headers: h })).statusCode).toBe(200);
    expect(await auditsBy(staff.id, 'file.meta')).toMatchObject([{ entityId: file.id, metadata: { patientId: patient.id } }]);
    // The patient reading her own data is not audited.
    expect((await t.app.inject({ method: 'GET', url: `/api/files/${file.id}/meta`, headers: await t.login(patient) })).statusCode).toBe(200);
    expect(await auditsBy(patient.id, 'file.meta')).toHaveLength(0);
  });

  it('audits the staff .ics download of an appointment', async () => {
    const w = await agendaWorld(t);
    const appt = await createAppointment(t, w, consultBody(w, 2, '10:00'));
    const res = await t.app.inject({ method: 'GET', url: `${AGENDA}/appointments/${appt.id}/ics`, headers: await t.login(w.staff) });
    expect(res.statusCode).toBe(200);
    expect(await auditsBy(w.staff.id, 'agenda.appointment.ics')).toMatchObject([{ entityId: appt.id, metadata: { patientId: w.patient.id } }]);
  });
});
