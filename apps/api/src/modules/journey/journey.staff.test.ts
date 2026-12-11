import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  JourneyCaseDetailDto,
  JourneyCaseListResponse,
  JourneyPatientCasesResponse,
  JourneyPatientSummaryResponse,
  JourneyStatsDto,
} from '@jornada/shared';
import { auditLogs, notifications } from '../../core/db/schema.js';
import { type TestApp, type TestUser, buildTestApp } from '../../test/helpers.js';
import { journeyModule } from './index.js';
import { journeyCases } from './schema.js';
import { BASE, type JourneyWorld, createCase, createTemplate, dayAt, journeyWorld, sampleCase, uploadFile } from './test-utils.js';

type ErrorBody = { error: { code: string; message: string; details?: { path: string; message: string }[] } };

describe('journey — staff endpoints', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ modules: [journeyModule] });
  });
  afterAll(async () => {
    await t.close();
  });

  async function call<T>(user: TestUser, method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE', url: string, payload?: unknown) {
    const res = await t.app.inject({
      method,
      url: `${BASE}${url}`,
      headers: await t.login(user),
      ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
    });
    return { status: res.statusCode, body: res.json() as T };
  }

  async function auditActions(tenantId: string): Promise<string[]> {
    const rows = await t.db.select().from(auditLogs).where(eq(auditLogs.tenantId, tenantId));
    return rows.map((r) => r.action);
  }

  // ---------------------------------------------------------------------------------------------- create

  it('creates a case from a procedure (default template copied, due dates from the surgery date)', async () => {
    const w = await journeyWorld(t);
    const templateId = await createTemplate(t, w.admin);
    const proc = await call<{ id: string; defaultTemplateName: string }>(w.admin, 'POST', '/procedures', {
      name: 'Mastopexia com prótese',
      defaultTemplateId: templateId,
    });
    expect(proc.status).toBe(201);
    expect(proc.body.defaultTemplateName).toBe('Cirurgia de mama');

    const surgeryAt = dayAt(8);
    const res = await call<JourneyCaseDetailDto>(w.doctor, 'POST', '/cases', {
      patientId: w.patient.id,
      procedureId: proc.body.id,
      surgeonId: w.doctor.id,
      surgeryAt: surgeryAt.toISOString(),
      admissionTime: '06:00',
      location: 'Hospital Vila Serena',
    });
    expect(res.status).toBe(201);
    const c = res.body;
    expect(c).toMatchObject({
      procedureName: 'Mastopexia com prótese',
      procedureId: proc.body.id,
      templateId,
      status: 'pre_op',
      statusLabel: 'Pré-operatório',
      active: true,
      daysUntilSurgery: 8,
      nextStep: 'Cobrar hemograma, coagulograma, glicemia e ECG',
      nextStepSource: 'computed',
      pendingLabel: 'Hemograma, coagulograma, glicemia e ECG',
    });
    expect(c.patient).toMatchObject({ id: w.patient.id, name: 'Mariana Costa' });
    expect(c.surgeon?.name).toBe('Dr. Samir Fádels');
    expect(c.stages).toHaveLength(8);
    expect(c.tasks).toHaveLength(8);
    expect(c.exams.map((e) => e.name)).toEqual(['Hemograma', 'Coagulograma', 'Glicemia', 'ECG']);
    const jejum = c.tasks.find((x) => x.title === 'Jejum de 8 horas')!;
    expect(new Date(jejum.dueAt!).getTime()).toBe(dayAt(7).getTime());
    const alta = c.stages.find((s) => s.title === 'Alta')!;
    expect(new Date(alta.dueAt!).getTime()).toBe(dayAt(98).getTime());
    expect(c.stages.find((s) => s.title === 'Consulta de avaliação')!.dueAt).toBeNull();
    expect(c.taskProgress).toEqual({ pre: { done: 0, total: 6 }, post: { done: 0, total: 2 } });

    expect(await auditActions(w.tenant.id)).toContain('journey.case.create');
    const updated = t.realtime.emitted.filter((e) => e.event === 'journey:case.updated');
    expect(updated.length).toBeGreaterThan(0);
  });

  it('creates an evaluation case without date or template; templateId null skips the default template', async () => {
    const w = await journeyWorld(t);
    const templateId = await createTemplate(t, w.admin);
    const proc = await call<{ id: string }>(w.admin, 'POST', '/procedures', { name: 'Prótese de mama', defaultTemplateId: templateId });
    const c = await createCase(t, w.staff, {
      patientId: w.patient.id,
      procedureId: proc.body.id,
      templateId: null,
      nextStepNote: 'Enviar orçamento e datas livres',
    });
    expect(c).toMatchObject({ status: 'evaluation', surgeryAt: null, nextStep: 'Enviar orçamento e datas livres', nextStepSource: 'note' });
    expect(c.phase).toMatchObject({ key: 'evaluation', label: 'Avaliação feita', tone: 'info' });
    expect(c.stages).toHaveLength(0);

    // Applying a template afterwards appends its content.
    const applied = await call<JourneyCaseDetailDto>(w.staff, 'POST', `/cases/${c.id}/template`, { templateId });
    expect(applied.status).toBe(200);
    expect(applied.body.stages).toHaveLength(8);
    expect(applied.body.templateId).toBe(templateId);
  });

  it('validates the create body and refuses a second active case', async () => {
    const w = await journeyWorld(t);
    const noProc = await call<ErrorBody>(w.staff, 'POST', '/cases', { patientId: w.patient.id });
    expect(noProc.status).toBe(400);
    expect(noProc.body.error.code).toBe('VALIDATION_ERROR');
    expect(noProc.body.error.details!.some((d) => d.path === 'body.procedureName')).toBe(true);

    const badDate = await call<ErrorBody>(w.staff, 'POST', '/cases', { patientId: w.patient.id, procedureName: 'X', surgeryAt: '17/12/2026' });
    expect(badDate.status).toBe(400);

    const notPatient = await call<ErrorBody>(w.staff, 'POST', '/cases', { patientId: w.staff.id, procedureName: 'X' });
    expect(notPatient.status).toBe(404);

    const badSurgeon = await call<ErrorBody>(w.staff, 'POST', '/cases', { patientId: w.patient.id, procedureName: 'X', surgeonId: w.otherPatient.id });
    expect(badSurgeon.status).toBe(400);
    expect(badSurgeon.body.error.details![0]!.path).toBe('body.surgeonId');

    const first = await createCase(t, w.staff, { patientId: w.patient.id, procedureName: 'Lipo' });
    const dup = await call<ErrorBody & { error: { details: { caseId: string } } }>(w.staff, 'POST', '/cases', {
      patientId: w.patient.id,
      procedureName: 'Outra',
    });
    expect(dup.status).toBe(409);
    expect(dup.body.error.code).toBe('JOURNEY_ACTIVE_CASE_EXISTS');
    expect(dup.body.error.details).toEqual({ caseId: first.id });

    // After closing the first one, a new case is allowed.
    const closed = await call<JourneyCaseDetailDto>(w.staff, 'PATCH', `/cases/${first.id}`, { status: 'completed' });
    expect(closed.body).toMatchObject({ status: 'completed', active: false });
    expect(closed.body.completedAt).not.toBeNull();
    const second = await call<JourneyCaseDetailDto>(w.staff, 'POST', '/cases', { patientId: w.patient.id, procedureName: 'Outra' });
    expect(second.status).toBe(201);
  });

  // ---------------------------------------------------------------------------------------------- list & detail

  it('lists active cases sorted by surgery date (undated last) with phase and next step; filters work', async () => {
    const w = await journeyWorld(t);
    const templateId = await createTemplate(t, w.admin);
    const third = await t.factory.patient(w.tenant, { name: 'Fernanda Rocha' });
    const fourth = await t.factory.patient(w.tenant, { name: 'Beatriz Lima' });
    await sampleCase(t, w, { templateId, surgeryDays: 8 });
    await sampleCase(t, w, { templateId, surgeryDays: -6, patient: w.otherPatient, extra: { surgeonId: w.doctor2.id } });
    await createCase(t, w.staff, { patientId: third.id, procedureName: 'Mastopexia com prótese', nextStepNote: 'Enviar orçamento e datas livres' });
    const done = await createCase(t, w.staff, { patientId: fourth.id, procedureName: 'Lipo tecnológica' });
    await call(w.staff, 'PATCH', `/cases/${done.id}`, { status: 'completed' });

    const res = await call<JourneyCaseListResponse>(w.staff, 'GET', '/cases');
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(3);
    expect(res.body.items.map((i) => i.patient.name)).toEqual(['Mariana Costa', 'Carla Mendes', 'Fernanda Rocha']);
    const [mariana, carla, fernanda] = res.body.items;
    expect(mariana!.phase.label).toBe('Pré · exames pendentes');
    expect(mariana!.exams).toEqual({ toSend: 4, awaitingReview: 0 });
    expect(carla!.status).toBe('post_op'); // surgery 6 days ago → advanced automatically
    expect(carla!.phase).toMatchObject({ key: 'post', label: 'Pós · 6º dia', postOpDay: 6 });
    expect(fernanda!).toMatchObject({ surgeryAt: null, nextStep: 'Enviar orçamento e datas livres', nextStepSource: 'note' });

    const all = await call<JourneyCaseListResponse>(w.staff, 'GET', '/cases?status=all');
    expect(all.body.total).toBe(4);
    const completed = await call<JourneyCaseListResponse>(w.staff, 'GET', '/cases?status=completed');
    expect(completed.body.items.map((i) => i.patient.name)).toEqual(['Beatriz Lima']);
    const bySurgeon = await call<JourneyCaseListResponse>(w.staff, 'GET', `/cases?surgeonId=${w.doctor2.id}`);
    expect(bySurgeon.body.items.map((i) => i.patient.name)).toEqual(['Carla Mendes']);
    const search = await call<JourneyCaseListResponse>(w.staff, 'GET', '/cases?q=fern');
    expect(search.body.items.map((i) => i.patient.name)).toEqual(['Fernanda Rocha']);
    const byName = await call<JourneyCaseListResponse>(w.staff, 'GET', '/cases?sort=name&pageSize=2');
    expect(byName.body.items.map((i) => i.patient.name)).toEqual(['Carla Mendes', 'Fernanda Rocha']);
    expect(byName.body).toMatchObject({ total: 3, page: 1, pageSize: 2 });
    const asc = await call<JourneyCaseListResponse>(w.staff, 'GET', '/cases?order=asc');
    expect(asc.body.items.map((i) => i.patient.name)).toEqual(['Carla Mendes', 'Mariana Costa', 'Fernanda Rocha']);

    const bad = await call<ErrorBody>(w.staff, 'GET', '/cases?status=nope');
    expect(bad.status).toBe(400);
  });

  it('GET /cases/:id is audited; patient history lists every case with the current one', async () => {
    const w = await journeyWorld(t);
    const old = await createCase(t, w.staff, { patientId: w.patient.id, procedureName: 'Lipo tecnológica' });
    await call(w.staff, 'PATCH', `/cases/${old.id}`, { status: 'completed' });
    const c = await sampleCase(t, w);
    const res = await call<JourneyCaseDetailDto>(w.doctor, 'GET', `/cases/${c.id}`);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(c.id);
    const views = await t.db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, w.tenant.id), eq(auditLogs.action, 'journey.case.view')));
    expect(views).toHaveLength(1);
    expect(views[0]!.actorId).toBe(w.doctor.id);

    const history = await call<JourneyPatientCasesResponse>(w.staff, 'GET', `/patients/${w.patient.id}/cases`);
    expect(history.status).toBe(200);
    expect(history.body.currentCaseId).toBe(c.id);
    expect(history.body.items.map((i) => i.id)).toEqual([c.id, old.id]);
    expect(history.body.items[1]).toMatchObject({ status: 'completed', active: false });

    const missing = await call<ErrorBody>(w.staff, 'GET', `/cases/${w.patient.id}`);
    expect(missing.status).toBe(404);
    const badId = await call<ErrorBody>(w.staff, 'GET', '/cases/123');
    expect(badId.status).toBe(400);
  });

  it('GET /patients/:id/summary returns the active case summary (not audited); null without an active case', async () => {
    const w = await journeyWorld(t);
    const none = await call<JourneyPatientSummaryResponse>(w.staff, 'GET', `/patients/${w.patient.id}/summary`);
    expect(none.status).toBe(200);
    expect(none.body.summary).toBeNull();

    const c = await sampleCase(t, w);
    const res = await call<JourneyPatientSummaryResponse>(w.doctor, 'GET', `/patients/${w.patient.id}/summary`);
    expect(res.status).toBe(200);
    expect(res.body.summary).toMatchObject({
      caseId: c.id,
      procedureName: 'Mastopexia com prótese',
      surgeonId: w.doctor.id,
      surgeonName: 'Dr. Samir Fádels',
      admissionTime: '06:00',
      location: 'Hospital Vila Serena',
      status: 'pre_op',
      statusLabel: 'Pré-operatório',
      phase: { key: 'pre_pending', label: 'Pré · exames pendentes', tone: 'accent', postOpDay: null },
      phaseLabel: 'Pré · exames pendentes',
      phaseTone: 'accent',
      pendingLabel: 'Hemograma, coagulograma, glicemia e ECG',
    });
    expect(res.body.summary?.surgeryAt).toBe(c.surgeryAt);
    const views = await t.db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, w.tenant.id), eq(auditLogs.action, 'journey.case.view')));
    expect(views).toHaveLength(0);

    await call(w.staff, 'PATCH', `/cases/${c.id}`, { status: 'completed' });
    const closed = await call<JourneyPatientSummaryResponse>(w.staff, 'GET', `/patients/${w.patient.id}/summary`);
    expect(closed.body.summary).toBeNull();

    const forbidden = await call<ErrorBody>(w.patient, 'GET', `/patients/${w.patient.id}/summary`);
    expect(forbidden.status).toBe(403);
    const unknown = await call<ErrorBody>(w.staff, 'GET', `/patients/${c.id}/summary`);
    expect(unknown.status).toBe(404);
  });

  it('pending label follows the phase: no exam pendency in evaluation (regression), back once pre-op', async () => {
    const w = await journeyWorld(t);
    const c = await sampleCase(t, w, { surgeryDays: null });
    expect(c.status).toBe('evaluation');
    expect(c.phase.key).toBe('evaluation');
    expect(c.pendingLabel).toBeNull();
    const summary = await call<JourneyPatientSummaryResponse>(w.staff, 'GET', `/patients/${w.patient.id}/summary`);
    expect(summary.body.summary).toMatchObject({ phaseLabel: 'Avaliação feita', pendingLabel: null });
    const service = await t.core.services.require('journey').getPatientSummary(w.tenant.id, w.patient.id);
    expect(service).toMatchObject({ caseId: c.id, pendingLabel: null });

    const scheduled = await call<JourneyCaseDetailDto>(w.staff, 'PATCH', `/cases/${c.id}`, { surgeryAt: dayAt(8).toISOString() });
    expect(scheduled.status).toBe(200);
    expect(scheduled.body.pendingLabel).toBe('Hemograma, coagulograma, glicemia e ECG');
    const after = await call<JourneyPatientSummaryResponse>(w.staff, 'GET', `/patients/${w.patient.id}/summary`);
    expect(after.body.summary?.pendingLabel).toBe('Hemograma, coagulograma, glicemia e ECG');
  });

  // ---------------------------------------------------------------------------------------------- update

  it('changing surgeryAt recalculates automatic due dates, keeps manual ones and notifies the patient', async () => {
    const w = await journeyWorld(t);
    const c = await sampleCase(t, w, { surgeryDays: 8 });
    const jejum = c.tasks.find((x) => x.title === 'Jejum de 8 horas')!;
    const sutia = c.tasks.find((x) => x.title === 'Comprar o sutiã cirúrgico')!;
    const retorno = c.stages.find((s) => s.title === 'Retorno de 7 dias')!;

    // Manual dates (team-set) for one task and one stage.
    const manualTaskDate = dayAt(3, 10, 0);
    const manualStageDate = dayAt(20, 14, 0);
    expect((await call(w.staff, 'PATCH', `/cases/${c.id}/tasks/${sutia.id}`, { dueAt: manualTaskDate.toISOString() })).status).toBe(200);
    expect((await call(w.staff, 'PATCH', `/cases/${c.id}/stages/${retorno.id}`, { dueAt: manualStageDate.toISOString() })).status).toBe(200);

    const res = await call<JourneyCaseDetailDto>(w.staff, 'PATCH', `/cases/${c.id}`, { surgeryAt: dayAt(15).toISOString() });
    expect(res.status).toBe(200);
    const after = res.body;
    expect(after.daysUntilSurgery).toBe(15);
    expect(new Date(after.tasks.find((x) => x.id === jejum.id)!.dueAt!).getTime()).toBe(dayAt(14).getTime());
    expect(new Date(after.tasks.find((x) => x.id === sutia.id)!.dueAt!).getTime()).toBe(manualTaskDate.getTime());
    expect(after.tasks.find((x) => x.id === sutia.id)!.manualDate).toBe(true);
    expect(new Date(after.stages.find((s) => s.id === retorno.id)!.dueAt!).getTime()).toBe(manualStageDate.getTime());
    expect(new Date(after.stages.find((s) => s.title === 'Cirurgia')!.dueAt!).getTime()).toBe(dayAt(15).getTime());

    const notes = await t.db.select().from(notifications).where(eq(notifications.userId, w.patient.id));
    expect(notes.map((n) => n.type)).toContain('journey.case.surgery_date');
    expect(t.push.forUser(w.patient.id).length).toBeGreaterThan(0);

    const audit = await t.db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, w.tenant.id), eq(auditLogs.action, 'journey.case.update')));
    expect(audit[0]!.metadata).toMatchObject({ changed: ['surgeryAt'] });

    // Back to automatic: dueAt null.
    const auto = await call<JourneyCaseDetailDto>(w.staff, 'PATCH', `/cases/${c.id}/tasks/${sutia.id}`, { dueAt: null });
    const sutiaAuto = auto.body.tasks.find((x) => x.id === sutia.id)!;
    expect(sutiaAuto.manualDate).toBe(false);
    expect(new Date(sutiaAuto.dueAt!).getTime()).toBe(dayAt(12).getTime());

    // Clearing the date: "A definir".
    const cleared = await call<JourneyCaseDetailDto>(w.staff, 'PATCH', `/cases/${c.id}`, { surgeryAt: null });
    expect(cleared.body.surgeryAt).toBeNull();
    expect(cleared.body.tasks.find((x) => x.id === jejum.id)!.dueAt).toBeNull();
    expect(cleared.body.phase.key).toBe('pre_pending');
  });

  it('no-op PATCH changes nothing and is not audited; the surgeon must be a team member', async () => {
    const w = await journeyWorld(t);
    const c = await sampleCase(t, w);
    const same = await call<JourneyCaseDetailDto>(w.staff, 'PATCH', `/cases/${c.id}`, { location: 'Hospital Vila Serena' });
    expect(same.status).toBe(200);
    expect(await auditActions(w.tenant.id)).not.toContain('journey.case.update');
    const bad = await call<ErrorBody>(w.staff, 'PATCH', `/cases/${c.id}`, { surgeonId: w.patient.id });
    expect(bad.status).toBe(400);
    const moved = await call<JourneyCaseDetailDto>(w.staff, 'PATCH', `/cases/${c.id}`, { surgeonId: w.doctor2.id, nextStepNote: '  ' });
    expect(moved.body.surgeon?.id).toBe(w.doctor2.id);
    expect(moved.body.nextStepNote).toBeNull();
  });

  // ---------------------------------------------------------------------------------------------- content

  it('stages: add, update (lock status / back to auto), reorder, delete', async () => {
    const w = await journeyWorld(t);
    const c = await sampleCase(t, w, { surgeryDays: 8 });
    const added = await call<JourneyCaseDetailDto>(w.staff, 'POST', `/cases/${c.id}/stages`, {
      title: 'Drenagem linfática',
      kind: 'appointment',
      offsetDays: 10,
    });
    expect(added.status).toBe(201);
    const stage = added.body.stages.find((s) => s.title === 'Drenagem linfática')!;
    expect(stage.order).toBe(8);
    expect(new Date(stage.dueAt!).getTime()).toBe(dayAt(18).getTime());

    const locked = await call<JourneyCaseDetailDto>(w.staff, 'PATCH', `/cases/${c.id}/stages/${stage.id}`, { status: 'done' });
    expect(locked.body.stages.find((s) => s.id === stage.id)).toMatchObject({ status: 'done', statusLocked: true });
    const auto = await call<JourneyCaseDetailDto>(w.staff, 'PATCH', `/cases/${c.id}/stages/${stage.id}`, { status: 'auto' });
    expect(auto.body.stages.find((s) => s.id === stage.id)).toMatchObject({ status: 'upcoming', statusLocked: false });

    const ids = auto.body.stages.map((s) => s.id);
    const reversed = [...ids].reverse();
    const reordered = await call<JourneyCaseDetailDto>(w.staff, 'PUT', `/cases/${c.id}/stages/order`, { ids: reversed });
    expect(reordered.status).toBe(200);
    expect(reordered.body.stages.map((s) => s.id)).toEqual(reversed);
    const incomplete = await call<ErrorBody>(w.staff, 'PUT', `/cases/${c.id}/stages/order`, { ids: reversed.slice(1) });
    expect(incomplete.status).toBe(400);
    expect(incomplete.body.error.details![0]!.path).toBe('body.ids');

    const removed = await call<JourneyCaseDetailDto>(w.staff, 'DELETE', `/cases/${c.id}/stages/${stage.id}`);
    expect(removed.body.stages.some((s) => s.id === stage.id)).toBe(false);
    expect((await call(w.staff, 'DELETE', `/cases/${c.id}/stages/${stage.id}`)).status).toBe(404);
  });

  it('tasks: add, complete on behalf of the patient, change phase, reorder per phase, delete', async () => {
    const w = await journeyWorld(t);
    const c = await sampleCase(t, w, { surgeryDays: 8 });
    const added = await call<JourneyCaseDetailDto>(w.staff, 'POST', `/cases/${c.id}/tasks`, {
      phase: 'pre',
      kind: 'reading',
      title: 'Como chegar ao hospital',
      content: 'Entrada pela Rua A.',
      estimatedMinutes: 2,
      dueOffsetDays: -1,
    });
    expect(added.status).toBe(201);
    const task = added.body.tasks.find((x) => x.title === 'Como chegar ao hospital')!;
    expect(task).toMatchObject({ phase: 'pre', order: 6, kind: 'reading', required: false });

    const done = await call<JourneyCaseDetailDto>(w.staff, 'PATCH', `/cases/${c.id}/tasks/${task.id}`, { completed: true });
    expect(done.body.tasks.find((x) => x.id === task.id)!.completedBy?.id).toBe(w.staff.id);
    const undone = await call<JourneyCaseDetailDto>(w.staff, 'PATCH', `/cases/${c.id}/tasks/${task.id}`, { completed: false });
    expect(undone.body.tasks.find((x) => x.id === task.id)!.completedAt).toBeNull();

    const moved = await call<JourneyCaseDetailDto>(w.staff, 'PATCH', `/cases/${c.id}/tasks/${task.id}`, { phase: 'post', dueOffsetDays: 2 });
    const movedTask = moved.body.tasks.find((x) => x.id === task.id)!;
    expect(movedTask.phase).toBe('post');
    expect(new Date(movedTask.dueAt!).getTime()).toBe(dayAt(10).getTime());

    const pre = moved.body.tasks.filter((x) => x.phase === 'pre').map((x) => x.id);
    const order = await call<JourneyCaseDetailDto>(w.staff, 'PUT', `/cases/${c.id}/tasks/order`, { phase: 'pre', ids: [...pre].reverse() });
    expect(order.body.tasks.filter((x) => x.phase === 'pre').map((x) => x.id)).toEqual([...pre].reverse());
    const mixed = await call<ErrorBody>(w.staff, 'PUT', `/cases/${c.id}/tasks/order`, { phase: 'pre', ids: [...pre, task.id] });
    expect(mixed.status).toBe(400);

    const removed = await call<JourneyCaseDetailDto>(w.staff, 'DELETE', `/cases/${c.id}/tasks/${task.id}`);
    expect(removed.body.tasks.some((x) => x.id === task.id)).toBe(false);

    const invalid = await call<ErrorBody>(w.staff, 'POST', `/cases/${c.id}/tasks`, { phase: 'intra', kind: 'check', title: '' });
    expect(invalid.status).toBe(400);
    expect(invalid.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('exams: add, review (approve / reject with reason), ask to resend, attach on behalf, delete', async () => {
    const w = await journeyWorld(t);
    const c = await sampleCase(t, w, { surgeryDays: 8 });
    const hemo = c.exams.find((e) => e.name === 'Hemograma')!;

    const notSent = await call<ErrorBody>(w.doctor, 'POST', `/cases/${c.id}/exams/${hemo.id}/review`, { decision: 'reject', reason: 'Ilegível' });
    expect(notSent.status).toBe(409);
    expect(notSent.body.error.code).toBe('JOURNEY_EXAM_NOT_SUBMITTED');

    // Staff attaches a file on behalf of the patient (uploaded with patientId).
    const file = await uploadFile(t, w.staff, { patientId: w.patient.id });
    const attached = await call<JourneyCaseDetailDto>(w.staff, 'POST', `/cases/${c.id}/exams/${hemo.id}/files`, { fileIds: [file.id] });
    expect(attached.status).toBe(200);
    expect(attached.body.exams.find((e) => e.id === hemo.id)!.status).toBe('submitted');
    // No staff notification when the team attaches.
    const staffNotes = await t.db.select().from(notifications).where(eq(notifications.userId, w.staff.id));
    expect(staffNotes).toHaveLength(0);

    const noReason = await call<ErrorBody>(w.doctor, 'POST', `/cases/${c.id}/exams/${hemo.id}/review`, { decision: 'reject' });
    expect(noReason.status).toBe(400);
    expect(noReason.body.error.details!.some((d) => d.path === 'body.reason')).toBe(true);

    const rejected = await call<JourneyCaseDetailDto>(w.doctor, 'POST', `/cases/${c.id}/exams/${hemo.id}/review`, {
      decision: 'reject',
      reason: 'Foto cortada, envie o PDF completo',
    });
    expect(rejected.status).toBe(200);
    expect(rejected.body.exams.find((e) => e.id === hemo.id)).toMatchObject({
      status: 'rejected',
      rejectionReason: 'Foto cortada, envie o PDF completo',
      reviewedBy: { id: w.doctor.id, name: 'Dr. Samir Fádels' },
    });
    const patientNotes = await t.db.select().from(notifications).where(eq(notifications.userId, w.patient.id));
    expect(patientNotes.map((n) => n.type)).toContain('journey.exam.rejected');

    const approved = await call<JourneyCaseDetailDto>(w.doctor, 'POST', `/cases/${c.id}/exams/${hemo.id}/review`, { decision: 'approve' });
    expect(approved.body.exams.find((e) => e.id === hemo.id)).toMatchObject({ status: 'approved', rejectionReason: null });
    expect(approved.body.examsSummary.approved).toBe(1);

    const resend = await call<JourneyCaseDetailDto>(w.staff, 'PATCH', `/cases/${c.id}/exams/${hemo.id}`, { status: 'pending' });
    expect(resend.body.exams.find((e) => e.id === hemo.id)).toMatchObject({ status: 'pending', reviewedBy: null });
    const notes2 = await t.db.select().from(notifications).where(eq(notifications.userId, w.patient.id));
    expect(notes2.map((n) => n.type)).toContain('journey.exam.resend');

    const added = await call<JourneyCaseDetailDto>(w.staff, 'POST', `/cases/${c.id}/exams`, { name: 'Ultrassom de mamas', required: false });
    expect(added.status).toBe(201);
    const us = added.body.exams.find((e) => e.name === 'Ultrassom de mamas')!;
    expect(us.required).toBe(false);
    const order = await call<JourneyCaseDetailDto>(w.staff, 'PUT', `/cases/${c.id}/exams/order`, { ids: [...added.body.exams.map((e) => e.id)].reverse() });
    expect(order.body.exams[0]!.id).toBe(us.id);
    const removed = await call<JourneyCaseDetailDto>(w.staff, 'DELETE', `/cases/${c.id}/exams/${us.id}`);
    expect(removed.body.exams).toHaveLength(4);

    const actions = await auditActions(w.tenant.id);
    expect(actions).toEqual(expect.arrayContaining(['journey.exam.attach', 'journey.exam.reject', 'journey.exam.approve', 'journey.exam.request_resend', 'journey.exam.create', 'journey.exam.delete']));
  });

  it('closed cases refuse content edits (409)', async () => {
    const w = await journeyWorld(t);
    const c = await sampleCase(t, w);
    await call(w.staff, 'PATCH', `/cases/${c.id}`, { status: 'cancelled' });
    const res = await call<ErrorBody>(w.staff, 'POST', `/cases/${c.id}/tasks`, { phase: 'pre', kind: 'check', title: 'X' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('JOURNEY_CASE_CLOSED');
    // Reopening is allowed through PATCH status.
    const reopened = await call<JourneyCaseDetailDto>(w.staff, 'PATCH', `/cases/${c.id}`, { status: 'pre_op' });
    expect(reopened.body.active).toBe(true);
  });

  // ---------------------------------------------------------------------------------------------- stats

  it('GET /stats counts pending exams of patients with surgery within the window', async () => {
    const w = await journeyWorld(t);
    const templateId = await createTemplate(t, w.admin);
    const far = await t.factory.patient(w.tenant, { name: 'Longe Daqui' });
    const c = await sampleCase(t, w, { templateId, surgeryDays: 8 });
    await sampleCase(t, w, { templateId, surgeryDays: -6, patient: w.otherPatient });
    await sampleCase(t, w, { templateId, surgeryDays: 40, patient: far });
    // One exam approved, one awaiting review.
    const file = await uploadFile(t, w.patient);
    await t.app.inject({
      method: 'POST',
      url: `${BASE}/me/exams/${c.exams[3]!.id}/files`,
      headers: await t.login(w.patient),
      payload: { fileIds: [file.id] },
    });
    const file2 = await uploadFile(t, w.patient);
    await t.app.inject({
      method: 'POST',
      url: `${BASE}/me/exams/${c.exams[2]!.id}/files`,
      headers: await t.login(w.patient),
      payload: { fileIds: [file2.id] },
    });
    await call(w.doctor, 'POST', `/cases/${c.id}/exams/${c.exams[2]!.id}/review`, { decision: 'approve' });

    const res = await call<JourneyStatsDto>(w.staff, 'GET', '/stats');
    expect(res.status).toBe(200);
    expect(res.body.pendingExams).toEqual({ count: 3, patients: 1, toSend: 2, awaitingReview: 1, windowDays: 10 });
    expect(res.body.activeCases).toBe(3);
    expect(res.body.byStatus).toEqual({ evaluation: 0, preOp: 2, postOp: 1 });
    expect(res.body.awaitingReview).toBe(1);
    expect(res.body.surgeriesNext7Days).toBe(0);

    await t.db.update(journeyCases).set({ surgeryAt: dayAt(0, 23, 0) }).where(eq(journeyCases.patientId, far.id));
    const again = await call<JourneyStatsDto>(w.staff, 'GET', '/stats');
    expect(again.body.surgeriesToday).toBe(1);
  });

  // ---------------------------------------------------------------------------------------------- permissions & isolation

  it('permissions per role: read for the whole team, review for doctors/staff, patients never', async () => {
    const w: JourneyWorld = await journeyWorld(t);
    const c = await sampleCase(t, w);
    for (const user of [w.admin, w.staff, w.doctor]) {
      expect((await call(user, 'GET', '/cases')).status).toBe(200);
      expect((await call(user, 'GET', `/cases/${c.id}`)).status).toBe(200);
      expect((await call(user, 'GET', '/stats')).status).toBe(200);
      expect((await call(user, 'PATCH', `/cases/${c.id}`, { nextStepNote: `nota ${user.role}` })).status).toBe(200);
    }
    const exam = c.exams[0]!;
    expect((await call(w.patient, 'POST', `/cases/${c.id}/exams/${exam.id}/review`, { decision: 'approve' })).status).toBe(403);
    expect((await call(w.patient, 'PATCH', `/cases/${c.id}`, { nextStepNote: 'x' })).status).toBe(403);
    expect((await call(w.patient, 'DELETE', `/cases/${c.id}/tasks/${c.tasks[0]!.id}`)).status).toBe(403);
  });

  it('tenant isolation: another clinic cannot see or change the case (404)', async () => {
    const a = await journeyWorld(t);
    const b = await journeyWorld(t, { name: 'Clínica Aurora' });
    const c = await sampleCase(t, a);
    expect((await call(b.staff, 'GET', `/cases/${c.id}`)).status).toBe(404);
    expect((await call(b.staff, 'PATCH', `/cases/${c.id}`, { nextStepNote: 'invasão' })).status).toBe(404);
    expect((await call(b.doctor, 'POST', `/cases/${c.id}/exams/${c.exams[0]!.id}/review`, { decision: 'approve' })).status).toBe(404);
    expect((await call(b.staff, 'GET', `/patients/${a.patient.id}/cases`)).status).toBe(404);
    const list = await call<JourneyCaseListResponse>(b.staff, 'GET', '/cases');
    expect(list.body.total).toBe(0);
    // Creating a case for a patient of another clinic.
    expect((await call(b.staff, 'POST', '/cases', { patientId: a.patient.id, procedureName: 'X' })).status).toBe(404);
    // Template of another clinic.
    const foreignTemplate = await createTemplate(t, a.admin, { name: 'Outro', stages: [], tasks: [], exams: [] });
    expect((await call(b.staff, 'POST', '/cases', { patientId: b.patient.id, procedureName: 'X', templateId: foreignTemplate })).status).toBe(404);
  });

  it('module disabled → 403 MODULE_DISABLED for staff routes', async () => {
    const w = await journeyWorld(t);
    await t.factory.disableModule(w.tenant.id, 'journey');
    const res = await call<ErrorBody>(w.staff, 'GET', '/cases');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('MODULE_DISABLED');
    const anon = await t.app.inject({ method: 'GET', url: `${BASE}/cases`, headers: t.anon(w.tenant) });
    expect(anon.statusCode).toBe(401);
  });
});
