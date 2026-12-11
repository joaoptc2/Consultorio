import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { JourneyCaseListResponse, JourneyMeCurrentResponse, JourneyStatsDto } from '@jornada/shared';
import { createModuleContext } from '../../core/context.js';
import { notifications } from '../../core/db/schema.js';
import { type TestApp, type TestTenant, type TestUser, buildTestApp } from '../../test/helpers.js';
import { journeyModule } from './index.js';
import { journeyCases, journeyProcedures, journeyTemplates } from './schema.js';
import { seedJourneyDemo } from './seed.js';
import { BASE, TZ } from './test-utils.js';
import { formatDayMonth, localDateAt } from './time.js';

describe('journey — demo seed', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ modules: [journeyModule] });
  });
  afterAll(async () => {
    await t.close();
  });

  type Key = 'admin' | 'ana' | 'samir' | 'samuel' | 'mariana' | 'juliana' | 'carla' | 'beatriz' | 'fernanda' | 'paula' | 'livia' | 'sofia';

  async function demoTenant(slug: 'fadel' | 'aurora' = 'fadel'): Promise<{ tenant: TestTenant; u: Record<Key, TestUser> }> {
    const tenant = await t.factory.tenant({ slug, name: 'Fadel Clinic', timezone: TZ, modules: ['journey'] });
    const d = `${slug}.demo`;
    const u = {
      admin: await t.factory.admin(tenant, { name: 'Marta Siqueira', email: `admin@${d}` }),
      ana: await t.factory.staff(tenant, { name: 'Ana Ribeiro', email: `ana@${d}` }),
      samir: await t.factory.doctor(tenant, { name: 'Dr. Samir Fádels', email: `samir@${d}` }),
      samuel: await t.factory.doctor(tenant, { name: 'Dr. Samuel Fadel', email: `samuel@${d}` }),
    } as Record<Key, TestUser>;
    for (const [key, name] of [
      ['mariana', 'Mariana Costa'],
      ['juliana', 'Juliana Prado'],
      ['carla', 'Carla Mendes'],
      ['beatriz', 'Beatriz Lima'],
      ['fernanda', 'Fernanda Rocha'],
      ['paula', 'Paula Antunes'],
      ['livia', 'Lívia Santos'],
      ['sofia', 'Sofia Nunes'],
    ] as const) {
      u[key] = await t.factory.patient(tenant, { name, email: `${key}@${d}` });
    }
    return { tenant, u };
  }

  it('reproduces the prototype data with dates relative to today', async () => {
    const { tenant, u } = await demoTenant();
    await seedJourneyDemo(createModuleContext(t.core, 'journey'), { id: tenant.id, slug: tenant.slug });
    // E2E-7: MODULES.md names the seeded template “Mastopexia com prótese”.
    const templates = await t.db.select({ name: journeyTemplates.name }).from(journeyTemplates).where(eq(journeyTemplates.tenantId, tenant.id));
    expect(templates.map((r) => r.name).sort()).toEqual(['Lipoaspiração', 'Mastopexia com prótese']);

    const svc = t.core.services.require('journey');
    const summaries = await svc.getPatientSummaries(tenant.id, Object.values(u).map((x) => x.id));
    const by = (k: Key) => summaries.get(u[k].id);

    expect(by('mariana')).toMatchObject({
      procedureName: 'Mastopexia com prótese',
      surgeonName: 'Dr. Samir Fádels',
      admissionTime: '06:00',
      phaseLabel: 'Pré · exames pendentes',
      phaseTone: 'accent',
      pendingLabel: 'Hemograma e coagulograma',
      nextStep: 'Cobrar hemograma e coagulograma',
    });
    expect(new Date(by('mariana')!.surgeryAt!).getTime()).toBe(localDateAt(new Date(), 8, 7, 0, TZ).getTime());
    const fasting = formatDayMonth(localDateAt(new Date(), 5, 7, 0, TZ), TZ);
    expect(by('juliana')).toMatchObject({
      surgeonName: 'Dr. Samuel Fadel',
      phaseLabel: 'Pré · tudo pronto',
      phaseTone: 'success',
      nextStep: `Enviar lembrete de jejum (${fasting})`,
    });
    expect(by('carla')).toMatchObject({ status: 'post_op', phaseLabel: 'Pós · 6º dia', nextStep: 'Retorno de 7 dias amanhã, 14:00' });
    expect(by('beatriz')).toMatchObject({ phaseLabel: 'Pós · 19º dia', nextStep: 'Aguardando foto do 3º curativo' });
    expect(by('fernanda')).toMatchObject({ status: 'evaluation', surgeryAt: null, phaseLabel: 'Avaliação feita', nextStep: 'Enviar orçamento e datas livres' });
    expect(by('paula')).toMatchObject({ phaseLabel: 'Cirurgia hoje', phaseTone: 'warning' });
    expect(by('livia')).toBeUndefined(); // completed case: not "current" for the contract
    expect(by('sofia')).toBeUndefined();

    // Patient home of Mariana ("Para fazer agora": 2, "Preparação 3 de 6").
    const home = await t.app.inject({ method: 'GET', url: `${BASE}/me/current`, headers: await t.login(u.mariana) });
    const view = (home.json() as JourneyMeCurrentResponse).case!;
    expect(view.tasks.pre).toEqual({ done: 3, total: 6 });
    expect(view.todo.map((x) => x.title)).toEqual(['Enviar 2 exames', 'Jejum de 8 horas']);
    expect(view.timeline[0]).toMatchObject({ title: 'Consulta de avaliação', status: 'done', description: 'Planejamento com Dr. Samir Fádels' });
    expect(view.timeline[1]).toMatchObject({ title: 'Exames pré-operatórios', status: 'current', progress: { label: '2 de 4 enviados' } });

    // Lívia sees her completed journey.
    const livia = await t.app.inject({ method: 'GET', url: `${BASE}/me/current`, headers: await t.login(u.livia) });
    expect((livia.json() as JourneyMeCurrentResponse).case).toMatchObject({ status: 'completed', headline: 'completed' });

    // Staff dashboard: "Exames pendentes 4".
    const stats = await t.app.inject({ method: 'GET', url: `${BASE}/stats`, headers: await t.login(u.ana) });
    const s = stats.json() as JourneyStatsDto;
    expect(s.pendingExams).toMatchObject({ count: 4, patients: 1, toSend: 2, awaitingReview: 2 });
    expect(s.activeCases).toBe(6);
    expect(s.surgeriesToday).toBe(1);

    const list = await t.app.inject({ method: 'GET', url: `${BASE}/cases`, headers: await t.login(u.ana) });
    const names = (list.json() as JourneyCaseListResponse).items.map((i) => i.patient.name);
    expect(names).toEqual(['Mariana Costa', 'Juliana Prado', 'Paula Antunes', 'Carla Mendes', 'Beatriz Lima', 'Fernanda Rocha']);

    // Bell: the team was notified about Mariana's two exams (no push).
    const notes = await t.db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, u.ana.id), eq(notifications.type, 'journey.exam.submitted')));
    expect(notes.map((n) => n.body).sort()).toEqual(['Mariana Costa enviou ECG para revisão.', 'Mariana Costa enviou Glicemia para revisão.']);
    expect(t.push.sent).toHaveLength(0);

    // Files are stored and readable by the patient.
    expect(t.storage.objects.size).toBeGreaterThan(10);

    // Idempotent.
    await seedJourneyDemo(createModuleContext(t.core, 'journey'), { id: tenant.id, slug: tenant.slug });
    expect(await t.db.select().from(journeyTemplates).where(eq(journeyTemplates.tenantId, tenant.id))).toHaveLength(2);
    expect(await t.db.select().from(journeyProcedures).where(eq(journeyProcedures.tenantId, tenant.id))).toHaveLength(5);
    expect(await t.db.select().from(journeyCases).where(eq(journeyCases.tenantId, tenant.id))).toHaveLength(7);
  });

  it('seeds a smaller catalog and cases for Aurora; unknown tenants only get the catalog', async () => {
    const tenant = await t.factory.tenant({ slug: 'aurora', timezone: TZ, modules: ['journey'] });
    await t.factory.admin(tenant, { email: 'admin@aurora.demo' });
    await t.factory.doctor(tenant, { name: 'Dr. Rafael Moura', email: 'rafael@aurora.demo' });
    const luisa = await t.factory.patient(tenant, { name: 'Luísa Martins', email: 'luisa@aurora.demo' });
    await t.factory.patient(tenant, { name: 'Camila Duarte', email: 'camila@aurora.demo' });
    await t.factory.patient(tenant, { name: 'Isabela Gomes', email: 'isabela@aurora.demo' });
    await seedJourneyDemo(createModuleContext(t.core, 'journey'), { id: tenant.id, slug: 'aurora' });
    const cases = await t.db.select().from(journeyCases).where(eq(journeyCases.tenantId, tenant.id));
    expect(cases).toHaveLength(3);
    const summary = await t.core.services.require('journey').getPatientSummary(tenant.id, luisa.id);
    expect(summary).toMatchObject({ procedureName: 'Rinoplastia', surgeonName: 'Dr. Rafael Moura', phaseLabel: 'Pré · exames pendentes' });

    const other = await t.factory.tenant({ slug: 'nova', modules: ['journey'] });
    await seedJourneyDemo(createModuleContext(t.core, 'journey'), { id: other.id, slug: 'nova' });
    expect(await t.db.select().from(journeyTemplates).where(eq(journeyTemplates.tenantId, other.id))).toHaveLength(2);
    expect(await t.db.select().from(journeyCases).where(eq(journeyCases.tenantId, other.id))).toHaveLength(0);
  });
});
