import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLogs, patientProfiles, sessions, userTokens, users } from '../db/schema.js';
import { DEFAULT_TEST_PASSWORD, type TestApp, buildTestApp, cookieHeader, cookiesFrom } from '../../test/helpers.js';

const XRW = { 'x-requested-with': 'jornada' };

describe('auth', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  async function login(host: string, email: string, password: string) {
    return t.app.inject({ method: 'POST', url: '/api/auth/login', headers: { host, ...XRW }, payload: { email, password } });
  }

  it('logs in, sets httpOnly cookies and returns user + permissions', async () => {
    const tenant = await t.factory.tenant();
    const staff = await t.factory.staff(tenant, { email: 'Ana@Clinica.test', name: 'Ana Ribeiro' });
    const res = await login(tenant.host, 'ana@clinica.test', DEFAULT_TEST_PASSWORD);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.user).toMatchObject({ id: staff.id, role: 'staff', name: 'Ana Ribeiro', tenantId: tenant.id });
    expect(body.permissions).toContain('patients.read');
    expect(body.permissions).not.toContain('staff.write');
    expect(body.tenant).toMatchObject({ id: tenant.id, slug: tenant.slug });

    const setCookie = ([] as string[]).concat(res.headers['set-cookie'] as string[]);
    const at = setCookie.find((c) => c.startsWith('jr_at='))!;
    const rt = setCookie.find((c) => c.startsWith('jr_rt='))!;
    expect(at).toMatch(/HttpOnly/i);
    expect(at).toMatch(/SameSite=Lax/i);
    expect(at).toMatch(/Path=\//);
    expect(rt).toMatch(/Path=\/api\/auth/);
    expect(rt).toMatch(/HttpOnly/i);
    // JS-readable "session may exist" flag (no secret): lets the web skip /me when anonymous.
    const hint = setCookie.find((c) => c.startsWith('jr_s='))!;
    expect(hint).toMatch(/^jr_s=1;/);
    expect(hint).not.toMatch(/HttpOnly/i);
    expect(hint).toMatch(/Path=\/;/);

    const me = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { host: tenant.host, cookie: cookieHeader(cookiesFrom(res)) } });
    expect(me.statusCode).toBe(200);
    expect(me.json().user.id).toBe(staff.id);

    const [audit] = await t.db.select().from(auditLogs).where(and(eq(auditLogs.action, 'auth.login'), eq(auditLogs.actorId, staff.id)));
    expect(audit).toBeDefined();
    const [row] = await t.db.select({ lastLoginAt: users.lastLoginAt }).from(users).where(eq(users.id, staff.id));
    expect(row!.lastLoginAt).toBeInstanceOf(Date);
  });

  it('rejects a wrong password or unknown e-mail with the same error', async () => {
    const tenant = await t.factory.tenant();
    await t.factory.staff(tenant, { email: 'bia@clinica.test' });
    const wrong = await login(tenant.host, 'bia@clinica.test', 'senha-errada');
    const unknown = await login(tenant.host, 'ninguem@clinica.test', 'senha-errada');
    expect(wrong.statusCode).toBe(401);
    expect(unknown.statusCode).toBe(401);
    expect(wrong.json().error.code).toBe('INVALID_CREDENTIALS');
    expect(unknown.json().error).toEqual(wrong.json().error);
    const failures = await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'auth.login_failed'));
    expect(failures).toHaveLength(2);
  });

  it('does not let a user log into another tenant', async () => {
    const a = await t.factory.tenant();
    const b = await t.factory.tenant();
    await t.factory.staff(a, { email: 'unica@clinica.test' });
    const res = await login(b.host, 'unica@clinica.test', DEFAULT_TEST_PASSWORD);
    expect(res.statusCode).toBe(401);
  });

  it('blocks disabled and invited accounts', async () => {
    const tenant = await t.factory.tenant();
    await t.factory.staff(tenant, { email: 'off@clinica.test', status: 'disabled' });
    await t.factory.patient(tenant, { email: 'convidada@clinica.test', password: null });
    const disabled = await login(tenant.host, 'off@clinica.test', DEFAULT_TEST_PASSWORD);
    expect(disabled.statusCode).toBe(403);
    expect(disabled.json().error.code).toBe('ACCOUNT_DISABLED');
    const invited = await login(tenant.host, 'convidada@clinica.test', 'qualquer-coisa');
    expect(invited.statusCode).toBe(401);
  });

  it('rejects access after the user is disabled (fresh check on every request)', async () => {
    const tenant = await t.factory.tenant();
    const staff = await t.factory.staff(tenant);
    const headers = await t.login(staff);
    await t.db.update(users).set({ status: 'disabled' }).where(eq(users.id, staff.id));
    const res = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers });
    expect(res.statusCode).toBe(401);
  });

  it('rotates refresh tokens, tolerates a parallel refresh and detects reuse', async () => {
    const tenant = await t.factory.tenant();
    const staff = await t.factory.staff(tenant, { email: 'rot@clinica.test' });
    const first = cookiesFrom(await login(tenant.host, 'rot@clinica.test', DEFAULT_TEST_PASSWORD));
    const rt1 = first.jr_rt!;

    const r1 = await t.app.inject({ method: 'POST', url: '/api/auth/refresh', headers: { host: tenant.host, ...XRW, cookie: `jr_rt=${rt1}` } });
    expect(r1.statusCode).toBe(200);
    const c1 = cookiesFrom(r1);
    expect(c1.jr_at).toBeTruthy();
    expect(c1.jr_rt).toBeTruthy();
    expect(c1.jr_rt).not.toBe(rt1);

    // Parallel tab presenting the just-rotated token inside the grace window: access token only.
    const parallel = await t.app.inject({ method: 'POST', url: '/api/auth/refresh', headers: { host: tenant.host, ...XRW, cookie: `jr_rt=${rt1}` } });
    expect(parallel.statusCode).toBe(200);
    const cp = cookiesFrom(parallel);
    expect(cp.jr_at).toBeTruthy();
    expect(cp.jr_rt).toBeUndefined();

    // Replay after the grace window → session revoked (theft detection).
    await t.db.update(sessions).set({ rotatedAt: new Date(Date.now() - 5 * 60_000) }).where(eq(sessions.userId, staff.id));
    const replay = await t.app.inject({ method: 'POST', url: '/api/auth/refresh', headers: { host: tenant.host, ...XRW, cookie: `jr_rt=${rt1}` } });
    expect(replay.statusCode).toBe(401);
    const afterTheft = await t.app.inject({ method: 'POST', url: '/api/auth/refresh', headers: { host: tenant.host, ...XRW, cookie: `jr_rt=${c1.jr_rt}` } });
    expect(afterTheft.statusCode).toBe(401);
    const me = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { host: tenant.host, cookie: `jr_at=${c1.jr_at}` } });
    expect(me.statusCode).toBe(401);
  });

  it('refresh fails without a token and for another tenant', async () => {
    const a = await t.factory.tenant();
    const b = await t.factory.tenant();
    await t.factory.staff(a, { email: 'x@clinica.test' });
    const rt = cookiesFrom(await login(a.host, 'x@clinica.test', DEFAULT_TEST_PASSWORD)).jr_rt!;
    const none = await t.app.inject({ method: 'POST', url: '/api/auth/refresh', headers: { host: a.host, ...XRW } });
    expect(none.statusCode).toBe(401);
    const cross = await t.app.inject({ method: 'POST', url: '/api/auth/refresh', headers: { host: b.host, ...XRW, cookie: `jr_rt=${rt}` } });
    expect(cross.statusCode).toBe(401);
  });

  it('logout revokes the session and clears cookies', async () => {
    const tenant = await t.factory.tenant();
    const staff = await t.factory.staff(tenant);
    const headers = await t.login(staff);
    const res = await t.app.inject({ method: 'POST', url: '/api/auth/logout', headers });
    expect(res.statusCode).toBe(200);
    const cleared = ([] as string[]).concat(res.headers['set-cookie'] as string[]);
    expect(cleared.some((c) => c.startsWith('jr_at=;'))).toBe(true);
    expect(cleared.some((c) => c.startsWith('jr_rt=;'))).toBe(true);
    expect(cleared.some((c) => c.startsWith('jr_s=;'))).toBe(true);
    const me = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers });
    expect(me.statusCode).toBe(401);
    const refresh = await t.app.inject({ method: 'POST', url: '/api/auth/refresh', headers });
    expect(refresh.statusCode).toBe(401);
  });

  it('accepts an invite: requires consent for patients, activates and logs in, single use', async () => {
    const tenant = await t.factory.tenant({ theme: { brand: { name: 'Clínica Teste' } } });
    const staff = await t.factory.staff(tenant);
    const patient = await t.factory.patient(tenant, { password: null, name: 'Mariana Costa', phone: '(11) 98888-7777' });
    const inv = await t.app.inject({ method: 'POST', url: `/api/patients/${patient.id}/invite`, headers: await t.login(staff) });
    expect(inv.statusCode).toBe(200);
    const token = inv.json().inviteUrl.split('/convite/')[1] as string;

    const view = await t.app.inject({ method: 'GET', url: `/api/auth/invite/${token}`, headers: { host: tenant.host } });
    expect(view.statusCode).toBe(200);
    expect(view.json()).toMatchObject({ name: 'Mariana Costa', role: 'patient', tenantName: 'Clínica Teste', requiresConsent: true });

    const noConsent = await t.app.inject({
      method: 'POST',
      url: `/api/auth/invite/${token}/accept`,
      headers: { host: tenant.host, ...XRW },
      payload: { password: 'nova-senha-123' },
    });
    expect(noConsent.statusCode).toBe(400);

    const weak = await t.app.inject({
      method: 'POST',
      url: `/api/auth/invite/${token}/accept`,
      headers: { host: tenant.host, ...XRW },
      payload: { password: '123', acceptTerms: true },
    });
    expect(weak.statusCode).toBe(400);
    expect(weak.json().error.code).toBe('VALIDATION_ERROR');

    const ok = await t.app.inject({
      method: 'POST',
      url: `/api/auth/invite/${token}/accept`,
      headers: { host: tenant.host, ...XRW },
      payload: { password: 'nova-senha-123', acceptTerms: true },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user.id).toBe(patient.id);
    expect(cookiesFrom(ok).jr_at).toBeTruthy();
    const [row] = await t.db.select().from(users).where(eq(users.id, patient.id));
    expect(row!.status).toBe('active');
    const [profile] = await t.db.select().from(patientProfiles).where(eq(patientProfiles.userId, patient.id));
    expect(profile!.consentAt).toBeInstanceOf(Date);

    const again = await t.app.inject({
      method: 'POST',
      url: `/api/auth/invite/${token}/accept`,
      headers: { host: tenant.host, ...XRW },
      payload: { password: 'outra-senha-123', acceptTerms: true },
    });
    expect(again.statusCode).toBe(404);
    expect(again.json().error.code).toBe('INVITE_INVALID');

    const loginRes = await login(tenant.host, patient.email, 'nova-senha-123');
    expect(loginRes.statusCode).toBe(200);
  });

  it('rejects expired invites and invites of another tenant', async () => {
    const a = await t.factory.tenant();
    const b = await t.factory.tenant();
    const user = await t.factory.staff(a, { password: null });
    const { token } = await t.core.auth.createUserToken({ tenantId: a.id, userId: user.id, kind: 'invite' });
    const cross = await t.app.inject({ method: 'GET', url: `/api/auth/invite/${token}`, headers: { host: b.host } });
    expect(cross.statusCode).toBe(404);
    await t.db.update(userTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(userTokens.userId, user.id));
    const expired = await t.app.inject({ method: 'GET', url: `/api/auth/invite/${token}`, headers: { host: a.host } });
    expect(expired.statusCode).toBe(410);
    expect(expired.json().error.code).toBe('INVITE_EXPIRED');
  });

  it('a new invite invalidates the previous one', async () => {
    const tenant = await t.factory.tenant();
    const user = await t.factory.staff(tenant, { password: null });
    const first = await t.core.auth.createUserToken({ tenantId: tenant.id, userId: user.id, kind: 'invite' });
    await t.core.auth.createUserToken({ tenantId: tenant.id, userId: user.id, kind: 'invite' });
    const res = await t.app.inject({ method: 'GET', url: `/api/auth/invite/${first.token}`, headers: { host: tenant.host } });
    expect(res.statusCode).toBe(404);
  });

  it('forgot/reset password: e-mails a link, changes the password and revokes sessions', async () => {
    const tenant = await t.factory.tenant({ theme: { brand: { name: 'Clínica Sol' } } });
    const staff = await t.factory.staff(tenant, { email: 'reset@clinica.test', name: 'Rita Souza' });
    const oldHeaders = await t.login(staff);

    const unknown = await t.app.inject({
      method: 'POST',
      url: '/api/auth/forgot-password',
      headers: { host: tenant.host, ...XRW },
      payload: { email: 'nao-existe@clinica.test' },
    });
    expect(unknown.statusCode).toBe(200);
    expect(t.mail.sent).toHaveLength(0);

    const res = await t.app.inject({
      method: 'POST',
      url: '/api/auth/forgot-password',
      headers: { host: tenant.host, ...XRW },
      payload: { email: 'reset@clinica.test' },
    });
    expect(res.statusCode).toBe(200);
    expect(t.mail.sent).toHaveLength(1);
    const mail = t.mail.last()!;
    expect(mail.to).toBe('reset@clinica.test');
    expect(mail.fromName).toBe('Clínica Sol');
    const link = /https?:\/\/[^\s]+\/redefinir-senha\/([A-Za-z0-9_-]+)/.exec(mail.text);
    expect(link).not.toBeNull();
    expect(link![0].startsWith(`http://${tenant.host}/`)).toBe(true);
    const token = link![1]!;

    const view = await t.app.inject({ method: 'GET', url: `/api/auth/reset-password/${token}`, headers: { host: tenant.host } });
    expect(view.statusCode).toBe(200);
    expect(view.json().email).toBe('reset@clinica.test');

    const reset = await t.app.inject({
      method: 'POST',
      url: '/api/auth/reset-password',
      headers: { host: tenant.host, ...XRW },
      payload: { token, password: 'senha-nova-456' },
    });
    expect(reset.statusCode).toBe(200);
    const meOld = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: oldHeaders });
    expect(meOld.statusCode).toBe(401);
    expect((await login(tenant.host, 'reset@clinica.test', DEFAULT_TEST_PASSWORD)).statusCode).toBe(401);
    expect((await login(tenant.host, 'reset@clinica.test', 'senha-nova-456')).statusCode).toBe(200);

    const reuse = await t.app.inject({
      method: 'POST',
      url: '/api/auth/reset-password',
      headers: { host: tenant.host, ...XRW },
      payload: { token, password: 'senha-nova-789' },
    });
    expect(reuse.statusCode).toBe(404);
  });

  it('forgot-password does nothing when SMTP is not configured', async () => {
    const noMail = await buildTestApp({ mailEnabled: false });
    try {
      const tenant = await noMail.factory.tenant();
      await noMail.factory.staff(tenant, { email: 'sem-smtp@clinica.test' });
      const res = await noMail.app.inject({
        method: 'POST',
        url: '/api/auth/forgot-password',
        headers: { host: tenant.host, ...XRW },
        payload: { email: 'sem-smtp@clinica.test' },
      });
      expect(res.statusCode).toBe(200);
      expect(noMail.mail.sent).toHaveLength(0);
      const tokens = await noMail.db.select().from(userTokens);
      expect(tokens).toHaveLength(0);
    } finally {
      await noMail.close();
    }
  });

  it('rate-limits login attempts per IP + e-mail', async () => {
    const tenant = await t.factory.tenant();
    let last = 0;
    for (let i = 0; i < 11; i++) {
      const res = await login(tenant.host, 'brute@clinica.test', 'x');
      last = res.statusCode;
      if (i < 10) expect(res.statusCode).toBe(401);
    }
    expect(last).toBe(429);
    const res = await login(tenant.host, 'brute@clinica.test', 'x');
    expect(res.json().error.code).toBe('RATE_LIMITED');
    // Another e-mail is not affected.
    expect((await login(tenant.host, 'outra@clinica.test', 'x')).statusCode).toBe(401);
  });
});

describe('/api/me', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it('updates the own profile', async () => {
    const tenant = await t.factory.tenant();
    const patient = await t.factory.patient(tenant, { name: 'Carla Mendes' });
    const headers = await t.login(patient);
    const res = await t.app.inject({ method: 'PATCH', url: '/api/me', headers, payload: { name: 'Carla M. Mendes', phone: '(11) 97777-6666' } });
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toMatchObject({ name: 'Carla M. Mendes', phone: '11977776666' });
    expect(res.json().permissions).toEqual(['journey.self', 'chat.self', 'agenda.self', 'whatsapp.self']);
  });

  it('changes the password (current required) and revokes other sessions only', async () => {
    const tenant = await t.factory.tenant();
    const staff = await t.factory.staff(tenant, { email: 'troca@clinica.test' });
    const current = await t.login(staff);
    const other = await t.login(staff);
    const wrong = await t.app.inject({
      method: 'POST',
      url: '/api/me/password',
      headers: current,
      payload: { currentPassword: 'errada', newPassword: 'nova-senha-999' },
    });
    expect(wrong.statusCode).toBe(400);
    expect(wrong.json().error.code).toBe('INVALID_PASSWORD');
    const ok = await t.app.inject({
      method: 'POST',
      url: '/api/me/password',
      headers: current,
      payload: { currentPassword: DEFAULT_TEST_PASSWORD, newPassword: 'nova-senha-999' },
    });
    expect(ok.statusCode).toBe(200);
    expect((await t.app.inject({ method: 'GET', url: '/api/me', headers: current })).statusCode).toBe(200);
    expect((await t.app.inject({ method: 'GET', url: '/api/me', headers: other })).statusCode).toBe(401);
  });

  it('requires a session', async () => {
    const tenant = await t.factory.tenant();
    const res = await t.app.inject({ method: 'GET', url: '/api/me', headers: { host: tenant.host } });
    expect(res.statusCode).toBe(401);
  });
});

describe('platform admin auth', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp();
  });
  afterAll(async () => {
    await t.close();
  });

  it('logs in with jr_pat/jr_prt cookies, refreshes and logs out', async () => {
    const admin = await t.factory.platformAdmin({ email: 'ops@plataforma.test' });
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/platform/auth/login',
      headers: { host: 'qualquer.test', ...XRW },
      payload: { email: 'ops@plataforma.test', password: DEFAULT_TEST_PASSWORD },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().admin.id).toBe(admin.id);
    const c = cookiesFrom(res);
    expect(c.jr_pat).toBeTruthy();
    expect(c.jr_prt).toBeTruthy();
    const setCookie = ([] as string[]).concat(res.headers['set-cookie'] as string[]);
    expect(setCookie.find((x) => x.startsWith('jr_prt='))).toMatch(/Path=\/api\/platform\/auth/);
    expect(setCookie.find((x) => x.startsWith('jr_ps='))).toMatch(/^jr_ps=1;.*Path=\//);

    const me = await t.app.inject({ method: 'GET', url: '/api/platform/auth/me', headers: { cookie: `jr_pat=${c.jr_pat}` } });
    expect(me.statusCode).toBe(200);

    const refresh = await t.app.inject({ method: 'POST', url: '/api/platform/auth/refresh', headers: { ...XRW, cookie: `jr_prt=${c.jr_prt}` } });
    expect(refresh.statusCode).toBe(200);
    expect(cookiesFrom(refresh).jr_prt).not.toBe(c.jr_prt);

    const logout = await t.app.inject({ method: 'POST', url: '/api/platform/auth/logout', headers: { ...XRW, cookie: `jr_pat=${c.jr_pat}` } });
    expect(logout.statusCode).toBe(200);
    const after = await t.app.inject({ method: 'GET', url: '/api/platform/auth/me', headers: { cookie: `jr_pat=${c.jr_pat}` } });
    expect(after.statusCode).toBe(401);
  });

  it('tenant and platform tokens are not interchangeable', async () => {
    const tenant = await t.factory.tenant();
    const staff = await t.factory.admin(tenant);
    const tenantHeaders = await t.login(staff);
    const tenantAt = /jr_at=([^;]+)/.exec(tenantHeaders.cookie!)![1]!;
    const asPlatform = await t.app.inject({ method: 'GET', url: '/api/platform/auth/me', headers: { cookie: `jr_pat=${tenantAt}` } });
    expect(asPlatform.statusCode).toBe(401);

    const admin = await t.factory.platformAdmin();
    const platformHeaders = await t.loginPlatform(admin);
    const pat = /jr_pat=([^;]+)/.exec(platformHeaders.cookie!)![1]!;
    const asTenant = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { host: tenant.host, cookie: `jr_at=${pat}` } });
    expect(asTenant.statusCode).toBe(401);
  });

  it('rejects wrong platform credentials', async () => {
    await t.factory.platformAdmin({ email: 'ops2@plataforma.test' });
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/platform/auth/login',
      headers: XRW,
      payload: { email: 'ops2@plataforma.test', password: 'errada' },
    });
    expect(res.statusCode).toBe(401);
  });
});
