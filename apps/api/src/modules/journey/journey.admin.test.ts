import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type {
  JourneyCaseDetailDto,
  JourneyProcedureDto,
  JourneyProcedureListResponse,
  JourneyTemplateDetailDto,
  JourneyTemplateListResponse,
} from '@jornada/shared';
import { auditLogs } from '../../core/db/schema.js';
import { type TestApp, type TestUser, buildTestApp } from '../../test/helpers.js';
import { journeyModule } from './index.js';
import { BASE, createTemplate, journeyWorld, sampleCase, sampleTemplate } from './test-utils.js';

type ErrorBody = { error: { code: string; details?: { path: string; message: string }[] } };

describe('journey — templates and procedures', () => {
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

  it('creates, reads, replaces, patches, duplicates and deletes templates', async () => {
    const w = await journeyWorld(t);
    const created = await call<JourneyTemplateDetailDto>(w.admin, 'POST', '/templates', sampleTemplate());
    expect(created.status).toBe(201);
    const tpl = created.body;
    expect(tpl).toMatchObject({ name: 'Cirurgia de mama', active: true, counts: { stages: 8, preTasks: 6, postTasks: 2, exams: 4 } });
    expect(tpl.stages.map((s) => s.order)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(tpl.tasks.filter((x) => x.phase === 'post').map((x) => x.order)).toEqual([0, 1]);
    expect(tpl.tasks.find((x) => x.kind === 'upload')!.uploadCategory).toBe('curativo');

    const list = await call<JourneyTemplateListResponse>(w.staff, 'GET', '/templates');
    expect(list.status).toBe(200);
    expect(list.body.items.map((i) => i.name)).toEqual(['Cirurgia de mama']);
    const detail = await call<JourneyTemplateDetailDto>(w.doctor, 'GET', `/templates/${tpl.id}`);
    expect(detail.body.exams).toHaveLength(4);

    const replaced = await call<JourneyTemplateDetailDto>(w.admin, 'PUT', `/templates/${tpl.id}`, {
      name: 'Mama (v2)',
      stages: [{ title: 'Cirurgia', kind: 'surgery', offsetDays: 0 }],
      tasks: [],
      exams: [{ name: 'Hemograma' }],
    });
    expect(replaced.body).toMatchObject({ name: 'Mama (v2)', counts: { stages: 1, preTasks: 0, postTasks: 0, exams: 1 } });
    expect(replaced.body.exams[0]!.required).toBe(true);

    const patched = await call<JourneyTemplateDetailDto>(w.admin, 'PATCH', `/templates/${tpl.id}`, { active: false, description: 'Antigo' });
    expect(patched.body).toMatchObject({ active: false, description: 'Antigo', name: 'Mama (v2)' });
    const activeOnly = await call<JourneyTemplateListResponse>(w.staff, 'GET', '/templates?includeInactive=false');
    expect(activeOnly.body.items).toHaveLength(0);

    const dup = await call<JourneyTemplateDetailDto>(w.admin, 'POST', `/templates/${tpl.id}/duplicate`);
    expect(dup.status).toBe(201);
    expect(dup.body).toMatchObject({ name: 'Mama (v2) (cópia)', counts: { stages: 1, exams: 1 } });
    const named = await call<JourneyTemplateDetailDto>(w.admin, 'POST', `/templates/${tpl.id}/duplicate`, { name: 'Mama (v3)' });
    expect(named.body.name).toBe('Mama (v3)');

    const del = await call<{ ok: true }>(w.admin, 'DELETE', `/templates/${tpl.id}`);
    expect(del.body).toEqual({ ok: true });
    expect((await call(w.admin, 'GET', `/templates/${tpl.id}`)).status).toBe(404);

    const rows = await t.db.select().from(auditLogs).where(eq(auditLogs.tenantId, w.tenant.id));
    expect(rows.map((r) => r.action)).toEqual(
      expect.arrayContaining(['journey.template.create', 'journey.template.replace', 'journey.template.update', 'journey.template.duplicate', 'journey.template.delete']),
    );
  });

  it('edits template items one by one (stages, tasks per phase, exams) and reorders them', async () => {
    const w = await journeyWorld(t);
    const id = await createTemplate(t, w.admin);
    const stage = await call<JourneyTemplateDetailDto>(w.admin, 'POST', `/templates/${id}/stages`, { title: 'Drenagem', kind: 'appointment', offsetDays: 10 });
    expect(stage.status).toBe(201);
    const drenagem = stage.body.stages.find((s) => s.title === 'Drenagem')!;
    expect(drenagem.order).toBe(8);
    const upd = await call<JourneyTemplateDetailDto>(w.admin, 'PATCH', `/templates/${id}/stages/${drenagem.id}`, { offsetDays: 12, description: 'Sessões' });
    expect(upd.body.stages.find((s) => s.id === drenagem.id)).toMatchObject({ offsetDays: 12, description: 'Sessões' });
    const noop = await call<JourneyTemplateDetailDto>(w.admin, 'PATCH', `/templates/${id}/stages/${drenagem.id}`, {});
    expect(noop.status).toBe(200);
    const reversed = [...upd.body.stages.map((s) => s.id)].reverse();
    const reordered = await call<JourneyTemplateDetailDto>(w.admin, 'PUT', `/templates/${id}/stages/order`, { ids: reversed });
    expect(reordered.body.stages.map((s) => s.id)).toEqual(reversed);
    const del = await call<JourneyTemplateDetailDto>(w.admin, 'DELETE', `/templates/${id}/stages/${drenagem.id}`);
    expect(del.body.counts.stages).toBe(8);

    const task = await call<JourneyTemplateDetailDto>(w.admin, 'POST', `/templates/${id}/tasks`, {
      phase: 'post',
      kind: 'upload',
      title: 'Foto do 2º curativo',
      dueOffsetDays: 10,
      required: true,
    });
    const foto = task.body.tasks.find((x) => x.title === 'Foto do 2º curativo')!;
    expect(foto).toMatchObject({ phase: 'post', order: 2 });
    const moved = await call<JourneyTemplateDetailDto>(w.admin, 'PATCH', `/templates/${id}/tasks/${foto.id}`, { phase: 'pre' });
    expect(moved.body.tasks.find((x) => x.id === foto.id)!.phase).toBe('pre');
    const post = moved.body.tasks.filter((x) => x.phase === 'post').map((x) => x.id);
    const order = await call<JourneyTemplateDetailDto>(w.admin, 'PUT', `/templates/${id}/tasks/order`, { phase: 'post', ids: [...post].reverse() });
    expect(order.body.tasks.filter((x) => x.phase === 'post').map((x) => x.id)).toEqual([...post].reverse());
    const wrongPhase = await call<ErrorBody>(w.admin, 'PUT', `/templates/${id}/tasks/order`, { phase: 'pre', ids: post });
    expect(wrongPhase.status).toBe(400);
    await call(w.admin, 'DELETE', `/templates/${id}/tasks/${foto.id}`);

    const exam = await call<JourneyTemplateDetailDto>(w.admin, 'POST', `/templates/${id}/exams`, { name: 'Ultrassom', required: false });
    const us = exam.body.exams.find((e) => e.name === 'Ultrassom')!;
    const renamed = await call<JourneyTemplateDetailDto>(w.admin, 'PATCH', `/templates/${id}/exams/${us.id}`, { name: 'Ultrassom de mamas' });
    expect(renamed.body.exams.find((e) => e.id === us.id)!.name).toBe('Ultrassom de mamas');
    const examOrder = await call<JourneyTemplateDetailDto>(w.admin, 'PUT', `/templates/${id}/exams/order`, {
      ids: [...renamed.body.exams.map((e) => e.id)].reverse(),
    });
    expect(examOrder.body.exams[0]!.id).toBe(us.id);
    expect((await call(w.admin, 'DELETE', `/templates/${id}/exams/${us.id}`)).status).toBe(200);
    expect((await call(w.admin, 'PATCH', `/templates/${id}/exams/${us.id}`, { name: 'x' })).status).toBe(404);
  });

  it('editing a template never changes existing cases', async () => {
    const w = await journeyWorld(t);
    const id = await createTemplate(t, w.admin);
    const c = await sampleCase(t, w, { templateId: id });
    await call(w.admin, 'PUT', `/templates/${id}`, { name: 'Vazio', stages: [], tasks: [], exams: [] });
    const detail = await call<JourneyCaseDetailDto>(w.staff, 'GET', `/cases/${c.id}`);
    expect(detail.body.stages).toHaveLength(8);
    expect(detail.body.exams).toHaveLength(4);
    // Deleting the template keeps the case (template_id set null).
    await call(w.admin, 'DELETE', `/templates/${id}`);
    const after = await call<JourneyCaseDetailDto>(w.staff, 'GET', `/cases/${c.id}`);
    expect(after.body.templateId).toBeNull();
    expect(after.body.tasks).toHaveLength(8);
  });

  it('procedures CRUD with default template, case count and validation', async () => {
    const w = await journeyWorld(t);
    const id = await createTemplate(t, w.admin);
    const created = await call<JourneyProcedureDto>(w.admin, 'POST', '/procedures', { name: 'Lipo tecnológica', defaultTemplateId: id });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: 'Lipo tecnológica', defaultTemplateId: id, active: true, casesCount: 0 });

    await sampleCase(t, w, { extra: { procedureId: created.body.id, templateId: undefined } });
    const list = await call<JourneyProcedureListResponse>(w.doctor, 'GET', '/procedures');
    expect(list.body.items[0]!.casesCount).toBe(1);

    const patched = await call<JourneyProcedureDto>(w.admin, 'PATCH', `/procedures/${created.body.id}`, { active: false, defaultTemplateId: null });
    expect(patched.body).toMatchObject({ active: false, defaultTemplateId: null, defaultTemplateName: null });
    const activeOnly = await call<JourneyProcedureListResponse>(w.staff, 'GET', '/procedures?includeInactive=false');
    expect(activeOnly.body.items).toHaveLength(0);

    const empty = await call<ErrorBody>(w.admin, 'POST', '/procedures', { name: '  ' });
    expect(empty.status).toBe(400);
    expect(empty.body.error.code).toBe('VALIDATION_ERROR');
    const badTemplate = await call<ErrorBody>(w.admin, 'POST', '/procedures', { name: 'X', defaultTemplateId: w.admin.id });
    expect(badTemplate.status).toBe(404);

    expect((await call(w.admin, 'DELETE', `/procedures/${created.body.id}`)).status).toBe(200);
    expect((await call(w.admin, 'DELETE', `/procedures/${created.body.id}`)).status).toBe(404);
  });

  it('only admins (journey.templates.manage) change the catalog; the team can read it', async () => {
    const w = await journeyWorld(t);
    const id = await createTemplate(t, w.admin);
    for (const user of [w.staff, w.doctor]) {
      expect((await call(user, 'GET', '/templates')).status).toBe(200);
      expect((await call(user, 'GET', '/procedures')).status).toBe(200);
      const res = await call<ErrorBody>(user, 'POST', '/templates', sampleTemplate('Meu modelo'));
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
      expect((await call(user, 'PATCH', `/templates/${id}`, { name: 'x' })).status).toBe(403);
      expect((await call(user, 'DELETE', `/templates/${id}`)).status).toBe(403);
      expect((await call(user, 'POST', '/procedures', { name: 'x' })).status).toBe(403);
      expect((await call(user, 'POST', `/templates/${id}/stages`, { title: 'x', kind: 'milestone' })).status).toBe(403);
    }
    expect((await call(w.patient, 'GET', '/templates')).status).toBe(403);
  });

  it('isolates templates and procedures per tenant', async () => {
    const a = await journeyWorld(t);
    const b = await journeyWorld(t, { name: 'Clínica Aurora' });
    const id = await createTemplate(t, a.admin);
    expect((await call(b.admin, 'GET', `/templates/${id}`)).status).toBe(404);
    expect((await call(b.admin, 'PATCH', `/templates/${id}`, { name: 'x' })).status).toBe(404);
    expect((await call(b.admin, 'POST', `/templates/${id}/stages`, { title: 'x', kind: 'milestone' })).status).toBe(404);
    expect((await call(b.admin, 'POST', `/templates/${id}/duplicate`)).status).toBe(404);
    const list = await call<JourneyTemplateListResponse>(b.admin, 'GET', '/templates');
    expect(list.body.items).toHaveLength(0);
    const proc = await call<JourneyProcedureDto>(a.admin, 'POST', '/procedures', { name: 'Rinoplastia' });
    expect((await call(b.admin, 'PATCH', `/procedures/${proc.body.id}`, { name: 'x' })).status).toBe(404);
  });
});
