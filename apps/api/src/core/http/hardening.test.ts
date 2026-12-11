import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { demoSeedPolicy } from '../../scripts/lib/demo-seed.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { LOGIN_LOCKOUT } from '../auth/lockout.js';
import { auditLogs, tenants } from '../db/schema.js';
import { redactUrl } from '../logging/index.js';
import { broadcastTenancyChange } from '../tenancy/sync.js';

const XRW = { 'x-requested-with': 'jornada' };

describe('HTTP hardening', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it('accepts an empty body sent with Content-Type: application/json (MV-7)', async () => {
    const tenant = await t.factory.tenant();
    const staff = await t.factory.staff(tenant);
    const headers = await t.login(staff);
    const res = await t.app.inject({ method: 'POST', url: '/api/notifications/read-all', headers: { ...headers, 'content-type': 'application/json' }, payload: '' });
    expect(res.statusCode).toBe(200);
    // Routes with a body schema still validate a missing body…
    const login = await t.app.inject({ method: 'POST', url: '/api/auth/login', headers: { ...t.anon(tenant), 'content-type': 'application/json' }, payload: '' });
    expect(login.statusCode).toBe(400);
    expect(login.json().error.code).toBe('VALIDATION_ERROR');
    // …and malformed JSON is still a 400.
    const bad = await t.app.inject({ method: 'POST', url: '/api/auth/login', headers: { ...t.anon(tenant), 'content-type': 'application/json' }, payload: '{"email":' });
    expect(bad.statusCode).toBe(400);
  });

  it('marks API responses as Cache-Control: no-store unless the route sets its own policy (SEC-8)', async () => {
    const tenant = await t.factory.tenant();
    const patient = await t.factory.patient(tenant);
    const staff = await t.factory.staff(tenant);
    const me = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: await t.login(patient) });
    expect(me.statusCode).toBe(200);
    expect(me.headers['cache-control']).toBe('no-store');
    expect(me.headers.pragma).toBe('no-cache');
    const record = await t.app.inject({ method: 'GET', url: `/api/patients/${patient.id}`, headers: await t.login(staff) });
    expect(record.headers['cache-control']).toBe('no-store');
    // Errors too.
    const anon = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { host: tenant.host } });
    expect(anon.statusCode).toBe(401);
    expect(anon.headers['cache-control']).toBe('no-store');
    // Routes with their own policy keep it (bootstrap: no-store already; unread counter).
    const unread = await t.app.inject({ method: 'GET', url: '/api/notifications/unread-count', headers: await t.login(patient) });
    expect(unread.headers['cache-control']).toBe('no-store');
    // Non-API responses are untouched.
    const health = await t.app.inject({ method: 'GET', url: '/manifest.webmanifest', headers: { host: tenant.host } });
    expect(health.headers['cache-control']).not.toBe('no-store');
  });

  it('keys the login rate limit on the resolved tenant + e-mail, not the raw Host (SEC-2)', async () => {
    const tenant = await t.factory.tenant();
    await t.factory.staff(tenant, { email: 'alvo@clinica.test' });
    const statuses: number[] = [];
    const hosts = [tenant.host, `${tenant.host}:1000`, tenant.host.toUpperCase(), `${tenant.host}.`, `${tenant.host}:4242`];
    for (let i = 0; i < 12; i++) {
      const res = await t.app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { host: hosts[i % hosts.length]!, ...XRW, 'x-forwarded-for': `10.0.0.${i}` },
        payload: { email: 'ALVO@clinica.test', password: 'errada' },
      });
      statuses.push(res.statusCode);
    }
    expect(statuses.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(statuses.slice(10)).toEqual([429, 429]);
  });

  it('keys the platform login rate limit on the e-mail only (random hosts do not reset it)', async () => {
    const admin = await t.factory.platformAdmin();
    const statuses: number[] = [];
    for (let i = 0; i < 11; i++) {
      const res = await t.app.inject({
        method: 'POST',
        url: '/api/platform/auth/login',
        headers: { host: `x${i}.attacker.test`, ...XRW },
        payload: { email: admin.email, password: 'errada' },
      });
      statuses.push(res.statusCode);
    }
    expect(statuses.at(-1)).toBe(429);
  });

  it('masks search terms and personal data in logged URLs (SEC-12)', () => {
    expect(redactUrl('/api/patients?q=mariana&page=2')).toBe('/api/patients?q=[REDACTED]&page=2');
    expect(redactUrl('/api/m/journey/cases?status=pre_op&q=juliana%20prado')).toBe('/api/m/journey/cases?status=pre_op&q=[REDACTED]');
    expect(redactUrl('/x?email=a@b.c&cpf=123&phone=119&name=Ana&search=x&state=s&code=c&token=t')).toBe(
      '/x?email=[REDACTED]&cpf=[REDACTED]&phone=[REDACTED]&name=[REDACTED]&search=[REDACTED]&state=[REDACTED]&code=[REDACTED]&token=[REDACTED]',
    );
    expect(redactUrl('/convite/abc123?x=1')).toBe('/convite/[REDACTED]?x=1');
    expect(redactUrl('/api/m/agenda/appointments?from=2026-01-01')).toBe('/api/m/agenda/appointments?from=2026-01-01');
  });
});

describe('per-account login lockout (SEC-2)', () => {
  it('locks an account after 10 wrong passwords in 15 min, even with the right password, and audits it', async () => {
    const t = await buildTestApp({ rateLimit: false });
    try {
      const tenant = await t.factory.tenant();
      const user = await t.factory.staff(tenant, { email: 'lock@clinica.test' });
      const login = (password: string, host = tenant.host) =>
        t.app.inject({ method: 'POST', url: '/api/auth/login', headers: { host, ...XRW }, payload: { email: 'lock@clinica.test', password } });
      for (let i = 0; i < LOGIN_LOCKOUT.maxFailures; i++) expect((await login('errada', `${tenant.host}:${2000 + i}`)).statusCode).toBe(401);
      const locked = await login(user.password!);
      expect(locked.statusCode).toBe(429);
      expect(locked.json().error.code).toBe('ACCOUNT_LOCKED');
      expect(locked.json().error.details.retryAfterSeconds).toBeGreaterThan(0);
      const lockAudit = await t.db.select().from(auditLogs).where(and(eq(auditLogs.action, 'auth.login_locked'), eq(auditLogs.entityId, user.id)));
      expect(lockAudit).toHaveLength(1);

      // The window passes → the right password works again (and forgives older failures).
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(Date.now() + LOGIN_LOCKOUT.windowMs + 1000));
      try {
        expect((await login(user.password!)).statusCode).toBe(200);
        expect((await login('errada')).statusCode).toBe(401);
      } finally {
        vi.useRealTimers();
      }

      // Unknown e-mails lock the same way (no account enumeration through the lockout).
      const ghost = (password: string) =>
        t.app.inject({ method: 'POST', url: '/api/auth/login', headers: { host: tenant.host, ...XRW }, payload: { email: 'ninguem@clinica.test', password } });
      for (let i = 0; i < LOGIN_LOCKOUT.maxFailures; i++) expect((await ghost('x')).statusCode).toBe(401);
      expect((await ghost('x')).json().error.code).toBe('ACCOUNT_LOCKED');
    } finally {
      await t.close();
    }
  });

  it('locks a platform account independently of the Host header', async () => {
    const t = await buildTestApp({ rateLimit: false });
    try {
      const admin = await t.factory.platformAdmin();
      const login = (password: string, i: number) =>
        t.app.inject({ method: 'POST', url: '/api/platform/auth/login', headers: { host: `r${i}.attacker.test`, ...XRW }, payload: { email: admin.email, password } });
      for (let i = 0; i < LOGIN_LOCKOUT.maxFailures; i++) expect((await login('errada', i)).statusCode).toBe(401);
      const res = await login(admin.password, 99);
      expect(res.statusCode).toBe(429);
      expect(res.json().error.code).toBe('ACCOUNT_LOCKED');
    } finally {
      await t.close();
    }
  });
});

describe('tenancy cache across processes (MV-6)', () => {
  it('drops the Host → tenant cache when another process announces a change (seed --reset)', async () => {
    const t = await buildTestApp();
    try {
      const old = await t.factory.tenant({ domains: ['recriada.test'] });
      const first = await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: 'recriada.test' } });
      expect(first.json().tenant.id).toBe(old.id);
      // "Another process" recreates the tenant with the same domain, bypassing this app's resolver.
      await t.db.delete(tenants).where(eq(tenants.id, old.id));
      const [fresh] = await t.db.insert(tenants).values({ slug: 'recriada', name: 'Recriada' }).returning();
      await t.db.execute(`insert into tenant_domains (tenant_id, domain, is_primary) values ('${fresh!.id}', 'recriada.test', true)`);
      await broadcastTenancyChange(t.db);
      await vi.waitFor(
        async () => {
          const res = await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: 'recriada.test' } });
          expect(res.json().tenant.id).toBe(fresh!.id);
        },
        { timeout: 5000, interval: 100 },
      );
    } finally {
      await t.close();
    }
  });
});

describe('demo seed policy (OPS-2)', () => {
  it('runs freely outside production with the public demo password', () => {
    expect(demoSeedPolicy({ isProduction: false }, { reset: true, vars: {} })).toEqual({ allowed: true, password: 'demo1234', localDomains: true });
  });

  it('refuses in production unless ALLOW_PRODUCTION_SEED=true, then uses a random password and no localhost domains', () => {
    const refused = demoSeedPolicy({ isProduction: true }, { reset: false, vars: {} });
    expect(refused.allowed).toBe(false);
    expect(refused.reason).toContain('ALLOW_PRODUCTION_SEED=true');
    const reset = demoSeedPolicy({ isProduction: true }, { reset: true, vars: { ALLOW_PRODUCTION_SEED: 'true' } });
    expect(reset.allowed).toBe(false);
    expect(reset.reason).toContain('ALLOW_PRODUCTION_RESET=true');
    const ok = demoSeedPolicy({ isProduction: true }, { reset: false, vars: { ALLOW_PRODUCTION_SEED: 'true' }, randomPassword: () => 'aleatoria-123' });
    expect(ok).toEqual({ allowed: true, password: 'aleatoria-123', localDomains: false });
    const real = demoSeedPolicy({ isProduction: true }, { reset: false, vars: { ALLOW_PRODUCTION_SEED: 'true' } });
    expect(real.password).not.toBe('demo1234');
    expect(real.password.length).toBeGreaterThanOrEqual(12);
  });
});
