import { asc, eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import type { ChatConversationSummary, ChatStats } from '@jornada/shared';
import { createModuleContext } from '../../core/context.js';
import { notifications, users } from '../../core/db/schema.js';
import { demoMarianaAnesthesiaOffset } from '../../core/demo/dates.js';
import { type TestApp, type TestTenant, buildTestApp } from '../../test/helpers.js';
import { chatModule } from './index.js';
import { chatConversations, chatMessages, chatQuickReplies } from './schema.js';
import { DEMO_QUICK_REPLIES } from './seed.js';
import { BASE } from './test-utils.js';
import { initialTheme } from '../../core/platform/tenants.js';

describe('chat — demo seed', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ modules: [chatModule] });
  });
  afterAll(async () => {
    await t.close();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  type DemoKey = 'admin' | 'ana' | 'samir' | 'mariana' | 'carla' | 'juliana' | 'beatriz' | 'fernanda' | 'paula';

  /** Tenant shaped like the demo clinic (users found by the local part of their e-mail). */
  async function demoTenant(): Promise<{ tenant: TestTenant; staffHeaders: Record<string, string>; ids: Record<DemoKey, string> }> {
    const tenant = await t.factory.tenant({
      name: 'Fadel Clinic',
      theme: initialTheme('Fadel Clinic'),
      modules: { chat: { enabled: true, settings: { teamName: 'Equipe Fadel' } } },
    });
    const domain = `${tenant.slug}.demo`;
    const admin = await t.factory.admin(tenant, { name: 'Marta Siqueira', email: `admin@${domain}` });
    const ana = await t.factory.staff(tenant, { name: 'Ana Ribeiro', email: `ana@${domain}`, jobTitle: 'Atendimento' });
    const samir = await t.factory.doctor(tenant, { name: 'Dr. Samir Fádels', email: `samir@${domain}` });
    const ids = { admin: admin.id, ana: ana.id, samir: samir.id } as Record<DemoKey, string>;
    for (const [local, name] of [
      ['mariana', 'Mariana Costa'],
      ['carla', 'Carla Mendes'],
      ['juliana', 'Juliana Prado'],
      ['beatriz', 'Beatriz Lima'],
      ['fernanda', 'Fernanda Souza'],
      ['paula', 'Paula Nogueira'],
    ] as const) {
      ids[local] = (await t.factory.patient(tenant, { name, email: `${local}@${domain}` })).id;
    }
    return { tenant, staffHeaders: await t.login(ana), ids };
  }

  async function seed(tenant: TestTenant): Promise<void> {
    await chatModule.seedDemo!(createModuleContext(t.core, 'chat'), { id: tenant.id, slug: tenant.slug });
  }

  it('creates the prototype conversations and quick replies, all in the past, once', async () => {
    const { tenant, staffHeaders, ids } = await demoTenant();
    const before = Date.now();
    await seed(tenant);
    await seed(tenant); // idempotent

    const replies = await t.db.select().from(chatQuickReplies).where(eq(chatQuickReplies.tenantId, tenant.id)).orderBy(asc(chatQuickReplies.order));
    expect(replies.map((r) => r.title)).toEqual(DEMO_QUICK_REPLIES.map((r) => r.title));

    const conversations = await t.db.select().from(chatConversations).where(eq(chatConversations.tenantId, tenant.id));
    expect(conversations).toHaveLength(5);
    expect(new Set(conversations.map((c) => c.patientId))).toEqual(new Set([ids.mariana, ids.carla, ids.juliana, ids.beatriz, ids.fernanda]));
    const messages = await t.db.select().from(chatMessages).where(eq(chatMessages.tenantId, tenant.id));
    expect(messages).toHaveLength(15);
    expect(messages.every((m) => m.createdAt.getTime() <= before)).toBe(true);
    expect(new Set(messages.filter((m) => m.senderType === 'staff').map((m) => m.senderId))).toEqual(new Set([ids.ana, ids.samir]));

    const stats = (await t.app.inject({ method: 'GET', url: `${BASE}/stats`, headers: staffHeaders })).json() as ChatStats;
    expect(stats).toMatchObject({ awaitingReply: 4, unreadConversations: 3, unreadMessages: 3, openConversations: 5, byChannel: { app: 4, whatsapp: 0 } });

    const inbox = (await t.app.inject({ method: 'GET', url: `${BASE}/conversations`, headers: staffHeaders })).json();
    const items = inbox.items as ChatConversationSummary[];
    expect(items.map((c) => c.patient.name)).toHaveLength(5);
    // Newest first: the list is ordered by last message.
    const times = items.map((c) => new Date(c.lastMessageAt!).getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    expect(items.filter((c) => c.unreadCount > 0).map((c) => c.patient.name).sort()).toEqual(['Beatriz Lima', 'Carla Mendes', 'Juliana Prado']);

    // Mariana's view (prototype screens 1 and 3): Ana · Atendimento and the doctor by full name; the
    // doctor's message is unread and rang the bell once (E2E-11).
    const [mariana] = await t.db.select().from(users).where(eq(users.id, ids.mariana));
    const page = (await t.app.inject({ method: 'GET', url: `${BASE}/me/messages`, headers: await t.login(mariana!) })).json();
    expect(page.items.map((m: { senderLabel: string }) => m.senderLabel)).toEqual(['Ana · Atendimento', 'Mariana', 'Ana · Atendimento', 'Dr. Samir Fádels']);
    const conv = (await t.app.inject({ method: 'GET', url: `${BASE}/me/conversation`, headers: await t.login(mariana!) })).json();
    expect(conv).toMatchObject({ unreadCount: 1, team: { name: 'Equipe Fadel', initials: 'FC' } });
    const bell = await t.db.select().from(notifications).where(eq(notifications.userId, ids.mariana));
    expect(bell).toHaveLength(1);
    expect(bell[0]).toMatchObject({ type: 'chat.message', title: 'Dr. Samir Fádels', url: '/mensagens', readAt: null });
  });

  it('a conversation whose script has not happened yet today (seed early in the morning) keeps its business-hours times on the previous day', async () => {
    // Thursday 2026-12-10, 06:30 in São Paulo: Mariana's script (09:12 → 11:05) has not happened yet.
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-10T09:30:00.000Z') });
    const { tenant, ids } = await demoTenant();
    await seed(tenant);
    const now = Date.now();
    const messages = await t.db.select().from(chatMessages).where(eq(chatMessages.tenantId, tenant.id)).orderBy(asc(chatMessages.createdAt));
    expect(messages.every((m) => m.createdAt.getTime() <= now - 2 * 60_000)).toBe(true);
    // Same wall-clock times, on Wednesday (not squeezed into 04:37–06:28).
    const local = (d: Date) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }).format(d);
    const [mariana] = await t.db.select().from(chatConversations).where(eq(chatConversations.patientId, ids.mariana));
    expect(local(mariana!.lastMessageAt!)).toBe('09/12, 11:05');
    // Carla's last message (08:47) also moves to Wednesday: still inside the last 24 h.
    const [carla] = await t.db.select().from(chatConversations).where(eq(chatConversations.patientId, ids.carla));
    expect(local(carla!.lastMessageAt!)).toBe('09/12, 08:47');
    expect(now - carla!.lastMessageAt!.getTime()).toBeLessThan(24 * 3_600_000);
    // The bell of the doctor's unread message shows the message time, not the seed time.
    const [bell] = await t.db.select().from(notifications).where(eq(notifications.userId, ids.mariana));
    expect(local(bell!.createdAt)).toBe('09/12, 11:05');
    // Without the journey module Juliana's surgery is 6 days ahead (Wednesday).
    expect(messages.some((m) => m.body.includes('Que horas preciso chegar na quarta?'))).toBe(true);
    // The anesthetic evaluation is 3 days ahead (Sunday 13/12 here), moved to the previous working day,
    // the same day the journey stage and the agenda appointment use (MV-5).
    expect(messages.some((m) => m.body.includes('12/12 às 10:00'))).toBe(true);
    expect(demoMarianaAnesthesiaOffset(new Date(), 'America/Sao_Paulo')).toBe(2);
  });

  it('skips patients that do not exist and seeds nothing without staff', async () => {
    const tenant = await t.factory.tenant({ modules: { chat: true } });
    await t.factory.patient(tenant, { email: `mariana@${tenant.slug}.demo` });
    await seed(tenant);
    expect(await t.db.select().from(chatConversations).where(eq(chatConversations.tenantId, tenant.id))).toHaveLength(0);
    // Quick replies are still useful without conversations.
    expect(await t.db.select().from(chatQuickReplies).where(eq(chatQuickReplies.tenantId, tenant.id))).toHaveLength(5);
  });
});
