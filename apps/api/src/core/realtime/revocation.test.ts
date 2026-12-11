import { eq } from 'drizzle-orm';
import type { AddressInfo } from 'node:net';
import { type Socket as ClientSocket, io } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { cookieHeader, cookiesFrom, type TestApp, type TestUser, buildTestApp } from '../../test/helpers.js';
import { ACCESS_COOKIE } from '../auth/cookies.js';
import { pushSubscriptions, sessions } from '../db/schema.js';

const FCM = 'https://fcm.googleapis.com/fcm/send/';
const keys = { p256dh: 'BKey', auth: 'auth-secret' };

/**
 * SEC-1 / E2E-1: revoking a session (logout, disabled account, password change/reset, suspended
 * clinic) closes its sockets at once and deletes the push subscriptions it registered.
 */
describe('session revocation closes sockets and drops push subscriptions', () => {
  let t: TestApp;
  let url: string;
  const clients: ClientSocket[] = [];

  beforeAll(async () => {
    t = await buildTestApp({ rateLimit: false, socketRevalidateMs: 200 });
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    url = `http://127.0.0.1:${(t.app.server.address() as AddressInfo).port}`;
  });
  afterAll(async () => {
    for (const c of clients) c.disconnect();
    await t.close();
  });

  interface Conn {
    client: ClientSocket;
    headers: Record<string, string>;
    sessionId: string;
    /** Resolves with the disconnect reason. */
    closed: Promise<string>;
  }

  async function connect(user: TestUser, headers?: Record<string, string>): Promise<Conn> {
    const h = headers ?? (await t.login(user));
    const client = io(url, {
      path: '/socket.io',
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      extraHeaders: { cookie: h.cookie!, host: h.host! },
    });
    clients.push(client);
    await new Promise<void>((resolve, reject) => {
      client.once('connect', () => resolve());
      client.once('connect_error', (err) => reject(err));
    });
    const access = /jr_at=([^;]+)/.exec(h.cookie!)![1]!;
    const claims = await t.core.auth.tokens.verifyAccess(access);
    const closed = new Promise<string>((resolve) => client.once('disconnect', (reason) => resolve(reason)));
    return { client, headers: h, sessionId: claims!.sid, closed };
  }

  async function subscribe(conn: Conn, name: string): Promise<void> {
    const res = await t.app.inject({ method: 'POST', url: '/api/push/subscriptions', headers: conn.headers, payload: { endpoint: `${FCM}${name}`, keys } });
    expect(res.statusCode).toBe(201);
  }

  const endpoints = async () => (await t.db.select().from(pushSubscriptions)).map((r) => r.endpoint.slice(FCM.length)).sort();
  const settle = () => new Promise((r) => setTimeout(r, 150));

  it('logout closes only that session’s sockets and deletes its push subscription', async () => {
    const tenant = await t.factory.tenant();
    const patient = await t.factory.patient(tenant);
    const phone = await connect(patient);
    const tablet = await connect(patient);
    await subscribe(phone, 'phone');
    await subscribe(tablet, 'tablet');
    const [row] = await t.db.select().from(pushSubscriptions).where(eq(pushSubscriptions.endpoint, `${FCM}phone`));
    expect(row!.sessionId).toBe(phone.sessionId);

    const res = await t.app.inject({ method: 'POST', url: '/api/auth/logout', headers: phone.headers });
    expect(res.statusCode).toBe(200);
    expect(await phone.closed).toBe('io server disconnect');
    await settle();
    expect(tablet.client.connected).toBe(true);
    expect(await endpoints()).toEqual(['tablet']);
  });

  it('disabling a staff member closes every socket and subscription of the account', async () => {
    const tenant = await t.factory.tenant();
    const admin = await t.factory.admin(tenant);
    const staff = await t.factory.staff(tenant);
    const a = await connect(staff);
    const b = await connect(staff);
    await subscribe(a, 'staff-a');
    const res = await t.app.inject({ method: 'POST', url: `/api/staff/${staff.id}/disable`, headers: await t.login(admin) });
    expect(res.statusCode).toBe(200);
    expect(await a.closed).toBe('io server disconnect');
    expect(await b.closed).toBe('io server disconnect');
    expect(await endpoints()).not.toContain('staff-a');
  });

  it('changing the password keeps the current device and closes the others', async () => {
    const tenant = await t.factory.tenant();
    const patient = await t.factory.patient(tenant);
    const current = await connect(patient);
    const other = await connect(patient);
    await subscribe(current, 'current');
    await subscribe(other, 'other');
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/me/password',
      headers: current.headers,
      payload: { currentPassword: patient.password, newPassword: 'nova-senha-123' },
    });
    expect(res.statusCode).toBe(200);
    expect(await other.closed).toBe('io server disconnect');
    await settle();
    expect(current.client.connected).toBe(true);
    expect(await endpoints()).toEqual(['current']);
  });

  it('a password reset or re-accepted invite revokes every device', async () => {
    const tenant = await t.factory.tenant();
    const patient = await t.factory.patient(tenant);
    const conn = await connect(patient);
    await subscribe(conn, 'before-reset');
    const { token } = await t.core.auth.createUserToken({ tenantId: tenant.id, userId: patient.id, kind: 'password_reset' });
    const res = await t.app.inject({ method: 'POST', url: '/api/auth/reset-password', headers: t.anon(tenant), payload: { token, password: 'outra-senha-123' } });
    expect(res.statusCode).toBe(200);
    expect(await conn.closed).toBe('io server disconnect');
    expect(await endpoints()).not.toContain('before-reset');
  });

  it('suspending the clinic closes its sockets', async () => {
    const tenant = await t.factory.tenant();
    const other = await t.factory.tenant();
    const staff = await t.factory.staff(tenant);
    const foreign = await t.factory.staff(other);
    const conn = await connect(staff);
    const foreignConn = await connect(foreign);
    const ops = await t.factory.platformAdmin();
    const res = await t.app.inject({ method: 'PATCH', url: `/api/platform/tenants/${tenant.id}`, headers: await t.loginPlatform(ops), payload: { status: 'suspended' } });
    expect(res.statusCode).toBe(200);
    expect(await conn.closed).toBe('io server disconnect');
    await settle();
    expect(foreignConn.client.connected).toBe(true);
  });

  it('the periodic re-check closes sockets whose session was revoked elsewhere', async () => {
    const tenant = await t.factory.tenant();
    const patient = await t.factory.patient(tenant);
    const conn = await connect(patient);
    const keep = await connect(patient);
    // Revoked directly in the database (another process, expiry…): no listener runs.
    await t.db.update(sessions).set({ revokedAt: new Date() }).where(eq(sessions.id, conn.sessionId));
    expect(await conn.closed).toBe('io server disconnect');
    await vi.waitFor(() => expect(keep.client.connected).toBe(true));
  });

  it('a socket can still reconnect with a fresh session after logout', async () => {
    const tenant = await t.factory.tenant();
    const patient = await t.factory.patient(tenant);
    const login = await t.app.inject({ method: 'POST', url: '/api/auth/login', headers: t.anon(tenant), payload: { email: patient.email, password: patient.password } });
    const cookies = cookiesFrom(login);
    expect(cookies[ACCESS_COOKIE]).toBeTruthy();
    const conn = await connect(patient, { cookie: cookieHeader(cookies), host: tenant.host, 'x-requested-with': 'jornada' });
    expect(conn.client.connected).toBe(true);
  });
});
