import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  JourneyCaseDetailDto,
  JourneyExamDto,
  JourneyMeCurrentResponse,
  JourneyMeExamsResponse,
  JourneyMeTasksResponse,
  JourneyTaskDto,
} from '@jornada/shared';
import { notifications } from '../../core/db/schema.js';
import { rooms } from '../../core/realtime/types.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { journeyModule } from './index.js';
import { journeyCaseTasks, journeyCases } from './schema.js';
import { BASE, type JourneyWorld, dayAt, journeyWorld, sampleCase, uploadFile } from './test-utils.js';

describe('journey — patient endpoints', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ modules: [journeyModule] });
  });
  afterAll(async () => {
    await t.close();
  });

  async function get<T>(user: JourneyWorld['patient'], url: string): Promise<{ status: number; body: T }> {
    const res = await t.app.inject({ method: 'GET', url: `${BASE}${url}`, headers: await t.login(user) });
    return { status: res.statusCode, body: res.json() as T };
  }

  async function post<T>(user: JourneyWorld['patient'], url: string, payload?: unknown): Promise<{ status: number; body: T }> {
    const res = await t.app.inject({
      method: 'POST',
      url: `${BASE}${url}`,
      headers: await t.login(user),
      ...(payload === undefined ? {} : { payload: payload as Record<string, unknown> }),
    });
    return { status: res.statusCode, body: res.json() as T };
  }

  /** Marks the first 3 pre tasks done (like the prototype's "Preparação 3 de 6"). */
  async function markFirstTasksDone(c: JourneyCaseDetailDto, w: JourneyWorld) {
    for (const title of ['Enviar todos os exames', 'Suspender anti-inflamatórios', 'Parar de fumar']) {
      const task = c.tasks.find((x) => x.title === title)!;
      const res = await post<JourneyTaskDto>(w.patient, `/me/tasks/${task.id}/complete`);
      expect(res.status).toBe(200);
    }
  }

  it('GET /me/current returns null without a case', async () => {
    const w = await journeyWorld(t);
    const res = await get<JourneyMeCurrentResponse>(w.patient, '/me/current');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ case: null });
  });

  it('GET /me/current reproduces the prototype home (pre · exams pending, 2 to-dos, timeline)', async () => {
    const w = await journeyWorld(t);
    const c = await sampleCase(t, w, { surgeryDays: 8 });
    await markFirstTasksDone(c, w);
    // Glicemia and ECG sent by the patient.
    for (const name of ['Glicemia', 'ECG']) {
      const exam = c.exams.find((e) => e.name === name)!;
      const file = await uploadFile(t, w.patient);
      const res = await post<JourneyExamDto>(w.patient, `/me/exams/${exam.id}/files`, { fileIds: [file.id] });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('submitted');
    }

    const res = await get<JourneyMeCurrentResponse>(w.patient, '/me/current');
    expect(res.status).toBe(200);
    const view = res.body.case!;
    expect(view.procedureName).toBe('Mastopexia com prótese');
    expect(view.surgeon?.name).toBe('Dr. Samir Fádels');
    expect(view.daysUntilSurgery).toBe(8);
    expect(view.admissionTime).toBe('06:00');
    expect(view.headline).toBe('pre');
    expect(view.phase).toMatchObject({ key: 'pre_pending', label: 'Pré · exames pendentes', tone: 'accent' });
    expect(view.tasks.pre).toEqual({ done: 3, total: 6 });
    expect(view.exams).toMatchObject({ total: 4, sent: 2, toSend: 2, awaitingReview: 2, missingRequired: ['Hemograma', 'Coagulograma'] });

    expect(view.todo).toHaveLength(2);
    expect(view.todo[0]).toMatchObject({
      type: 'exams',
      action: 'send_exams',
      title: 'Enviar 2 exames',
      description: 'Hemograma e coagulograma',
      examNames: ['Hemograma', 'Coagulograma'],
    });
    expect(view.todo[1]).toMatchObject({ type: 'task', action: 'read', title: 'Jejum de 8 horas', description: 'Leva 3 minutos', estimatedMinutes: 3 });

    expect(view.timeline.map((s) => s.title)).toEqual([
      'Consulta de avaliação',
      'Exames pré-operatórios',
      'Avaliação anestésica',
      'Cirurgia',
      'Recuperação inicial',
      'Retorno de 7 dias',
      'Retorno de 30 dias',
      'Alta',
    ]);
    const exams = view.timeline.find((s) => s.kind === 'exams')!;
    expect(exams.progress).toEqual({ done: 2, total: 4, label: '2 de 4 enviados' });
    expect(new Date(exams.dueAt!).getTime()).toBe(dayAt(2).getTime()); // surgery - 6 days, same wall clock
    expect(exams.status).toBe('current');
    expect(view.timeline.find((s) => s.kind === 'surgery')!.status).toBe('upcoming');
  });

  it('GET /me/tasks lists the current phase with progress; ?phase=post switches', async () => {
    const w = await journeyWorld(t);
    await sampleCase(t, w, { surgeryDays: 8 });
    const pre = await get<JourneyMeTasksResponse>(w.patient, '/me/tasks');
    expect(pre.status).toBe(200);
    expect(pre.body).toMatchObject({ phase: 'pre', currentPhase: 'pre', readOnly: false, progress: { done: 0, total: 6 } });
    expect(pre.body.items.map((i) => i.title)).toEqual([
      'Enviar todos os exames',
      'Suspender anti-inflamatórios',
      'Parar de fumar',
      'Comprar o sutiã cirúrgico',
      'Jejum de 8 horas',
      'Combinar um acompanhante',
    ]);
    const fumar = pre.body.items.find((i) => i.title === 'Parar de fumar')!;
    expect(fumar.overdue).toBe(true); // -30 days from a surgery in 8 days
    const post = await get<JourneyMeTasksResponse>(w.patient, '/me/tasks?phase=post');
    expect(post.body.phase).toBe('post');
    expect(post.body.items.map((i) => i.kind)).toEqual(['check', 'upload']);

    const bad = await get<{ error: { code: string } }>(w.patient, '/me/tasks?phase=intra');
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('completes and undoes a check task; realtime reaches patient and staff', async () => {
    const w = await journeyWorld(t);
    const c = await sampleCase(t, w);
    const task = c.tasks.find((x) => x.title === 'Comprar o sutiã cirúrgico')!;
    const done = await post<JourneyTaskDto>(w.patient, `/me/tasks/${task.id}/complete`);
    expect(done.status).toBe(200);
    expect(done.body.completedAt).not.toBeNull();
    expect(done.body.completedBy?.id).toBe(w.patient.id);
    // Idempotent.
    const again = await post<JourneyTaskDto>(w.patient, `/me/tasks/${task.id}/complete`);
    expect(again.body.completedAt).toBe(done.body.completedAt);

    expect(t.realtime.to(rooms.user(w.tenant.id, w.patient.id), 'journey:case.updated').length).toBeGreaterThan(0);
    expect(t.realtime.to(rooms.staff(w.tenant.id), 'journey:case.updated').some((e) => (e.payload as { reason: string }).reason === 'task.completed')).toBe(true);

    const undo = await post<JourneyTaskDto>(w.patient, `/me/tasks/${task.id}/uncomplete`);
    expect(undo.status).toBe(200);
    expect(undo.body.completedAt).toBeNull();
  });

  it('upload tasks require files of the patient with a journey purpose and cannot be undone', async () => {
    const w = await journeyWorld(t);
    const c = await sampleCase(t, w, { surgeryDays: -4 });
    const upload = c.tasks.find((x) => x.kind === 'upload')!;
    const check = c.tasks.find((x) => x.kind === 'check')!;

    const missing = await post<{ error: { code: string; details: { path: string }[] } }>(w.patient, `/me/tasks/${upload.id}/complete`, {});
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('VALIDATION_ERROR');
    expect(missing.body.error.details[0]!.path).toBe('body.fileIds');

    const avatar = await uploadFile(t, w.patient, { purpose: 'core.avatar' }).catch(() => null);
    if (avatar) {
      const wrongPurpose = await post<{ error: { code: string } }>(w.patient, `/me/tasks/${upload.id}/complete`, { fileIds: [avatar.id] });
      expect(wrongPurpose.status).toBe(400);
      expect(wrongPurpose.body.error.code).toBe('JOURNEY_INVALID_FILE');
    }

    const foreign = await uploadFile(t, w.otherPatient, { purpose: 'journey.task_upload' });
    const notMine = await post<{ error: { code: string } }>(w.patient, `/me/tasks/${upload.id}/complete`, { fileIds: [foreign.id] });
    expect(notMine.status).toBe(400);
    expect(notMine.body.error.code).toBe('JOURNEY_INVALID_FILE');

    const photo = await uploadFile(t, w.patient, { purpose: 'journey.task_upload', name: 'curativo.pdf' });
    const ok = await post<JourneyTaskDto>(w.patient, `/me/tasks/${upload.id}/complete`, { fileIds: [photo.id] });
    expect(ok.status).toBe(200);
    expect(ok.body.files.map((f) => f.id)).toEqual([photo.id]);
    expect(ok.body.files[0]!.url).toBe(`/api/files/${photo.id}`);

    const undo = await post<{ error: { code: string } }>(w.patient, `/me/tasks/${upload.id}/uncomplete`);
    expect(undo.status).toBe(409);
    expect(undo.body.error.code).toBe('JOURNEY_TASK_NOT_UNDOABLE');

    const filesOnCheck = await post<{ error: { code: string } }>(w.patient, `/me/tasks/${check.id}/complete`, { fileIds: [photo.id] });
    expect(filesOnCheck.status).toBe(400);

    const badBody = await post<{ error: { code: string } }>(w.patient, `/me/tasks/${upload.id}/complete`, { fileIds: ['nope'] });
    expect(badBody.status).toBe(400);
    expect(badBody.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('exam upload → submitted, event + staff notification (admin/staff + surgeon), audit', async () => {
    const w = await journeyWorld(t);
    const c = await sampleCase(t, w);
    const events: unknown[] = [];
    const off = t.core.events.on('journey.exam.submitted', (e) => {
      events.push(e);
    });
    try {
      const exam = c.exams.find((e) => e.name === 'Hemograma')!;
      const f1 = await uploadFile(t, w.patient, { name: 'hemo-1.pdf' });
      const f2 = await uploadFile(t, w.patient, { name: 'hemo-2.pdf' });
      const res = await post<JourneyExamDto>(w.patient, `/me/exams/${exam.id}/files`, { fileIds: [f1.id, f2.id] });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('submitted');
      expect(res.body.files).toHaveLength(2);
      expect(events).toEqual([{ tenantId: w.tenant.id, caseId: c.id, patientId: w.patient.id, examId: exam.id, examName: 'Hemograma' }]);

      const rows = await t.db.select().from(notifications).where(eq(notifications.tenantId, w.tenant.id));
      const recipients = rows.filter((n) => n.type === 'journey.exam.submitted').map((n) => n.userId).sort();
      expect(recipients).toEqual([w.admin.id, w.staff.id, w.doctor.id].sort());
      expect(rows.find((n) => n.userId === w.staff.id)!.body).toBe('Mariana Costa enviou Hemograma para revisão.');
      expect(rows.find((n) => n.userId === w.staff.id)!.url).toBe(`/painel/pacientes/${w.patient.id}?aba=journey.case`);
      expect(recipients).not.toContain(w.doctor2.id);

      const list = await get<JourneyMeExamsResponse>(w.patient, '/me/exams');
      expect(list.body).toMatchObject({ uploadEnabled: true, maxFilesPerExam: 10, summary: { total: 4, sent: 1, toSend: 3 } });
    } finally {
      off();
    }
  });

  it('respects patientExamUpload=false and maxFilesPerExam', async () => {
    const w = await journeyWorld(t, { settings: { patientExamUpload: false } });
    const c = await sampleCase(t, w);
    const exam = c.exams[0]!;
    const file = await uploadFile(t, w.patient);
    const res = await post<{ error: { code: string } }>(w.patient, `/me/exams/${exam.id}/files`, { fileIds: [file.id] });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('JOURNEY_UPLOAD_DISABLED');
    const list = await get<JourneyMeExamsResponse>(w.patient, '/me/exams');
    expect(list.body.uploadEnabled).toBe(false);

    const w2 = await journeyWorld(t, { settings: { maxFilesPerExam: 1 } });
    const c2 = await sampleCase(t, w2);
    const a = await uploadFile(t, w2.patient);
    const b = await uploadFile(t, w2.patient);
    const first = await post<JourneyExamDto>(w2.patient, `/me/exams/${c2.exams[0]!.id}/files`, { fileIds: [a.id] });
    expect(first.status).toBe(200);
    const second = await post<{ error: { code: string } }>(w2.patient, `/me/exams/${c2.exams[0]!.id}/files`, { fileIds: [b.id] });
    expect(second.status).toBe(400);
    expect(second.body.error.code).toBe('VALIDATION_ERROR');
  });

  it('a patient only sees and changes their own case', async () => {
    const w = await journeyWorld(t);
    const mine = await sampleCase(t, w);
    const theirs = await sampleCase(t, w, { patient: w.otherPatient });
    const current = await get<JourneyMeCurrentResponse>(w.patient, '/me/current');
    expect(current.body.case!.id).toBe(mine.id);

    const otherTask = theirs.tasks[0]!;
    expect((await post(w.patient, `/me/tasks/${otherTask.id}/complete`)).status).toBe(404);
    expect((await get(w.patient, `/me/tasks/${otherTask.id}`)).status).toBe(404);
    const otherExam = theirs.exams[0]!;
    const file = await uploadFile(t, w.patient);
    expect((await post(w.patient, `/me/exams/${otherExam.id}/files`, { fileIds: [file.id] })).status).toBe(404);

    const [stillOpen] = await t.db
      .select()
      .from(journeyCaseTasks)
      .where(and(eq(journeyCaseTasks.tenantId, w.tenant.id), eq(journeyCaseTasks.id, otherTask.id)));
    expect(stillOpen!.completedAt).toBeNull();
  });

  it('patients cannot call staff or admin endpoints; staff cannot call patient endpoints', async () => {
    const w = await journeyWorld(t);
    const c = await sampleCase(t, w);
    for (const url of ['/cases', `/cases/${c.id}`, '/stats', '/templates', '/procedures', `/patients/${w.patient.id}/cases`]) {
      const res = await get<{ error: { code: string } }>(w.patient, url);
      expect(res.status, url).toBe(403);
    }
    const createAsPatient = await post<{ error: { code: string } }>(w.patient, '/cases', { patientId: w.patient.id, procedureName: 'X' });
    expect(createAsPatient.status).toBe(403);
    const asStaff = await get<{ error: { code: string } }>(w.staff, '/me/current');
    expect(asStaff.status).toBe(403);
  });

  it('closed cases are read-only for the patient; the latest completed case is still shown', async () => {
    const w = await journeyWorld(t);
    const c = await sampleCase(t, w, { surgeryDays: -100 });
    await t.db.update(journeyCases).set({ status: 'completed', completedAt: new Date() }).where(eq(journeyCases.id, c.id));
    const current = await get<JourneyMeCurrentResponse>(w.patient, '/me/current');
    expect(current.body.case).toMatchObject({ id: c.id, status: 'completed', headline: 'completed', todo: [] });
    expect(current.body.case!.phase).toMatchObject({ key: 'completed', label: 'Alta', tone: 'success' });
    const tasks = await get<JourneyMeTasksResponse>(w.patient, '/me/tasks');
    expect(tasks.body.readOnly).toBe(true);
    const res = await post<{ error: { code: string } }>(w.patient, `/me/tasks/${c.tasks[0]!.id}/complete`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('JOURNEY_CASE_CLOSED');
  });

  it('module disabled → 403 MODULE_DISABLED; tenant isolation by host', async () => {
    const w = await journeyWorld(t);
    await sampleCase(t, w);
    await t.factory.disableModule(w.tenant.id, 'journey');
    const res = await get<{ error: { code: string } }>(w.patient, '/me/current');
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('MODULE_DISABLED');

    const other = await journeyWorld(t);
    const theirs = await sampleCase(t, other);
    const otherTask = theirs.tasks[0]!;
    // Logged into tenant A, aiming at an id of tenant B.
    await t.factory.enableModule(w.tenant.id, 'journey');
    expect((await post(w.patient, `/me/tasks/${otherTask.id}/complete`)).status).toBe(404);
  });
});
