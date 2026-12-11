/**
 * The full demo seed across modules (MV-5, E2E-7, E2E-11): demo events shown by more than one module
 * agree, whatever weekday the seed runs on.
 */
import { and, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { notifications, tenantDomains, tenants, users } from '../../core/db/schema.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { agendaAppointments, agendaRescheduleRequests } from '../../modules/agenda/schema.js';
import { chatConversations, chatMessages } from '../../modules/chat/schema.js';
import { journeyCaseExams, journeyCaseStages, journeyCaseTasks, journeyCases, journeyTemplates } from '../../modules/journey/schema.js';
import { whatsappContacts, whatsappMessages } from '../../modules/whatsapp/schema.js';
import { createCoreContext } from '../../core/context.js';
import { MemoryJobs } from '../../core/jobs/memory.js';
import { LogMailer } from '../../core/mail/index.js';
import { apiModules } from '../../modules/index.js';
import { parseDemoDomains, seedDemoData } from './demo-seed.js';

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

  it('seed at night (03:00): past activity sits in business hours of today or the previous day, never in the future', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-11T06:00:00.000Z') }); // Fri 03:00 in São Paulo
    const now = Date.now();
    const core = createCoreContext({ env: t.env, db: t.db, logger: t.core.logger, modules: apiModules, jobs: new MemoryJobs(), mail: new LogMailer(t.core.logger) });
    const result = await seedDemoData(core, { password: 'senha-de-teste' });
    expect(result.tenants.map((x) => x.slug)).toEqual(['fadel', 'aurora']);
    // The CLI summary (seed-summary.ts) tells staff from patients using these accounts.
    const fadelAccounts = result.tenants[0]!.accounts;
    expect(fadelAccounts.find((a) => a.email === 'mariana@fadel.demo')?.role).toBe('patient');
    expect(fadelAccounts.find((a) => a.email === 'admin@fadel.demo')).toMatchObject({ role: 'admin', jobTitle: 'Gestora da clínica' });
    const seededPatients = await t.db.select({ email: users.email }).from(users).where(and(eq(users.tenantId, result.tenants[0]!.id), eq(users.role, 'patient')));
    expect(fadelAccounts.filter((a) => a.role === 'patient').map((a) => a.email).sort()).toEqual(seededPatients.map((u) => u.email).sort());
    const tenantIds = (await t.db.select({ id: tenants.id }).from(tenants)).map((r) => r.id);
    expect(tenantIds).toHaveLength(2);

    const hour = (d: Date) => Number(new Intl.DateTimeFormat('en-US', { timeZone: TZ, hour: 'numeric', hourCycle: 'h23' }).format(d));
    const problems: string[] = [];
    const check = (label: string, d: Date | null | undefined) => {
      if (!d) return;
      if (d.getTime() > now) problems.push(`${label}: in the future (${d.toISOString()})`);
      else if (hour(d) < 7 || hour(d) > 18) problems.push(`${label}: outside business hours (${d.toISOString()})`);
    };

    for (const m of await t.db.select().from(chatMessages)) check(`chat message "${m.body.slice(0, 30)}"`, m.createdAt);
    for (const c of await t.db.select().from(chatConversations)) {
      check('conversation lastMessageAt', c.lastMessageAt);
      check('conversation staffLastReadAt', c.staffLastReadAt);
      check('conversation patientLastReadAt', c.patientLastReadAt);
    }
    for (const n of await t.db.select().from(notifications)) check(`notification ${n.type}`, n.createdAt);
    for (const e of await t.db.select().from(journeyCaseExams)) {
      check(`exam ${e.name} submittedAt`, e.submittedAt);
      check(`exam ${e.name} reviewedAt`, e.reviewedAt);
      if (e.submittedAt && e.reviewedAt) expect(e.reviewedAt.getTime()).toBeGreaterThan(e.submittedAt.getTime());
    }
    for (const task of await t.db.select().from(journeyCaseTasks)) check(`task ${task.title} completedAt`, task.completedAt);
    for (const c of await t.db.select().from(journeyCases)) {
      check('case startedAt', c.startedAt);
      check('case completedAt', c.completedAt);
    }
    for (const a of await t.db.select().from(agendaAppointments)) check(`appointment ${a.title} confirmedAt`, a.confirmedAt);
    for (const r of await t.db.select().from(agendaRescheduleRequests)) check('reschedule request', r.createdAt);
    for (const w of await t.db.select().from(whatsappMessages)) {
      for (const [k, v] of Object.entries({ sentAt: w.sentAt, deliveredAt: w.deliveredAt, readAt: w.readAt, receivedAt: w.receivedAt })) check(`whatsapp ${w.direction} ${k}`, v);
    }
    expect(problems).toEqual([]);

    // "Today" (Friday) has not started yet: the morning conversation is on Thursday, same times.
    const [mariana] = await t.db.select().from(users).where(eq(users.email, 'mariana@fadel.demo'));
    const [conv] = await t.db.select().from(chatConversations).where(eq(chatConversations.patientId, mariana!.id));
    expect(dayMonth(conv!.lastMessageAt!)).toBe('10/12');
    // The WhatsApp demo conversations (Carla, Juliana) still have their 24 h window open.
    const contacts = await t.db.select().from(whatsappContacts);
    expect(contacts.length).toBeGreaterThan(0);
    const carla = contacts.reduce((a, b) => ((a.lastInboundAt?.getTime() ?? 0) > (b.lastInboundAt?.getTime() ?? 0) ? a : b));
    expect(now - carla.lastInboundAt!.getTime()).toBeLessThan(24 * 3_600_000);
  });
});

describe('demo seed on a VPS (--domain)', () => {
  it('parseDemoDomains accepts <clinic>=<host> and explains every mistake in pt-BR', () => {
    expect(parseDemoDomains(['fadel=Clinica.Exemplo.com.br.', 'aurora=aurora.exemplo.com.br', 'fadel=www.exemplo.com.br'])).toEqual({
      fadel: ['clinica.exemplo.com.br', 'www.exemplo.com.br'],
      aurora: ['aurora.exemplo.com.br'],
    });
    expect(() => parseDemoDomains(['clinica.exemplo.com.br'])).toThrow(/formato <clínica>=<domínio>/);
    expect(() => parseDemoDomains(['outra=clinica.exemplo.com.br'])).toThrow(/clínica desconhecida "outra"/);
    expect(() => parseDemoDomains(['fadel=https://clinica.exemplo.com.br'])).toThrow(/sem https:\/\//);
    expect(() => parseDemoDomains(['fadel=clinica.exemplo.com.br:443'])).toThrow(/sem https:\/\/, porta/);
    expect(() => parseDemoDomains(['fadel=a.exemplo.com.br', 'aurora=a.exemplo.com.br'])).toThrow(/mais de uma vez/);
  });

  it('registers the given domains (the last one primary) and skips *.localhost in production mode', async () => {
    const core = createCoreContext({ env: t.env, db: t.db, logger: t.core.logger, modules: apiModules, jobs: new MemoryJobs(), mail: new LogMailer(t.core.logger) });
    const result = await seedDemoData(core, {
      password: 'senha-de-teste',
      localDomains: false,
      domains: { fadel: ['clinica.exemplo.com.br'], aurora: ['aurora.exemplo.com.br'] },
    });
    expect(result.skipped).toBeFalsy();
    const rows = await t.db.select({ domain: tenantDomains.domain, isPrimary: tenantDomains.isPrimary, slug: tenants.slug }).from(tenantDomains).innerJoin(tenants, eq(tenants.id, tenantDomains.tenantId));
    expect(rows.sort((a, b) => a.slug.localeCompare(b.slug))).toEqual([
      { domain: 'aurora.exemplo.com.br', isPrimary: true, slug: 'aurora' },
      { domain: 'clinica.exemplo.com.br', isPrimary: true, slug: 'fadel' },
    ]);
    // The clinic answers on its real domain right away (Caddy asks /internal/tls/ask with this host).
    const bootstrap = await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: 'clinica.exemplo.com.br' } });
    expect(bootstrap.statusCode).toBe(200);
    expect(bootstrap.json().tenant.slug).toBe('fadel');
  });
});
