/**
 * Production readiness (first VPS test): the app behind Caddy (X-Forwarded-*), rate limits of a
 * clinic team behind one NAT, health check without database, graceful shutdown with open
 * sockets and error logs without personal data.
 */
import { and, eq, sql } from 'drizzle-orm';
import type { AddressInfo } from 'node:net';
import { Writable } from 'node:stream';
import { type Socket as ClientSocket, io } from 'socket.io-client';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../app.js';
import { DEFAULT_TEST_PASSWORD, type TestApp, buildTestApp, getTestDb, getTestEnv } from '../../test/helpers.js';
import { closeDb, createDb } from '../db/client.js';
import { auditLogs } from '../db/schema.js';
import { MemoryJobs } from '../jobs/memory.js';
import { createShutdown } from '../lifecycle.js';
import { maskEmail, scrubErrorText, serializeError } from '../logging/index.js';
import { LogMailer } from '../mail/index.js';

const CADDY = { 'x-forwarded-proto': 'https', 'x-forwarded-for': '203.0.113.7' };

describe('behind Caddy (X-Forwarded-*, COOKIE_SECURE)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ env: { COOKIE_SECURE: 'true' }, mailEnabled: false });
  });
  afterAll(async () => {
    await t.close();
  });

  it('sets Secure cookies, records the client IP from X-Forwarded-For and builds https links', async () => {
    const tenant = await t.factory.tenant();
    const staff = await t.factory.staff(tenant, { email: 'equipe@clinica.test' });
    const login = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { ...t.anon(tenant), ...CADDY },
      payload: { email: 'equipe@clinica.test', password: DEFAULT_TEST_PASSWORD },
    });
    expect(login.statusCode).toBe(200);
    const setCookie = ([] as string[]).concat(login.headers['set-cookie'] as string | string[]);
    expect(setCookie.length).toBeGreaterThan(0);
    for (const c of setCookie) expect(c).toMatch(/;\s*Secure/i);
    expect(setCookie.find((c) => c.startsWith('jr_at='))).toMatch(/HttpOnly/i);

    const [audit] = await t.db
      .select({ ip: auditLogs.ip })
      .from(auditLogs)
      .where(and(eq(auditLogs.tenantId, tenant.id), eq(auditLogs.action, 'auth.login')));
    expect(audit?.ip).toBe('203.0.113.7');

    // Links sent to patients use the public scheme (https), not the proxy → app hop (http).
    const patient = await t.factory.patient(tenant, { password: null });
    const invite = await t.app.inject({ method: 'POST', url: `/api/patients/${patient.id}/invite`, headers: { ...(await t.login(staff)), ...CADDY } });
    expect(invite.statusCode).toBe(200);
    expect(invite.json().inviteUrl).toMatch(new RegExp(`^https://${tenant.host.replace(/\./g, '\\.')}/`));
  });
});

describe('rate limits of authenticated routes (clinic team behind one NAT)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it('counts per user: one colleague hitting the limit does not block the others on the same IP', async () => {
    const tenant = await t.factory.tenant();
    const a = await t.factory.staff(tenant);
    const b = await t.factory.staff(tenant);
    const headersA = { ...(await t.login(a)), 'x-forwarded-for': '198.51.100.20' };
    const headersB = { ...(await t.login(b)), 'x-forwarded-for': '198.51.100.20' };
    const wrong = { currentPassword: 'nao-e-essa', newPassword: 'outra-senha-forte-1' };
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await t.app.inject({ method: 'POST', url: '/api/me/password', headers: headersA, payload: wrong });
      statuses.push(res.statusCode);
    }
    expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true);
    expect(statuses[10]).toBe(429);
    const other = await t.app.inject({ method: 'POST', url: '/api/me/password', headers: headersB, payload: wrong });
    expect(other.statusCode).toBe(400);
  });
});

describe('health check', () => {
  it('answers 503 when the database is unreachable (Docker marks the container unhealthy)', async () => {
    const env = getTestEnv();
    const deadDb = createDb('postgres://jornada:jornada@127.0.0.1:1/jornada_nowhere', { max: 1, appName: 'jornada-test-dead' });
    const app = await buildApp({ env, db: deadDb, jobs: new MemoryJobs(), logger: false, socket: false, tenancySync: false, rateLimit: false });
    try {
      await app.ready();
      const res = await app.inject({ method: 'GET', url: '/api/health' });
      expect(res.statusCode).toBe(503);
      expect(res.json().error.code).toBe('SERVICE_UNAVAILABLE');
    } finally {
      await app.close();
      await closeDb(deadDb);
    }
  });

  it('answers 200 with the database up', async () => {
    const t = await buildTestApp({ socket: false });
    try {
      const res = await t.app.inject({ method: 'GET', url: '/api/health' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ ok: true });
    } finally {
      await t.close();
    }
  });
});

describe('graceful shutdown', () => {
  it('app.close() disconnects open sockets instead of waiting for them (SIGTERM must not hang)', async () => {
    const t = await buildTestApp({ rateLimit: false });
    await t.app.listen({ port: 0, host: '127.0.0.1' });
    const url = `http://127.0.0.1:${(t.app.server.address() as AddressInfo).port}`;
    const tenant = await t.factory.tenant();
    const patient = await t.factory.patient(tenant);
    const headers = await t.login(patient);
    const client: ClientSocket = io(url, {
      path: '/socket.io',
      transports: ['websocket'],
      reconnection: false,
      forceNew: true,
      extraHeaders: { cookie: headers.cookie!, host: headers.host! },
    });
    try {
      await new Promise<void>((resolve, reject) => {
        client.once('connect', () => resolve());
        client.once('connect_error', (err) => reject(err));
      });
      const reason = new Promise<string>((resolve) => client.once('disconnect', (r) => resolve(r)));
      const started = Date.now();
      const closed = t.close().then(() => 'closed');
      const outcome = await Promise.race([closed, new Promise((resolve) => setTimeout(() => resolve('hung'), 3000))]);
      expect(outcome).toBe('closed');
      expect(Date.now() - started).toBeLessThan(3000);
      expect(await reason).toBe('io server disconnect');
    } finally {
      client.disconnect();
    }
  });

  it('createShutdown closes HTTP, then jobs, then the database, and exits 0', async () => {
    const calls: string[] = [];
    const exit = vi.fn();
    const logger = { info: vi.fn(), error: vi.fn() } as never;
    const shutdown = createShutdown({
      app: { close: async () => void calls.push('app') },
      jobs: { stop: async () => void calls.push('jobs') },
      closeDb: async () => void calls.push('db'),
      logger,
      exit,
    });
    const first = shutdown('SIGTERM');
    expect(shutdown('SIGINT')).toBe(first); // a second signal does not start another shutdown
    await first;
    expect(calls).toEqual(['app', 'jobs', 'db']);
    expect(exit).toHaveBeenCalledTimes(1);
    expect(exit).toHaveBeenCalledWith(0);
  });

  it('createShutdown exits 1 on error or when a step hangs past the timeout', async () => {
    const failing = vi.fn();
    await createShutdown({
      app: { close: async () => undefined },
      jobs: {
        stop: async () => {
          throw new Error('boss stop failed');
        },
      },
      closeDb: async () => undefined,
      logger: { info: vi.fn(), error: vi.fn() } as never,
      exit: failing,
    })('SIGTERM');
    expect(failing).toHaveBeenCalledWith(1);

    const hung = vi.fn();
    void createShutdown({
      app: { close: () => new Promise(() => {}) },
      jobs: { stop: async () => undefined },
      closeDb: async () => undefined,
      logger: { info: vi.fn(), error: vi.fn() } as never,
      timeoutMs: 50,
      exit: hung,
    })('SIGTERM');
    await vi.waitFor(() => expect(hung).toHaveBeenCalledWith(1), { timeout: 1000 });
  });
});

describe('error logs without personal data', () => {
  it('drops SQL parameters, Postgres detail and e-mails from a real database error', async () => {
    const db = getTestDb();
    const err = await db.execute(sql`select ${'maria.souza@gmail.com'}::int as n`).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(String((err as Error).message)).toContain('maria.souza@gmail.com'); // what drizzle puts in the message
    const out = JSON.stringify(serializeError(err));
    expect(out).not.toContain('maria.souza');
    expect(out).toContain('params: [REDACTED]');
    expect(out).toContain('22P02'); // the Postgres code survives (cause chain)

    const unique = Object.assign(new Error('duplicate key value violates unique constraint "users_tenant_email_idx"'), {
      code: '23505',
      detail: 'Key (tenant_id, email)=(1, ana@clinica.test) already exists.',
      constraint_name: 'users_tenant_email_idx',
    });
    const u = serializeError(unique);
    expect(u.detail).toBeUndefined();
    expect(u.code).toBe('23505');
    expect(u.constraint_name).toBe('users_tenant_email_idx');
  });

  it('drops HTTP client config/response (tokens, Authorization) from errors', () => {
    const gaxios = Object.assign(new Error('Request failed with status code 401'), {
      status: 401,
      config: { headers: { Authorization: 'Bearer ya29.segredo' }, data: 'refresh_token=1//segredo' },
      response: { data: { error: 'invalid_grant' } },
    });
    const out = JSON.stringify(serializeError(gaxios));
    expect(out).not.toContain('segredo');
    expect(out).toContain('"status":401');
  });

  it('a 500 caused by a failing query is logged without its parameters (real app logger)', async () => {
    const lines: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, done) {
        lines.push(String(chunk));
        done();
      },
    });
    const env = getTestEnv();
    const db = getTestDb();
    const app = await buildApp({ env, db, jobs: new MemoryJobs(), logger: { level: 'info', stream }, socket: false, tenancySync: false, rateLimit: false });
    app.get('/internal/__test/boom', async () => {
      // 42P01 (undefined table) → 500; drizzle puts the e-mail in the message ("params: …").
      await db.execute(sql`select * from tabela_que_nao_existe where email = ${'joana@paciente.com'}`);
      return { ok: true };
    });
    try {
      await app.ready();
      const res = await app.inject({ method: 'GET', url: '/internal/__test/boom' });
      expect(res.statusCode).toBe(500);
      expect(res.body).not.toContain('joana');
      const logged = lines.join('\n');
      expect(logged).toContain('unhandled error');
      expect(logged).not.toContain('joana@paciente.com');
      expect(logged).not.toContain('joana');
    } finally {
      await app.close();
    }
  });

  it('masks e-mail addresses in logs (LogMailer, helpers)', async () => {
    expect(maskEmail('maria.souza@gmail.com')).toBe('m***@gmail.com');
    expect(scrubErrorText('falha ao enviar para ana@clinica.test')).toBe('falha ao enviar para a***@clinica.test');
    const info = vi.fn();
    await new LogMailer({ info } as never).send({ to: 'paciente@exemplo.com', subject: 'Convite', text: 'x' } as never);
    expect(JSON.stringify(info.mock.calls)).not.toContain('paciente@');
    expect(info.mock.calls[0]![0]).toMatchObject({ to: 'p***@exemplo.com' });
  });
});
