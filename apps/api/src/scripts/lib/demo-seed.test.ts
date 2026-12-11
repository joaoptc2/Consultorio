/**
 * The full demo seed across modules (MV-5, E2E-7, E2E-11): demo events shown by more than one module
 * agree, whatever weekday the seed runs on.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { notifications, users } from '../../core/db/schema.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { agendaAppointments } from '../../modules/agenda/schema.js';
import { chatMessages } from '../../modules/chat/schema.js';
import { journeyCaseStages, journeyCases, journeyTemplates } from '../../modules/journey/schema.js';
import { createCoreContext } from '../../core/context.js';
import { MemoryJobs } from '../../core/jobs/memory.js';
import { LogMailer } from '../../core/mail/index.js';
import { apiModules } from '../../modules/index.js';
import { seedDemoData } from './demo-seed.js';

let t: TestApp;
beforeAll(async () => {
  t = await buildTestApp();
});
afterAll(async () => {
  await t.close();
});
afterEach(() => {
  vi.useRealTimers();
});

const TZ = 'America/Sao_Paulo';
const dayMonth = (d: Date) => new Intl.DateTimeFormat('pt-BR', { timeZone: TZ, day: '2-digit', month: '2-digit' }).format(d);

describe('demo seed (all modules)', () => {
  it('Mariana’s anesthetic evaluation has the same date in journey, agenda and chat (seed on a Thursday: +3 is a Sunday)', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-10T15:00:00.000Z') }); // Thu 12:00 in São Paulo
    // The CLI builds a fresh core (the module `onReady` hooks run inside the seed).
    const core = createCoreContext({ env: t.env, db: t.db, logger: t.core.logger, modules: apiModules, jobs: new MemoryJobs(), mail: new LogMailer(t.core.logger) });
    const result = await seedDemoData(core, { password: 'senha-de-teste' });
    expect(result.skipped).toBeFalsy();

    const [mariana] = await t.db.select().from(users).where(eq(users.email, 'mariana@fadel.demo'));
    const tenantId = mariana!.tenantId!;
    const [kase] = await t.db.select().from(journeyCases).where(and(eq(journeyCases.tenantId, tenantId), eq(journeyCases.patientId, mariana!.id)));
    const [stage] = await t.db
      .select()
      .from(journeyCaseStages)
      .where(and(eq(journeyCaseStages.caseId, kase!.id), eq(journeyCaseStages.title, 'Avaliação anestésica')));
    const appts = await t.db.select().from(agendaAppointments).where(and(eq(agendaAppointments.tenantId, tenantId), eq(agendaAppointments.patientId, mariana!.id)));
    const anesthesia = appts.find((a) => a.title === 'Avaliação anestésica');
    const messages = await t.db.select().from(chatMessages).where(eq(chatMessages.tenantId, tenantId));
    const chat = messages.find((m) => m.body.includes('avaliação anestésica'));

    expect(dayMonth(stage!.dueAt!)).toBe('12/12');
    expect(dayMonth(anesthesia!.startsAt)).toBe('12/12');
    expect(chat!.body).toContain('12/12 às 10:00');

    // E2E-7: the seeded template has the name MODULES.md gives.
    const templates = await t.db.select({ name: journeyTemplates.name }).from(journeyTemplates).where(eq(journeyTemplates.tenantId, tenantId));
    expect(templates.map((r) => r.name)).toContain('Mastopexia com prótese');
    // E2E-11: Mariana starts with an unread notification (bell dot) and an unread message.
    const bell = await t.db.select().from(notifications).where(and(eq(notifications.userId, mariana!.id), eq(notifications.type, 'chat.message')));
    expect(bell).toHaveLength(1);
  });
});
