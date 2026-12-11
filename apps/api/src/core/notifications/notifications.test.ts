import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NOTIFICATION_COPY, NOTIFICATION_READ_SOCKET_EVENT } from '@jornada/shared';
import { initialTheme } from '../platform/tenants.js';
import { notifications, pushSubscriptions, sessions } from '../db/schema.js';
import { rooms } from '../realtime/types.js';
import { type TestApp, type TestUser, buildTestApp } from '../../test/helpers.js';
import { DefaultNotifier } from './notifier.js';
import { type PushTransport, WebPushSender, encodePushPayload, isAllowedPushEndpoint, vapidConfigFromEnv } from './web-push.js';

const FCM = 'https://fcm.googleapis.com/fcm/send/';
const keys = { p256dh: 'BOr2c2V0LXRlc3Qta2V5LXAyNTZkaA', auth: 'dGVzdC1hdXRo' };

describe('notifications API', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ rateLimit: false });
  });
  afterAll(async () => {
    await t.close();
  });

  async function seed(user: TestUser, count: number): Promise<void> {
    for (let i = 0; i < count; i++) {
      await t.core.notify.notify({ tenantId: user.tenantId, userIds: [user.id], type: 'test.ping', title: `Aviso ${i + 1}`, body: `Corpo ${i + 1}`, url: '/inicio' });
    }
  }

  it('lists own notifications with keyset pagination, unread filter and counters', async () => {
    const tenant = await t.factory.tenant();
    const patient = await t.factory.patient(tenant);
    const other = await t.factory.patient(tenant);
    const headers = await t.login(patient);
    await seed(patient, 5);
    await seed(other, 2);
    // Same timestamp for two rows: the id breaks the tie.
    await t.db.update(notifications).set({ createdAt: new Date('2026-01-01T10:00:00.123456Z') }).where(eq(notifications.title, 'Aviso 2'));

    const first = await t.app.inject({ method: 'GET', url: '/api/notifications?limit=2', headers });
    expect(first.statusCode).toBe(200);
    expect(first.json().items).toHaveLength(2);
    expect(first.json().unreadCount).toBe(5);
    expect(first.json().nextCursor).toEqual(expect.any(String));
    const seen = [...first.json().items];
    let cursor = first.json().nextCursor as string | null;
    while (cursor) {
      const page = await t.app.inject({ method: 'GET', url: `/api/notifications?limit=2&cursor=${encodeURIComponent(cursor)}`, headers });
      seen.push(...page.json().items);
      cursor = page.json().nextCursor;
    }
    expect(seen.map((n: { title: string }) => n.title).sort()).toEqual(['Aviso 1', 'Aviso 2', 'Aviso 3', 'Aviso 4', 'Aviso 5']);
    expect(new Set(seen.map((n: { id: string }) => n.id)).size).toBe(5);
    expect(seen[0]).toMatchObject({ type: 'test.ping', url: '/inicio', readAt: null });

    const bad = await t.app.inject({ method: 'GET', url: '/api/notifications?cursor=lixo', headers });
    expect(bad.statusCode).toBe(400);

    const count = await t.app.inject({ method: 'GET', url: '/api/notifications/unread-count', headers });
    expect(count.json()).toEqual({ count: 5 });

    // Mark one as read (own only), emits notification:read
    const target = seen[0] as { id: string };
    const read = await t.app.inject({ method: 'POST', url: `/api/notifications/${target.id}/read`, headers });
    expect(read.statusCode).toBe(200);
    expect(read.json()).toEqual({ ok: true, unreadCount: 4 });
    expect(t.realtime.to(rooms.user(tenant.id, patient.id), NOTIFICATION_READ_SOCKET_EVENT).at(-1)?.payload).toEqual({ ids: [target.id], unreadCount: 4 });
    const again = await t.app.inject({ method: 'POST', url: `/api/notifications/${target.id}/read`, headers });
    expect(again.json().unreadCount).toBe(4);

    const otherHeaders = await t.login(other);
    expect((await t.app.inject({ method: 'POST', url: `/api/notifications/${target.id}/read`, headers: otherHeaders })).statusCode).toBe(404);

    const unread = await t.app.inject({ method: 'GET', url: '/api/notifications?unread=true', headers });
    expect(unread.json().items).toHaveLength(4);
    expect(unread.json().items.every((n: { readAt: string | null }) => n.readAt === null)).toBe(true);

    const all = await t.app.inject({ method: 'POST', url: '/api/notifications/read-all', headers });
    expect(all.json()).toEqual({ ok: true, unreadCount: 0 });
    expect((await t.app.inject({ method: 'GET', url: '/api/notifications/unread-count', headers })).json()).toEqual({ count: 0 });
    // The other user's notifications are untouched.
    expect((await t.app.inject({ method: 'GET', url: '/api/notifications/unread-count', headers: otherHeaders })).json()).toEqual({ count: 2 });

    expect((await t.app.inject({ method: 'GET', url: '/api/notifications', headers: { host: tenant.host } })).statusCode).toBe(401);
  });

  it('manages push subscriptions (public key, allowlisted endpoints, re-assignment, own deletion)', async () => {
    const tenant = await t.factory.tenant();
    const ana = await t.factory.patient(tenant);
    const bia = await t.factory.staff(tenant);
    const anaH = await t.login(ana);
    const biaH = await t.login(bia);

    const pk = await t.app.inject({ method: 'GET', url: '/api/push/public-key', headers: { host: tenant.host } });
    expect(pk.json()).toEqual({ publicKey: 'test-vapid-public-key' });

    const evil = await t.app.inject({
      method: 'POST',
      url: '/api/push/subscriptions',
      headers: anaH,
      payload: { endpoint: 'https://169.254.169.254/latest/meta-data', keys },
    });
    expect(evil.statusCode).toBe(400);
    expect(evil.json().error.code).toBe('INVALID_PUSH_ENDPOINT');

    const endpoint = `${FCM}dispositivo-1`;
    const sub = await t.app.inject({ method: 'POST', url: '/api/push/subscriptions', headers: anaH, payload: { endpoint, expirationTime: null, keys } });
    expect(sub.statusCode).toBe(201);
    const again = await t.app.inject({ method: 'POST', url: '/api/push/subscriptions', headers: anaH, payload: { endpoint, keys } });
    expect(again.statusCode).toBe(201);
    let rows = await t.db.select().from(pushSubscriptions);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ userId: ana.id, tenantId: tenant.id });

    // Bia cannot delete Ana's subscription...
    await t.app.inject({ method: 'DELETE', url: '/api/push/subscriptions', headers: biaH, payload: { endpoint } });
    expect(await t.db.select().from(pushSubscriptions)).toHaveLength(1);
    // ...but the same browser re-subscribing under Bia's session re-assigns it.
    await t.app.inject({ method: 'POST', url: '/api/push/subscriptions', headers: biaH, payload: { endpoint, keys } });
    rows = await t.db.select().from(pushSubscriptions);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.userId).toBe(bia.id);

    const del = await t.app.inject({ method: 'DELETE', url: '/api/push/subscriptions', headers: biaH, payload: { endpoint } });
    expect(del.statusCode).toBe(200);
    expect(await t.db.select().from(pushSubscriptions)).toHaveLength(0);
  });

  it('notifier sends push through the configured sender', async () => {
    const tenant = await t.factory.tenant();
    const patient = await t.factory.patient(tenant);
    await t.core.notify.notify({ tenantId: tenant.id, userIds: [patient.id], type: 'chat.message', title: 'Nova mensagem', body: 'Olá!', url: '/mensagens', tag: 'chat' });
    expect(t.push.forUser(patient.id)).toHaveLength(1);
    expect(t.push.forUser(patient.id)[0]!.message).toMatchObject({ title: 'Nova mensagem', body: 'Olá!', url: '/mensagens', tag: 'chat' });
  });

  it('a clinic overrides the texts of a server notification through theme.copy (WL-7)', async () => {
    const theme = initialTheme('Clínica Aurora');
    const tenant = await t.factory.tenant({
      theme: { ...theme, copy: { 'notify.agenda.reschedule.kept.title': 'Seu horário continua de pé', 'notify.agenda.reschedule.kept.body': '{appointment} na {clinic}: {when}.{note}' } },
    });
    const other = await t.factory.tenant();
    const patient = await t.factory.patient(tenant);
    const elsewhere = await t.factory.patient(other);
    const input = {
      type: 'agenda.reschedule.kept',
      title: 'Horário mantido',
      body: 'Primeira consulta: amanhã, 10:00.',
      vars: { appointment: 'Primeira consulta', when: 'amanhã, 10:00', note: '' },
    };
    await t.core.notify.notify({ tenantId: tenant.id, userIds: [patient.id], ...input });
    await t.core.notify.notify({ tenantId: other.id, userIds: [elsewhere.id], ...input });

    const [mine] = await t.db.select().from(notifications).where(eq(notifications.userId, patient.id));
    expect(mine).toMatchObject({ title: 'Seu horário continua de pé', body: 'Primeira consulta na Clínica Aurora: amanhã, 10:00.' });
    expect(t.push.forUser(patient.id)[0]!.message).toMatchObject({ title: 'Seu horário continua de pé' });
    // Other clinics (no override) keep the module's text.
    const [theirs] = await t.db.select().from(notifications).where(eq(notifications.userId, elsewhere.id));
    expect(theirs).toMatchObject({ title: 'Horário mantido', body: 'Primeira consulta: amanhã, 10:00.' });
    // Every registered type is a real notification of a module, with title/body defaults.
    expect(NOTIFICATION_COPY.find((e) => e.type === 'agenda.reschedule.kept')?.vars).toEqual(['appointment', 'when', 'note']);
  });
});

describe('WebPushSender', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ rateLimit: false, socket: false });
  });
  afterAll(async () => {
    await t.close();
  });

  const config = { publicKey: 'BPub', privateKey: 'priv', subject: 'mailto:contato@exemplo.test' };

  it('delivers to every subscription, removes 404/410 endpoints and keeps transient failures', async () => {
    const tenant = await t.factory.tenant();
    const other = await t.factory.tenant();
    const user = await t.factory.patient(tenant);
    const foreign = await t.factory.patient(other);
    const userSession = await t.core.auth.createUserSession({ id: user.id, tenantId: tenant.id, role: 'patient' });
    const foreignSession = await t.core.auth.createUserSession({ id: foreign.id, tenantId: other.id, role: 'patient' });
    const sessionOf = (userId: string) => (userId === user.id ? userSession.sessionId : foreignSession.sessionId);
    const add = (tenantId: string, userId: string, name: string) =>
      t.db.insert(pushSubscriptions).values({ tenantId, userId, sessionId: sessionOf(userId), endpoint: `${FCM}${name}`, ...keys }).returning();
    await add(tenant.id, user.id, 'ok');
    await add(tenant.id, user.id, 'gone');
    await add(tenant.id, user.id, 'missing');
    await add(tenant.id, user.id, 'flaky');
    await add(other.id, foreign.id, 'foreign');

    const calls: { endpoint: string; payload: string; options: Parameters<PushTransport>[2] }[] = [];
    const transport: PushTransport = async (subscription, payload, options) => {
      calls.push({ endpoint: subscription.endpoint, payload, options });
      const name = subscription.endpoint.slice(FCM.length);
      if (name === 'gone') throw Object.assign(new Error('Gone'), { statusCode: 410 });
      if (name === 'missing') throw Object.assign(new Error('Not found'), { statusCode: 404 });
      if (name === 'flaky') throw Object.assign(new Error('Server error'), { statusCode: 500 });
      return { statusCode: 201 };
    };
    const sender = new WebPushSender(t.db, config, t.app.log, transport);
    const notifier = new DefaultNotifier(t.db, t.realtime, sender, t.app.log);
    await notifier.notify({ tenantId: tenant.id, userIds: [user.id], type: 'chat.message', title: 'Nova mensagem', body: 'Oi', url: '/mensagens', tag: 'chat-1' });

    expect(calls.map((c) => c.endpoint.slice(FCM.length)).sort()).toEqual(['flaky', 'gone', 'missing', 'ok']);
    expect(JSON.parse(calls[0]!.payload)).toMatchObject({ title: 'Nova mensagem', body: 'Oi', url: '/mensagens', tag: 'chat-1' });
    expect(calls[0]!.options).toMatchObject({ vapidDetails: config, TTL: 86_400, urgency: 'high', topic: 'chat-1' });

    const remaining = await t.db.select().from(pushSubscriptions);
    expect(remaining.map((r) => r.endpoint.slice(FCM.length)).sort()).toEqual(['flaky', 'foreign', 'ok']);
    expect(remaining.find((r) => r.endpoint.endsWith('/ok'))!.lastSuccessAt).toBeInstanceOf(Date);
    expect(remaining.find((r) => r.endpoint.endsWith('/flaky'))!.lastSuccessAt).toBeNull();

    // Never throws, even when every delivery fails.
    const failing = new WebPushSender(t.db, config, t.app.log, async () => {
      throw new Error('network down');
    });
    await expect(failing.sendToUsers(tenant.id, [user.id], { title: 'x', body: 'y' })).resolves.toBeUndefined();
  });

  it('only delivers to subscriptions whose session is still active (E2E-1)', async () => {
    const tenant = await t.factory.tenant();
    const user = await t.factory.patient(tenant);
    const live = await t.core.auth.createUserSession({ id: user.id, tenantId: tenant.id, role: 'patient' });
    const dead = await t.core.auth.createUserSession({ id: user.id, tenantId: tenant.id, role: 'patient' });
    const expired = await t.core.auth.createUserSession({ id: user.id, tenantId: tenant.id, role: 'patient' });
    await t.db.insert(pushSubscriptions).values([
      { tenantId: tenant.id, userId: user.id, sessionId: live.sessionId, endpoint: `${FCM}live`, ...keys },
      { tenantId: tenant.id, userId: user.id, sessionId: dead.sessionId, endpoint: `${FCM}revoked`, ...keys },
      { tenantId: tenant.id, userId: user.id, sessionId: expired.sessionId, endpoint: `${FCM}expired`, ...keys },
      { tenantId: tenant.id, userId: user.id, sessionId: null, endpoint: `${FCM}legacy`, ...keys },
    ]);
    // Revoked/expired directly in the database (no listener ran): delivery must still skip them.
    await t.db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, dead.sessionId));
    await t.db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sessions.id, expired.sessionId));
    const calls: string[] = [];
    const sender = new WebPushSender(t.db, config, t.app.log, async (subscription) => {
      calls.push(subscription.endpoint.slice(FCM.length));
      return { statusCode: 201 };
    });
    await sender.sendToUsers(tenant.id, [user.id], { title: 'Resultado do exame', body: 'Ligue para a clínica' });
    expect(calls).toEqual(['live']);
  });

  it('keeps payloads under the Web Push size limit', () => {
    const big = encodePushPayload({ title: 'Título', body: 'x'.repeat(10_000), url: '/a', data: { type: 't', blob: 'y'.repeat(10_000) } });
    expect(Buffer.byteLength(big)).toBeLessThanOrEqual(3000);
    expect(JSON.parse(big)).toMatchObject({ title: 'Título', url: '/a' });
  });

  it('reads VAPID config from env and allowlists push service endpoints only', () => {
    expect(vapidConfigFromEnv({ VAPID_PUBLIC_KEY: undefined, VAPID_PRIVATE_KEY: undefined })).toBeNull();
    expect(vapidConfigFromEnv({ VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', VAPID_SUBJECT: 'mailto:a@b.test' })).toEqual({
      publicKey: 'pub',
      privateKey: 'priv',
      subject: 'mailto:a@b.test',
    });
    expect(vapidConfigFromEnv({ VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', PLATFORM_HOST: 'painel.exemplo.test' })?.subject).toMatch(/^mailto:/);

    expect(isAllowedPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
    expect(isAllowedPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc')).toBe(true);
    expect(isAllowedPushEndpoint('https://web.push.apple.com/QK1')).toBe(true);
    expect(isAllowedPushEndpoint('https://wns2-par02p.notify.windows.com/w/?token=abc')).toBe(true);
    expect(isAllowedPushEndpoint('http://fcm.googleapis.com/fcm/send/abc')).toBe(false);
    expect(isAllowedPushEndpoint('https://fcm.googleapis.com.evil.test/x')).toBe(false);
    expect(isAllowedPushEndpoint('https://evilfcm.googleapis.com.test/x')).toBe(false);
    expect(isAllowedPushEndpoint('https://localhost/x')).toBe(false);
    expect(isAllowedPushEndpoint('nao é url')).toBe(false);
  });
});
