import { and, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { auditLogs, tenantAssets, users } from '../db/schema.js';
import { defineModule } from '../modules/types.js';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { multipart } from '../../test/multipart.js';

const journeyT = defineModule({
  key: 'journey',
  settingsSchema: z
    .object({
      welcomeTitle: z.string().max(80).default('Sua jornada'),
      internalCode: z.string().default('J-1'),
    })
    .prefault({}),
  clinicEditableSettings: ['welcomeTitle'],
  async routes(app) {
    app.get('/ping', async () => ({ ok: true }));
  },
});

const chatT = defineModule({
  key: 'chat',
  dependsOn: ['journey'],
  settingsSchema: z.object({ teamName: z.string().min(2).default('Equipe') }).prefault({}),
  async routes(app) {
    app.get('/ping', async () => ({ ok: true }));
  },
});

async function png(size: number, color = '#3366AA', height = size): Promise<Buffer> {
  return sharp({ create: { width: size, height, channels: 4, background: color } }).png().toBuffer();
}

describe('platform API', () => {
  let t: TestApp;
  let ops: Record<string, string>;

  beforeAll(async () => {
    t = await buildTestApp({ modules: [journeyT, chatT], rateLimit: false });
  });
  afterAll(async () => {
    await t.close();
  });

  async function opsHeaders(): Promise<Record<string, string>> {
    const admin = await t.factory.platformAdmin();
    ops = await t.loginPlatform(admin);
    return { ...ops, host: 'painel.test' };
  }

  // ---------------------------------------------------------------- auth

  it('requires a platform session (tenant sessions are rejected)', async () => {
    const tenant = await t.factory.tenant();
    const admin = await t.factory.admin(tenant);
    const anon = await t.app.inject({ method: 'GET', url: '/api/platform/tenants', headers: { host: tenant.host } });
    expect(anon.statusCode).toBe(401);
    const asClinicAdmin = await t.app.inject({ method: 'GET', url: '/api/platform/tenants', headers: await t.login(admin) });
    expect(asClinicAdmin.statusCode).toBe(401);
    const headers = await opsHeaders();
    const ok = await t.app.inject({ method: 'GET', url: '/api/platform/tenants', headers });
    expect(ok.statusCode).toBe(200);
    // CSRF header is required on mutations.
    const { 'x-requested-with': _x, ...noCsrf } = headers;
    const csrf = await t.app.inject({ method: 'POST', url: '/api/platform/tenants', headers: noCsrf, payload: { slug: 'abc', name: 'Abc' } });
    expect(csrf.statusCode).toBe(403);
  });

  // ---------------------------------------------------------------- tenants

  it('creates a clinic with domains, modules and an invited clinic admin', async () => {
    const headers = await opsHeaders();
    const res = await t.app.inject({
      method: 'POST',
      url: '/api/platform/tenants',
      headers,
      payload: {
        slug: 'bela-forma',
        name: 'Clínica Bela Forma',
        primaryDomain: 'App.BelaForma.Test',
        domains: ['belaforma.test'],
        modules: ['journey', 'chat'],
        admin: { name: 'Ana Gestora', email: 'Ana@BelaForma.test', phone: '11999990000' },
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.tenant).toMatchObject({
      slug: 'bela-forma',
      name: 'Clínica Bela Forma',
      status: 'active',
      primaryDomain: 'app.belaforma.test',
      enabledModules: ['journey', 'chat'],
      counts: { patients: 0, staff: 1 },
    });
    expect(body.tenant.domains.map((d: { domain: string }) => d.domain)).toEqual(['app.belaforma.test', 'belaforma.test']);
    expect(body.tenant.theme.brand.name).toBe('Clínica Bela Forma');
    expect(body.tenant.clinicAdmins).toHaveLength(1);
    expect(body.tenant.clinicAdmins[0]).toMatchObject({ name: 'Ana Gestora', email: 'ana@belaforma.test', status: 'invited' });
    expect(body.adminInvite.inviteUrl).toMatch(/^http:\/\/app\.belaforma\.test(:\d+)?\/convite\/[\w-]+$/);
    expect(body.adminInvite.whatsappUrl).toMatch(/^https:\/\/wa\.me\/5511999990000\?text=/);
    expect(body.adminInvite.emailed).toBe(true);

    const mail = t.mail.last()!;
    expect(mail.to).toBe('ana@belaforma.test');
    expect(mail.fromName).toBe('Clínica Bela Forma');
    expect(mail.text).toContain(body.adminInvite.inviteUrl);
    expect(mail.html).toContain('Criar minha senha');

    // The invite works on the new clinic's domain.
    const token = body.adminInvite.inviteUrl.split('/convite/')[1];
    const invite = await t.app.inject({ method: 'GET', url: `/api/auth/invite/${token}`, headers: { host: 'belaforma.test' } });
    expect(invite.statusCode).toBe(200);

    const bootstrap = await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: 'app.belaforma.test' } });
    expect(bootstrap.statusCode).toBe(200);
    expect(bootstrap.json().tenant.slug).toBe('bela-forma');
    expect(bootstrap.json().modules.map((m: { key: string }) => m.key)).toEqual(['journey', 'chat']);

    const audit = await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'platform.tenant.create'));
    expect(audit).toHaveLength(1);
    expect(audit[0]!.actorType).toBe('platform_admin');
  });

  it('validates slug, domains, module dependencies and admin requirements', async () => {
    const headers = await opsHeaders();
    const existing = await t.factory.tenant({ slug: 'existente', domains: ['existente.test'] });
    const create = (payload: Record<string, unknown>) => t.app.inject({ method: 'POST', url: '/api/platform/tenants', headers, payload });

    const slug = await create({ slug: existing.slug, name: 'Outra' });
    expect(slug.statusCode).toBe(409);
    expect(slug.json().error.code).toBe('SLUG_TAKEN');

    const domain = await create({ slug: 'nova-a', name: 'Nova A', domains: ['EXISTENTE.test'] });
    expect(domain.statusCode).toBe(409);
    expect(domain.json().error.code).toBe('DOMAIN_TAKEN');

    const deps = await create({ slug: 'nova-b', name: 'Nova B', domains: ['nova-b.test'], modules: ['chat'] });
    expect(deps.statusCode).toBe(409);
    expect(deps.json().error.code).toBe('MODULE_DEPENDENCY');

    const noDomain = await create({ slug: 'nova-c', name: 'Nova C', admin: { name: 'Admin', email: 'a@c.test' } });
    expect(noDomain.statusCode).toBe(400);

    const badSlug = await create({ slug: 'Com Espaço', name: 'X' });
    expect(badSlug.statusCode).toBe(400);
    expect(badSlug.json().error.code).toBe('VALIDATION_ERROR');

    // Nothing was written by the failed attempts.
    const list = await t.app.inject({ method: 'GET', url: '/api/platform/tenants', headers });
    expect(list.json().items.map((i: { slug: string }) => i.slug)).toEqual(['existente']);
  });

  it('lists (with search and counts), reads and updates clinics; suspension takes effect immediately', async () => {
    const headers = await opsHeaders();
    const a = await t.factory.tenant({ slug: 'alfa', name: 'Clínica Alfa', modules: ['journey'] });
    const b = await t.factory.tenant({ slug: 'beta', name: 'Clínica Beta' });
    await t.factory.patient(a);
    await t.factory.patient(a);
    await t.factory.staff(a);
    await t.factory.patient(a, { status: 'disabled' });

    const list = await t.app.inject({ method: 'GET', url: '/api/platform/tenants', headers });
    expect(list.statusCode).toBe(200);
    const alfa = list.json().items.find((i: { slug: string }) => i.slug === 'alfa');
    expect(alfa).toMatchObject({ counts: { patients: 2, staff: 1 }, enabledModules: ['journey'], primaryDomain: a.host });
    expect(alfa.domains).toEqual([{ id: expect.any(String), domain: a.host, isPrimary: true }]);

    const search = await t.app.inject({ method: 'GET', url: '/api/platform/tenants?q=bet', headers });
    expect(search.json().items.map((i: { slug: string }) => i.slug)).toEqual(['beta']);
    const byDomain = await t.app.inject({ method: 'GET', url: `/api/platform/tenants?q=${encodeURIComponent(a.host)}`, headers });
    expect(byDomain.json().items.map((i: { slug: string }) => i.slug)).toEqual(['alfa']);

    const detail = await t.app.inject({ method: 'GET', url: `/api/platform/tenants/${b.id}`, headers });
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({ id: b.id, slug: 'beta', modules: expect.any(Array), assets: [], clinicAdmins: [] });
    const missing = await t.app.inject({ method: 'GET', url: '/api/platform/tenants/00000000-0000-4000-8000-000000000000', headers });
    expect(missing.statusCode).toBe(404);

    // Warm the tenancy cache, then suspend.
    expect((await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: b.host } })).statusCode).toBe(200);
    const suspend = await t.app.inject({ method: 'PATCH', url: `/api/platform/tenants/${b.id}`, headers, payload: { status: 'suspended', name: 'Clínica Beta 2' } });
    expect(suspend.statusCode).toBe(200);
    expect(suspend.json()).toMatchObject({ status: 'suspended', name: 'Clínica Beta 2' });
    const blocked = await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: b.host } });
    expect(blocked.statusCode).toBe(403);
    expect(blocked.json().error.code).toBe('TENANT_SUSPENDED');
    await t.app.inject({ method: 'PATCH', url: `/api/platform/tenants/${b.id}`, headers, payload: { status: 'active' } });
    expect((await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: b.host } })).statusCode).toBe(200);

    const filtered = await t.app.inject({ method: 'GET', url: '/api/platform/tenants?status=suspended', headers });
    expect(filtered.json().items).toEqual([]);
  });

  // ---------------------------------------------------------------- domains

  it('adds (normalized), sets primary and removes domains, invalidating the tenancy cache', async () => {
    const headers = await opsHeaders();
    const tenant = await t.factory.tenant({ slug: 'dominios', domains: ['dominios.test'] });
    const other = await t.factory.tenant({ domains: ['ocupado.test'] });
    void other;

    // Cached miss first.
    expect((await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: 'novo.dominios.test' } })).statusCode).toBe(404);

    const add = await t.app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenant.id}/domains`,
      headers,
      payload: { domain: ' Novo.Dominios.TEST. ' },
    });
    expect(add.statusCode).toBe(201);
    expect(add.json().items.map((d: { domain: string; isPrimary: boolean }) => [d.domain, d.isPrimary])).toEqual([
      ['dominios.test', true],
      ['novo.dominios.test', false],
    ]);
    const now = await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: 'novo.dominios.test' } });
    expect(now.statusCode).toBe(200);
    expect(now.json().tenant.slug).toBe('dominios');

    const withScheme = await t.app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenant.id}/domains`,
      headers,
      payload: { domain: 'https://x.dominios.test/caminho' },
    });
    expect(withScheme.statusCode).toBe(400);

    const dup = await t.app.inject({ method: 'POST', url: `/api/platform/tenants/${tenant.id}/domains`, headers, payload: { domain: 'ocupado.test' } });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe('DOMAIN_TAKEN');
    const own = await t.app.inject({ method: 'POST', url: `/api/platform/tenants/${tenant.id}/domains`, headers, payload: { domain: 'dominios.test' } });
    expect(own.statusCode).toBe(409);

    const added = add.json().items.find((d: { domain: string }) => d.domain === 'novo.dominios.test');
    const primary = await t.app.inject({ method: 'POST', url: `/api/platform/tenants/${tenant.id}/domains/${added.id}/primary`, headers });
    expect(primary.statusCode).toBe(200);
    expect(primary.json().items[0]).toMatchObject({ domain: 'novo.dominios.test', isPrimary: true });
    expect(primary.json().items.filter((d: { isPrimary: boolean }) => d.isPrimary)).toHaveLength(1);

    // Removing the primary promotes another domain.
    const removed = await t.app.inject({ method: 'DELETE', url: `/api/platform/tenants/${tenant.id}/domains/${added.id}`, headers });
    expect(removed.statusCode).toBe(200);
    expect(removed.json().items).toEqual([{ id: expect.any(String), domain: 'dominios.test', isPrimary: true }]);
    expect((await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: 'novo.dominios.test' } })).statusCode).toBe(404);

    const unknown = await t.app.inject({ method: 'DELETE', url: `/api/platform/tenants/${tenant.id}/domains/${added.id}`, headers });
    expect(unknown.statusCode).toBe(404);
  });

  // ---------------------------------------------------------------- theme

  it('validates and stores the full theme (bootstrap reflects it, audited)', async () => {
    const headers = await opsHeaders();
    const tenant = await t.factory.tenant();
    const current = await t.app.inject({ method: 'GET', url: `/api/platform/tenants/${tenant.id}/theme`, headers });
    expect(current.statusCode).toBe(200);
    const theme = current.json().theme;

    const invalid = await t.app.inject({
      method: 'PUT',
      url: `/api/platform/tenants/${tenant.id}/theme`,
      headers,
      payload: { ...theme, colors: { ...theme.colors, primary: 'url(javascript:alert(1))' } },
    });
    expect(invalid.statusCode).toBe(400);
    expect(invalid.json().error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(invalid.json().error.details)).toContain('colors');

    const badFont = await t.app.inject({
      method: 'PUT',
      url: `/api/platform/tenants/${tenant.id}/theme`,
      headers,
      payload: { ...theme, typography: { ...theme.typography, googleFontsUrl: 'https://evil.test/font.css' } },
    });
    expect(badFont.statusCode).toBe(400);

    const next = {
      ...theme,
      brand: { ...theme.brand, name: 'Clínica Aurora Nova', shortName: 'Aurora' },
      colors: { ...theme.colors, primary: '#1B2A4A', primaryFg: '#FFFFFF' },
      pwa: { ...theme.pwa, appName: 'Aurora App', shortName: 'Aurora', themeColor: '#1B2A4A' },
    };
    const ok = await t.app.inject({ method: 'PUT', url: `/api/platform/tenants/${tenant.id}/theme`, headers, payload: next });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().theme.colors.primary).toBe('#1B2A4A');

    const boot = await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: tenant.host } });
    expect(boot.json().theme.brand.name).toBe('Clínica Aurora Nova');
    expect(boot.json().theme.pwa.appName).toBe('Aurora App');

    const [log] = await t.db.select().from(auditLogs).where(eq(auditLogs.action, 'platform.theme.update'));
    expect(log!.tenantId).toBe(tenant.id);
    expect((log!.metadata as { sections: string[] }).sections.sort()).toEqual(['brand', 'colors', 'pwa']);
  });

  // ---------------------------------------------------------------- modules

  it('toggles modules enforcing dependsOn both ways; module routes flip 403 ↔ 200 immediately', async () => {
    const headers = await opsHeaders();
    const tenant = await t.factory.tenant();
    const staffHeaders = await t.login(await t.factory.staff(tenant));
    const put = (key: string, payload: Record<string, unknown>) =>
      t.app.inject({ method: 'PUT', url: `/api/platform/tenants/${tenant.id}/modules/${key}`, headers, payload });
    const ping = async (key: string) => (await t.app.inject({ method: 'GET', url: `/api/m/${key}/ping`, headers: staffHeaders })).statusCode;

    const list = await t.app.inject({ method: 'GET', url: `/api/platform/tenants/${tenant.id}/modules`, headers });
    expect(list.statusCode).toBe(200);
    const byKey = Object.fromEntries(list.json().items.map((m: { key: string }) => [m.key, m]));
    expect(byKey.journey).toMatchObject({
      enabled: false,
      dependsOn: [],
      dependents: ['chat'],
      clinicEditableSettings: ['welcomeTitle'],
      defaults: { welcomeTitle: 'Sua jornada', internalCode: 'J-1' },
      updatedAt: null,
    });
    expect(byKey.chat).toMatchObject({ enabled: false, dependsOn: ['journey'], dependents: [] });

    expect(await ping('journey')).toBe(403);
    const chatFirst = await put('chat', { enabled: true });
    expect(chatFirst.statusCode).toBe(409);
    expect(chatFirst.json().error).toMatchObject({ code: 'MODULE_DEPENDENCY', details: { missing: ['journey'] } });

    const journeyOn = await put('journey', { enabled: true, settings: { welcomeTitle: 'Bem-vinda' } });
    expect(journeyOn.statusCode).toBe(200);
    expect(journeyOn.json()).toMatchObject({ key: 'journey', enabled: true, settings: { welcomeTitle: 'Bem-vinda', internalCode: 'J-1' } });
    expect(await ping('journey')).toBe(200);

    // Invalid settings: nothing is written (not even the enable flag).
    const invalid = await put('chat', { enabled: true, settings: { teamName: 'x' } });
    expect(invalid.statusCode).toBe(400);
    expect(await ping('chat')).toBe(403);

    expect((await put('chat', { enabled: true })).statusCode).toBe(200);
    expect(await ping('chat')).toBe(200);

    const journeyOff = await put('journey', { enabled: false });
    expect(journeyOff.statusCode).toBe(409);
    expect(journeyOff.json().error.details).toMatchObject({ dependents: ['chat'] });
    expect(await ping('journey')).toBe(200);

    expect((await put('chat', { enabled: false })).statusCode).toBe(200);
    expect(await ping('chat')).toBe(403);
    expect((await put('journey', { enabled: false })).statusCode).toBe(200);
    expect(await ping('journey')).toBe(403);

    const boot = await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: tenant.host } });
    expect(boot.json().modules).toEqual([]);

    expect((await put('agenda', { enabled: true })).statusCode).toBe(404);
    const logs = await t.db.select().from(auditLogs).where(and(eq(auditLogs.action, 'platform.module.update'), eq(auditLogs.tenantId, tenant.id)));
    // journey on, chat on, chat off, journey off (rejected attempts are not audited).
    expect(logs.length).toBe(4);
  });

  // ---------------------------------------------------------------- assets & icons

  it('uploads logo and app icon (generates every PWA size), validates and removes them', async () => {
    const headers = await opsHeaders();
    const tenant = await t.factory.tenant();
    const upload = async (kind: string, content: Buffer, filename: string, contentType: string) => {
      const form = await multipart([{ name: 'file', filename, content, contentType }]);
      return t.app.inject({
        method: 'POST',
        url: `/api/platform/tenants/${tenant.id}/assets/${kind}`,
        headers: { ...headers, ...form.headers },
        payload: form.payload,
      });
    };

    // No logo yet: public logo is 404, icons fall back to the generated initials icon.
    expect((await t.app.inject({ method: 'GET', url: '/api/public/assets/logo', headers: { host: tenant.host } })).statusCode).toBe(404);
    const defaultIcon = await t.app.inject({ method: 'GET', url: '/icons/icon-512.png', headers: { host: tenant.host } });
    expect(defaultIcon.statusCode).toBe(200);

    const logo = await upload('logo', await png(600, '#222222', 200), 'logo.png', 'image/png');
    expect(logo.statusCode).toBe(201);
    expect(logo.json().items.map((i: { kind: string }) => i.kind)).toEqual(['logo']);
    const publicLogo = await t.app.inject({ method: 'GET', url: '/api/public/assets/logo', headers: { host: tenant.host } });
    expect(publicLogo.statusCode).toBe(200);
    expect(publicLogo.headers['content-type']).toBe('image/png');

    const small = await upload('icon_source', await png(256), 'icone.png', 'image/png');
    expect(small.statusCode).toBe(400);
    expect(small.json().error.code).toBe('INVALID_IMAGE');

    const notImage = await upload('logo', Buffer.from('%PDF-1.4 nada'), 'logo.png', 'image/png');
    expect(notImage.statusCode).toBe(400);
    expect(notImage.json().error.code).toBe('INVALID_IMAGE');

    const gif = await upload('logo', await sharp({ create: { width: 600, height: 600, channels: 3, background: '#123456' } }).gif().toBuffer(), 'logo.gif', 'image/gif');
    expect(gif.statusCode).toBe(415);

    const evilSvg = await upload(
      'logo',
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><script>alert(1)</script></svg>'),
      'logo.svg',
      'image/svg+xml',
    );
    expect(evilSvg.statusCode).toBe(400);

    const icon = await upload('icon_source', await png(1024, '#AA3366'), 'icone.png', 'image/png');
    expect(icon.statusCode).toBe(201);
    expect(icon.json().items.map((i: { kind: string }) => i.kind).sort()).toEqual(
      ['apple_touch_180', 'favicon_32', 'icon_192', 'icon_512', 'icon_maskable_512', 'icon_source', 'logo'].sort(),
    );

    const expected: [string, number][] = [
      ['/icons/icon-192.png', 192],
      ['/icons/icon-512.png', 512],
      ['/icons/maskable-512.png', 512],
      ['/icons/apple-touch-icon.png', 180],
      ['/icons/favicon-32.png', 32],
    ];
    for (const [url, size] of expected) {
      const res = await t.app.inject({ method: 'GET', url, headers: { host: tenant.host } });
      expect(res.statusCode, url).toBe(200);
      const meta = await sharp(res.rawPayload).metadata();
      expect([meta.format, meta.width, meta.height], url).toEqual(['png', size, size]);
    }
    // Every icon URL of the manifest carries the icon set version and is served as immutable.
    const manifest = (await t.app.inject({ method: 'GET', url: '/manifest.webmanifest', headers: { host: tenant.host } })).json();
    for (const icon of manifest.icons as { src: string }[]) {
      const res = await t.app.inject({ method: 'GET', url: icon.src, headers: { host: tenant.host } });
      expect(res.headers['cache-control'], icon.src).toBe('public, max-age=31536000, immutable');
    }
    // The uploaded (pink) icon replaced the default one.
    const custom = await t.app.inject({ method: 'GET', url: '/icons/icon-512.png', headers: { host: tenant.host } });
    expect(custom.rawPayload.equals(defaultIcon.rawPayload)).toBe(false);
    const { data } = await sharp(custom.rawPayload).raw().toBuffer({ resolveWithObject: true });
    expect([data[0], data[1], data[2]]).toEqual([0xaa, 0x33, 0x66]);
    // apple-touch-icon is opaque.
    const apple = await t.app.inject({ method: 'GET', url: '/icons/apple-touch-icon.png', headers: { host: tenant.host } });
    expect((await sharp(apple.rawPayload).metadata()).hasAlpha).toBe(false);

    // Preview for the platform editor (any host).
    const preview = await t.app.inject({ method: 'GET', url: `/api/platform/tenants/${tenant.id}/assets/icon_512`, headers });
    expect(preview.statusCode).toBe(200);
    expect(preview.headers['cache-control']).toBe('private, no-cache');

    const removeIcon = await t.app.inject({ method: 'DELETE', url: `/api/platform/tenants/${tenant.id}/assets/icon_source`, headers });
    expect(removeIcon.statusCode).toBe(200);
    expect(removeIcon.json().items.map((i: { kind: string }) => i.kind)).toEqual(['logo']);
    const rows = await t.db.select().from(tenantAssets).where(eq(tenantAssets.tenantId, tenant.id));
    expect(rows.map((r) => r.kind)).toEqual(['logo']);
    const back = await t.app.inject({ method: 'GET', url: '/icons/icon-512.png', headers: { host: tenant.host } });
    expect(back.rawPayload.equals(defaultIcon.rawPayload)).toBe(true);

    const again = await t.app.inject({ method: 'DELETE', url: `/api/platform/tenants/${tenant.id}/assets/icon_source`, headers });
    expect(again.statusCode).toBe(404);
  });

  it('accepts a safe SVG icon and renders it to PNG sizes', async () => {
    const headers = await opsHeaders();
    const tenant = await t.factory.tenant();
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><circle cx="50" cy="50" r="40" fill="#0A7"/></svg>';
    const form = await multipart([{ name: 'file', filename: 'icone.svg', content: svg, contentType: 'image/svg+xml' }]);
    const res = await t.app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenant.id}/assets/icon_source`,
      headers: { ...headers, ...form.headers },
      payload: form.payload,
    });
    expect(res.statusCode).toBe(201);
    const icon = await t.app.inject({ method: 'GET', url: '/icons/maskable-512.png', headers: { host: tenant.host } });
    const meta = await sharp(icon.rawPayload).metadata();
    expect([meta.format, meta.width, meta.height]).toEqual(['png', 512, 512]);
  });

  // ---------------------------------------------------------------- clinic admins & operators

  it('creates or re-invites clinic admins', async () => {
    const headers = await opsHeaders();
    const tenant = await t.factory.tenant({ name: 'Clínica Convite' });
    const patient = await t.factory.patient(tenant, { email: 'paciente@convite.test' });
    void patient;

    const created = await t.app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenant.id}/admins`,
      headers,
      payload: { name: 'Bruno Admin', email: 'bruno@convite.test' },
    });
    expect(created.statusCode).toBe(200);
    expect(created.json().user).toMatchObject({ name: 'Bruno Admin', email: 'bruno@convite.test', status: 'invited' });
    expect(created.json().invite.inviteUrl).toContain('/convite/');

    const again = await t.app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenant.id}/admins`,
      headers,
      payload: { name: 'Bruno Admin', email: 'bruno@convite.test' },
    });
    expect(again.statusCode).toBe(200);
    expect(again.json().user.id).toBe(created.json().user.id);
    const admins = await t.db.select().from(users).where(and(eq(users.tenantId, tenant.id), eq(users.role, 'admin')));
    expect(admins).toHaveLength(1);

    const taken = await t.app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenant.id}/admins`,
      headers,
      payload: { name: 'Paciente', email: 'paciente@convite.test' },
    });
    expect(taken.statusCode).toBe(409);
    expect(taken.json().error.code).toBe('EMAIL_TAKEN');
  });

  it('lists and creates platform operators', async () => {
    const headers = await opsHeaders();
    const created = await t.app.inject({
      method: 'POST',
      url: '/api/platform/admins',
      headers,
      payload: { name: 'Nova Operadora', email: 'nova@plataforma.test', password: 'senha-muito-segura' },
    });
    expect(created.statusCode).toBe(201);
    expect(created.json()).toMatchObject({ name: 'Nova Operadora', email: 'nova@plataforma.test', lastLoginAt: null });
    expect(created.json()).not.toHaveProperty('passwordHash');

    const dup = await t.app.inject({
      method: 'POST',
      url: '/api/platform/admins',
      headers,
      payload: { name: 'Outra', email: 'nova@plataforma.test', password: 'senha-muito-segura' },
    });
    expect(dup.statusCode).toBe(409);

    const list = await t.app.inject({ method: 'GET', url: '/api/platform/admins', headers });
    expect(list.json().items.map((a: { email: string }) => a.email)).toContain('nova@plataforma.test');

    const login = await t.app.inject({
      method: 'POST',
      url: '/api/platform/auth/login',
      headers: { 'x-requested-with': 'jornada', host: 'painel.test' },
      payload: { email: 'nova@plataforma.test', password: 'senha-muito-segura' },
    });
    expect(login.statusCode).toBe(200);
  });
});

describe('platform API restricted to PLATFORM_HOST', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ env: { PLATFORM_HOST: 'painel.plataforma.test' }, modules: [journeyT, chatT], rateLimit: false });
  });
  afterAll(async () => {
    await t.close();
  });

  it('answers only on the platform host and refuses it as a clinic domain', async () => {
    const tenant = await t.factory.tenant();
    const headers = await t.loginPlatform(await t.factory.platformAdmin());
    const onClinic = await t.app.inject({ method: 'GET', url: '/api/platform/tenants', headers: { ...headers, host: tenant.host } });
    expect(onClinic.statusCode).toBe(404);
    const onPlatform = await t.app.inject({ method: 'GET', url: '/api/platform/tenants', headers: { ...headers, host: 'painel.plataforma.test' } });
    expect(onPlatform.statusCode).toBe(200);

    const reserved = await t.app.inject({
      method: 'POST',
      url: `/api/platform/tenants/${tenant.id}/domains`,
      headers: { ...headers, host: 'painel.plataforma.test' },
      payload: { domain: 'painel.plataforma.test' },
    });
    expect(reserved.statusCode).toBe(409);
    expect(reserved.json().error.code).toBe('DOMAIN_TAKEN');
  });
});
