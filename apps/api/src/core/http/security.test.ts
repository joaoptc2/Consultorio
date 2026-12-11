import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { defineModule } from '../modules/types.js';
import { TenantResolver } from '../tenancy/resolver.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';

const echoModule = defineModule({
  key: 'chat',
  settingsSchema: z.object({}).default({}),
  routes: async (app) => {
    app.post('/echo', { schema: { body: z.object({ text: z.string().min(2) }) } }, async (req) => ({ text: req.body.text }));
  },
  publicRoutes: async (app) => {
    app.post('/webhook', async (req) => ({ received: true, tenant: req.tenantOrNull?.id ?? null }));
  },
});

describe('HTTP security: CSRF, tenancy, error format', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ modules: [echoModule] });
  });
  afterAll(async () => {
    await t.close();
  });

  it('GET /api/health answers without a tenant', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/health', headers: { host: 'nobody.test' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true });
  });

  it('rejects mutations without X-Requested-With (CSRF)', async () => {
    const tenant = await t.factory.tenant();
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { host: tenant.host },
      payload: { email: 'a@b.test', password: 'x' },
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('CSRF_REJECTED');
  });

  it('rejects mutations without X-Requested-With even when the path is percent-encoded', async () => {
    const tenant = await t.factory.tenant();
    const staff = await t.factory.staff(tenant);
    const { 'x-requested-with': _csrf, ...noCsrf } = await t.login(staff);
    for (const url of ['/%61pi/auth/logout', '/%61%70%69/auth/logout', '/api/auth/logout']) {
      const res = await t.app.inject({ method: 'POST', url, headers: noCsrf });
      expect(res.statusCode, url).toBe(403);
      expect(res.json().error.code, url).toBe('CSRF_REJECTED');
    }
    // Checks see the path exactly as the router does: an encoded public route is still the public route.
    const res = await t.app.inject({ method: 'POST', url: '/api/m/chat/%70ublic/webhook', headers: { host: 'unknown.test' }, payload: {} });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ received: true, tenant: null });
  });

  it('exempts module public routes from CSRF and tenant resolution', async () => {
    const res = await t.app.inject({ method: 'POST', url: '/api/m/chat/public/webhook', headers: { host: 'unknown.test' }, payload: {} });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ received: true, tenant: null });
  });

  it('returns 404 TENANT_NOT_FOUND for unknown hosts', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: 'nope.example.com' } });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'TENANT_NOT_FOUND', message: expect.any(String) } });
  });

  it('resolves the tenant by Host ignoring port and case', async () => {
    const tenant = await t.factory.tenant({ domains: ['app.clinica-x.com.br'] });
    const res = await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: 'APP.Clinica-X.com.br:8443' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().tenant.id).toBe(tenant.id);
  });

  it('returns 403 TENANT_SUSPENDED for suspended tenants', async () => {
    const tenant = await t.factory.tenant({ status: 'suspended' });
    const res = await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: tenant.host } });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('TENANT_SUSPENDED');
  });

  it('rejects an access token issued for another tenant', async () => {
    const a = await t.factory.tenant();
    const b = await t.factory.tenant();
    const staffA = await t.factory.staff(a);
    const headers = await t.login(staffA);
    const own = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers });
    expect(own.statusCode).toBe(200);
    const cross = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { ...headers, host: b.host } });
    expect(cross.statusCode).toBe(401);
    expect(cross.json().error.code).toBe('UNAUTHENTICATED');
  });

  it('formats validation errors with pt-BR details', async () => {
    const tenant = await t.factory.tenant({ modules: ['chat'] });
    const staff = await t.factory.staff(tenant);
    const res = await t.app.inject({ method: 'POST', url: '/api/m/chat/echo', headers: await t.login(staff), payload: { text: 'a' } });
    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.error.code).toBe('VALIDATION_ERROR');
    expect(body.error.details[0].path).toBe('body.text');
    expect(typeof body.error.details[0].message).toBe('string');
  });

  it('answers unknown API routes with the JSON error shape', async () => {
    const tenant = await t.factory.tenant();
    const res = await t.app.inject({ method: 'GET', url: '/api/does-not-exist', headers: { host: tenant.host } });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NOT_FOUND');
  });

  it('sends security headers with a CSP that allows Google Fonts and nonce scripts only', async () => {
    const res = await t.app.inject({ method: 'GET', url: '/api/health' });
    const csp = String(res.headers['content-security-policy']);
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain('https://fonts.googleapis.com');
    expect(csp).toContain('https://fonts.gstatic.com');
    expect(csp).toMatch(/script-src 'self' 'nonce-[A-Za-z0-9+/=]+'/);
    expect(csp).toContain("frame-ancestors 'none'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });
});

describe('tenancy options', () => {
  it('falls back to DEFAULT_TENANT_SLUG when the host matches no domain', async () => {
    const t = await buildTestApp({ env: { DEFAULT_TENANT_SLUG: 'padrao' } });
    try {
      const tenant = await t.factory.tenant({ slug: 'padrao', domains: [] });
      const res = await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: '192.168.0.10:3000' } });
      expect(res.statusCode).toBe(200);
      expect(res.json().tenant.id).toBe(tenant.id);
    } finally {
      await t.close();
    }
  });

  it('restricts /api/platform/* to PLATFORM_HOST when configured', async () => {
    const t = await buildTestApp({ env: { PLATFORM_HOST: 'ops.plataforma.test' } });
    try {
      const admin = await t.factory.platformAdmin();
      const headers = await t.loginPlatform(admin);
      const wrongHost = await t.app.inject({ method: 'GET', url: '/api/platform/auth/me', headers: { ...headers, host: 'clinica.test' } });
      expect(wrongHost.statusCode).toBe(404);
      const encoded = await t.app.inject({ method: 'GET', url: '/api/%70latform/auth/me', headers: { ...headers, host: 'clinica.test' } });
      expect(encoded.statusCode).toBe(404);
      const ok = await t.app.inject({ method: 'GET', url: '/api/platform/auth/me', headers: { ...headers, host: 'ops.plataforma.test' } });
      expect(ok.statusCode).toBe(200);
      expect(ok.json().admin.id).toBe(admin.id);
    } finally {
      await t.close();
    }
  });

  it('never builds invite or reset links on a host that is not a domain of the clinic', async () => {
    const t = await buildTestApp({ env: { DEFAULT_TENANT_SLUG: 'padrao' } });
    try {
      const tenant = await t.factory.tenant({ slug: 'padrao', domains: ['app.clinica-padrao.test'] });
      const staff = await t.factory.staff(tenant);
      // Never activated (an active account gets a recovery link instead — SEC-4).
      const patient = await t.factory.patient(tenant, { email: 'paciente@padrao.test', password: null, status: 'invited' });
      // "evil.test" matches no domain and falls back to the default clinic (DEFAULT_TENANT_SLUG).
      const headers = { ...(await t.login(staff)), host: 'evil.test' };
      const invite = await t.app.inject({ method: 'POST', url: `/api/patients/${patient.id}/invite`, headers });
      expect(invite.statusCode).toBe(200);
      expect(invite.json().inviteUrl).toMatch(/^http:\/\/app\.clinica-padrao\.test\/convite\//);

      // Same through X-Forwarded-Host (trustProxy).
      const viaProxy = await t.app.inject({
        method: 'POST',
        url: `/api/patients/${patient.id}/invite`,
        headers: { ...headers, host: 'app.clinica-padrao.test', 'x-forwarded-host': 'evil.test' },
      });
      expect(viaProxy.json().inviteUrl).toMatch(/^http:\/\/app\.clinica-padrao\.test\/convite\//);

      // A registered domain of the clinic is kept as-is (port included).
      const own = await t.app.inject({ method: 'POST', url: `/api/patients/${patient.id}/invite`, headers: { ...headers, host: 'app.clinica-padrao.test:5173' } });
      expect(own.json().inviteUrl).toMatch(/^http:\/\/app\.clinica-padrao\.test:5173\/convite\//);

      // Password reset e-mail.
      await t.factory.user(tenant, { role: 'patient', email: 'ativa@padrao.test' });
      const forgot = await t.app.inject({ method: 'POST', url: '/api/auth/forgot-password', headers: { ...t.anon({ host: 'evil.test' }) }, payload: { email: 'ativa@padrao.test' } });
      expect(forgot.statusCode).toBe(200);
      const sent = t.mail.sent.at(-1);
      expect(sent?.text).toContain('http://app.clinica-padrao.test/redefinir-senha/');
      expect(sent?.text).not.toContain('evil.test');
    } finally {
      await t.close();
    }
  });

  it('keeps the Host → tenant cache bounded (random hosts cannot grow memory forever)', async () => {
    const t = await buildTestApp();
    try {
      const resolver = new TenantResolver(t.db, { maxCachedHosts: 3 });
      for (const host of ['a.test', 'b.test', 'c.test', 'd.test', 'e.test']) await resolver.resolve(host);
      expect(resolver.cacheSize).toBeLessThanOrEqual(3);
    } finally {
      await t.close();
    }
  });
});
