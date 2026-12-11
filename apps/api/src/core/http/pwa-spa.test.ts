import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type BootstrapResponse, defaultTheme, mergeTheme } from '@jornada/shared';
import { type TestApp, buildTestApp } from '../../test/helpers.js';
import { injectHead, renderTenantHead, serializeForScript } from './spa.js';

const AURORA_THEME = {
  brand: { name: 'Clínica Aurora', shortName: 'Aurora' },
  colors: { primary: '#1B2A4A', primaryFg: '#FFFFFF' },
  pwa: { appName: 'Aurora', shortName: 'Aurora', themeColor: '#1B2A4A', backgroundColor: '#F6F4EF' },
};
const FADEL_THEME = {
  brand: { name: 'Fadel Clinic', shortName: 'Fadel' },
  colors: { primary: '#2B302E', primaryFg: '#FFFFFF' },
  pwa: { appName: 'Fadel Clinic', shortName: 'Fadel', themeColor: '#F3F3F1', backgroundColor: '#F3F3F1' },
};

const INDEX_HTML = `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
    <!--tenant-head-->
    <script type="module" crossorigin src="/assets/index-abc123.js"></script>
  </head>
  <body><div id="root"></div></body>
</html>`;

function rgbAt(raw: Buffer, channels: number, width: number, x: number, y: number): [number, number, number] {
  const i = (y * width + x) * channels;
  return [raw[i]!, raw[i + 1]!, raw[i + 2]!];
}

describe('PWA per tenant (manifest + icons)', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ rateLimit: false, socket: false });
  });
  afterAll(async () => {
    await t.close();
  });

  it('serves a different manifest per Host', async () => {
    await t.factory.tenant({ slug: 'aurora', domains: ['aurora.test'], theme: AURORA_THEME });
    await t.factory.tenant({ slug: 'fadel', domains: ['fadel.test'], theme: FADEL_THEME });
    const aurora = await t.app.inject({ method: 'GET', url: '/manifest.webmanifest', headers: { host: 'aurora.test' } });
    const fadel = await t.app.inject({ method: 'GET', url: '/manifest.webmanifest', headers: { host: 'fadel.test' } });
    expect(aurora.statusCode).toBe(200);
    expect(aurora.headers['content-type']).toBe('application/manifest+json; charset=utf-8');
    expect(aurora.headers['cache-control']).toBe('public, max-age=300');
    const a = aurora.json();
    const f = fadel.json();
    expect(a).toMatchObject({
      id: '/?app=aurora',
      name: 'Aurora',
      short_name: 'Aurora',
      lang: 'pt-BR',
      start_url: '/',
      scope: '/',
      display: 'standalone',
      theme_color: '#1B2A4A',
      background_color: '#F6F4EF',
      description: 'Acompanhe sua jornada cirúrgica com a Clínica Aurora.',
    });
    expect(f).toMatchObject({ id: '/?app=fadel', name: 'Fadel Clinic', theme_color: '#F3F3F1' });
    expect(a.icons.map((i: { src: string; sizes: string; purpose: string }) => [i.src.split('?')[0], i.sizes, i.purpose])).toEqual([
      ['/icons/icon-192.png', '192x192', 'any'],
      ['/icons/icon-512.png', '512x512', 'any'],
      ['/icons/maskable-512.png', '512x512', 'maskable'],
    ]);
    // Icon versions differ (initials and colors differ), so caches never mix brands.
    expect(a.icons[0].src).not.toBe(f.icons[0].src);

    const notModified = await t.app.inject({ method: 'GET', url: '/manifest.webmanifest', headers: { host: 'aurora.test', 'if-none-match': String(aurora.headers.etag) } });
    expect(notModified.statusCode).toBe(304);

    const unknown = await t.app.inject({ method: 'GET', url: '/manifest.webmanifest', headers: { host: 'desconhecido.test' } });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.json().error.code).toBe('TENANT_NOT_FOUND');
  });

  it('generates default icons (initials on primary) as valid PNGs of the right size, per tenant', async () => {
    await t.factory.tenant({ slug: 'aurora', domains: ['aurora.test'], theme: AURORA_THEME });
    await t.factory.tenant({ slug: 'fadel', domains: ['fadel.test'], theme: FADEL_THEME });
    const sizes: [string, number][] = [
      ['/icons/icon-192.png', 192],
      ['/icons/icon-512.png', 512],
      ['/icons/maskable-512.png', 512],
      ['/icons/apple-touch-icon.png', 180],
      ['/icons/favicon-32.png', 32],
      ['/favicon.ico', 32],
      ['/apple-touch-icon.png', 180],
    ];
    for (const host of ['aurora.test', 'fadel.test']) {
      for (const [url, size] of sizes) {
        const res = await t.app.inject({ method: 'GET', url, headers: { host } });
        expect(res.statusCode, `${host}${url}`).toBe(200);
        expect(res.headers['content-type']).toBe('image/png');
        expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
        const meta = await sharp(res.rawPayload).metadata();
        expect([meta.format, meta.width, meta.height], `${host}${url}`).toEqual(['png', size, size]);
      }
    }
    // Maskable: full-bleed primary background (no transparency in the corners).
    const mask = await t.app.inject({ method: 'GET', url: '/icons/maskable-512.png', headers: { host: 'aurora.test' } });
    const { data, info } = await sharp(mask.rawPayload).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(rgbAt(data, info.channels, info.width, 2, 2)).toEqual([0x1b, 0x2a, 0x4a]);
    const fadelMask = await t.app.inject({ method: 'GET', url: '/icons/maskable-512.png', headers: { host: 'fadel.test' } });
    expect(fadelMask.rawPayload.equals(mask.rawPayload)).toBe(false);

    // Versioned URL → immutable; unversioned → short cache; ETag revalidation.
    const manifest = (await t.app.inject({ method: 'GET', url: '/manifest.webmanifest', headers: { host: 'aurora.test' } })).json();
    const versioned = await t.app.inject({ method: 'GET', url: manifest.icons[1].src, headers: { host: 'aurora.test' } });
    expect(versioned.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    const plain = await t.app.inject({ method: 'GET', url: '/icons/icon-512.png', headers: { host: 'aurora.test' } });
    expect(plain.headers['cache-control']).toBe('public, max-age=300');
    const revalidated = await t.app.inject({ method: 'GET', url: '/icons/icon-512.png', headers: { host: 'aurora.test', 'if-none-match': String(plain.headers.etag) } });
    expect(revalidated.statusCode).toBe(304);

    // Changing the primary color changes the default icon and its version.
    await t.factory.tenant({ slug: 'cor', domains: ['cor.test'], theme: { ...AURORA_THEME, colors: { primary: '#AA0000', primaryFg: '#FFFFFF' } } });
    const red = await t.app.inject({ method: 'GET', url: '/icons/maskable-512.png', headers: { host: 'cor.test' } });
    const redRaw = await sharp(red.rawPayload).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    expect(rgbAt(redRaw.data, redRaw.info.channels, redRaw.info.width, 2, 2)).toEqual([0xaa, 0, 0]);
  });
});

describe('SPA serving with tenant head injection', () => {
  let t: TestApp;
  let dist: string;
  beforeAll(async () => {
    dist = await mkdtemp(path.join(tmpdir(), 'jornada-web-dist-'));
    await mkdir(path.join(dist, 'assets'));
    await writeFile(path.join(dist, 'index.html'), INDEX_HTML);
    await writeFile(path.join(dist, 'assets', 'index-abc123.js'), 'console.log("app")');
    await writeFile(path.join(dist, 'sw.js'), 'self.addEventListener("push", () => {})');
    await writeFile(path.join(dist, 'workbox-1a2b3c.js'), '/* workbox */');
    await writeFile(path.join(dist, 'robots.txt'), 'User-agent: *');
    t = await buildTestApp({ rateLimit: false, socket: false, env: { WEB_DIST_DIR: dist } });
  });
  afterAll(async () => {
    await t.close();
    await rm(dist, { recursive: true, force: true });
  });

  const html = { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' };

  it('injects title, PWA meta, theme CSS variables and the bootstrap into index.html', async () => {
    const tenant = await t.factory.tenant({
      slug: 'aurora',
      domains: ['aurora.test'],
      theme: { ...AURORA_THEME, copy: { 'journey.home.title': '</script><script>alert(1)</script>\u2028' } },
      modules: [],
    });
    for (const url of ['/', '/paciente/inicio', '/painel/pacientes/123?aba=exames', '/index.html']) {
      const res = await t.app.inject({ method: 'GET', url, headers: { host: tenant.host, ...html } });
      expect(res.statusCode, url).toBe(200);
      expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
      expect(res.headers['cache-control']).toBe('no-cache');
    }
    const res = await t.app.inject({ method: 'GET', url: '/paciente/inicio', headers: { host: tenant.host, ...html } });
    const body = res.body;
    expect(body).not.toContain('<!--tenant-head-->');
    expect(body).toContain('<title>Aurora</title>');
    expect(body).toContain('<meta name="theme-color" content="#1B2A4A">');
    expect(body).toContain('<meta name="apple-mobile-web-app-title" content="Aurora">');
    expect(body).toContain('<meta name="apple-mobile-web-app-capable" content="yes">');
    expect(body).toContain('<meta name="apple-mobile-web-app-status-bar-style" content="default">');
    expect(body).toContain('<link rel="manifest" href="/manifest.webmanifest">');
    expect(body).toMatch(/<link rel="apple-touch-icon" sizes="180x180" href="\/icons\/apple-touch-icon\.png\?v=\w+">/);
    expect(body).toMatch(/<link rel="icon" type="image\/png" sizes="32x32" href="\/icons\/favicon-32\.png\?v=\w+">/);
    expect(body).toContain('<link rel="preconnect" href="https://fonts.googleapis.com">');
    expect(body).toContain('https://fonts.googleapis.com/css2?family=Montserrat');
    expect(body).toMatch(/<style id="jr-theme">:root\{[^<]*--jr-primary:\s*#1B2A4A/);

    // Bootstrap: same payload as the API, safely escaped (no </script> breakout, no raw U+2028).
    const nonce = /script-src [^;]*'nonce-([^']+)'/.exec(String(res.headers['content-security-policy']))![1]!;
    const match = new RegExp(`<script nonce="${nonce.replace(/[+/=]/g, (c) => `\\${c}`)}">window\\.__BOOTSTRAP__=(.*?);</script>`).exec(body);
    expect(match).not.toBeNull();
    expect(body).not.toContain('</script><script>alert(1)');
    expect(body).not.toContain('\u2028');
    const injected = JSON.parse(match![1]!);
    const api = (await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: tenant.host } })).json();
    expect(injected).toEqual(api);
    expect(injected.kind).toBe('tenant');
    expect(injected.theme.copy['journey.home.title']).toBe('</script><script>alert(1)</script>\u2028');
    // Module script of the build also carries the nonce.
    expect(body).toContain(`<script nonce="${nonce}" type="module" crossorigin src="/assets/index-abc123.js"></script>`);
  });

  it('serves static build files with the right cache policy and never falls back to HTML for assets', async () => {
    const tenant = await t.factory.tenant({ domains: ['estatico.test'] });
    const js = await t.app.inject({ method: 'GET', url: '/assets/index-abc123.js', headers: { host: tenant.host } });
    expect(js.statusCode).toBe(200);
    expect(js.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(String(js.headers['content-type'])).toMatch(/javascript/);

    for (const file of ['/sw.js', '/workbox-1a2b3c.js']) {
      const res = await t.app.inject({ method: 'GET', url: file, headers: { host: tenant.host } });
      expect(res.statusCode, file).toBe(200);
      expect(res.headers['cache-control'], file).toBe('no-cache');
    }
    const robots = await t.app.inject({ method: 'GET', url: '/robots.txt', headers: { host: tenant.host } });
    expect(robots.headers['cache-control']).toBe('public, max-age=3600');

    const missingAsset = await t.app.inject({ method: 'GET', url: '/assets/nao-existe.js', headers: { host: tenant.host, ...html } });
    expect(missingAsset.statusCode).toBe(404);
    expect(missingAsset.json().error.code).toBe('NOT_FOUND');

    const api = await t.app.inject({ method: 'GET', url: '/api/nao-existe', headers: { host: tenant.host, ...html } });
    expect(api.statusCode).toBe(404);
    expect(api.headers['content-type']).toMatch(/application\/json/);
    expect(api.json().error).toEqual({ code: 'NOT_FOUND', message: 'Rota não encontrada: GET /api/nao-existe' });

    const socket = await t.app.inject({ method: 'GET', url: '/socket.io/x', headers: { host: tenant.host, ...html } });
    expect(socket.headers['content-type']).toMatch(/application\/json/);
    const post = await t.app.inject({ method: 'POST', url: '/qualquer', headers: { host: tenant.host, ...html } });
    expect(post.statusCode).toBe(404);
    expect(post.headers['content-type']).toMatch(/application\/json/);
    // Non-HTML clients asking for a missing file get JSON, not the app shell.
    const json = await t.app.inject({ method: 'GET', url: '/dados.json', headers: { host: tenant.host, accept: 'application/json' } });
    expect(json.statusCode).toBe(404);
    // Path traversal stays inside the build directory.
    const traversal = await t.app.inject({ method: 'GET', url: '/..%2f..%2fetc%2fpasswd', headers: { host: tenant.host } });
    expect(traversal.statusCode).toBe(404);
  });

  it('answers unknown hosts with 404 and suspended clinics with 403 (HTML pages)', async () => {
    await t.factory.tenant({ domains: ['suspensa.test'], status: 'suspended' });
    const unknown = await t.app.inject({ method: 'GET', url: '/', headers: { host: 'desconhecido.test', ...html } });
    expect(unknown.statusCode).toBe(404);
    expect(unknown.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(unknown.body).toContain('Endereço não encontrado');
    const suspended = await t.app.inject({ method: 'GET', url: '/', headers: { host: 'suspensa.test', ...html } });
    expect(suspended.statusCode).toBe(403);
    expect(suspended.body).toContain('temporariamente indisponível');
  });

  it('escapes bootstrap JSON and injects before </head> when the marker is missing', () => {
    expect(serializeForScript({ a: '</script>&\u2028\u2029' })).toBe('{"a":"\\u003c/script\\u003e\\u0026\\u2028\\u2029"}');
    const out = injectHead('<html><head><script src="/x.js"></script></head><body></body></html>', '<title>X</title>', 'N1');
    expect(out).toBe('<html><head><script nonce="N1" src="/x.js"></script><title>X</title>\n  </head><body></body></html>');
  });

  it('derives color-scheme and the iOS status bar style from the theme background (one meta each)', () => {
    const bootstrapFor = (bg: string) =>
      ({
        tenant: { id: '00000000-0000-0000-0000-000000000001', slug: 'noir', name: 'Noir', timezone: 'America/Sao_Paulo' },
        theme: mergeTheme(defaultTheme, { colors: { bg, text: '#F2EEE6' } }),
        assets: { logoUrl: null, logoDarkUrl: null, iconUrl: '/icons/icon-192.png' },
        modules: [],
        push: { publicKey: null },
      }) as BootstrapResponse;
    const dark = renderTenantHead(bootstrapFor('#0E0F12'), { iconVersion: 'v1', nonce: 'N' });
    expect(dark).toContain('<meta name="color-scheme" content="dark">');
    expect(dark).toContain('<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">');
    expect(dark.match(/name="color-scheme"/g)).toHaveLength(1);
    expect(dark.match(/apple-mobile-web-app-status-bar-style/g)).toHaveLength(1);
    expect(dark).toContain('--jr-color-scheme:dark');
    const light = renderTenantHead(bootstrapFor('#F3F3F1'), { iconVersion: 'v1', nonce: 'N' });
    expect(light).toContain('<meta name="color-scheme" content="light">');
    expect(light).toContain('<meta name="apple-mobile-web-app-status-bar-style" content="default">');
  });
});

describe('SPA without a web build', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ rateLimit: false, socket: false, env: { WEB_DIST_DIR: path.join(tmpdir(), 'jornada-nao-existe-dist') } });
  });
  afterAll(async () => {
    await t.close();
  });

  it('returns a 503 page when index.html is missing (API keeps working)', async () => {
    const tenant = await t.factory.tenant();
    const res = await t.app.inject({ method: 'GET', url: '/paciente/inicio', headers: { host: tenant.host, accept: 'text/html' } });
    expect(res.statusCode).toBe(503);
    expect(res.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(res.body).toContain('Aplicativo indisponível');
    expect((await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host: tenant.host } })).statusCode).toBe(200);
    expect((await t.app.inject({ method: 'GET', url: '/api/nada', headers: { host: tenant.host } })).statusCode).toBe(404);
  });
});

describe('platform host and on-demand TLS check', () => {
  let t: TestApp;
  let dist: string;
  beforeAll(async () => {
    dist = await mkdtemp(path.join(tmpdir(), 'jornada-web-dist-'));
    await writeFile(path.join(dist, 'index.html'), INDEX_HTML);
    t = await buildTestApp({ rateLimit: false, socket: false, env: { PLATFORM_HOST: 'painel.plataforma.test', WEB_DIST_DIR: dist } });
  });
  afterAll(async () => {
    await t.close();
    await rm(dist, { recursive: true, force: true });
  });

  it('serves the SPA, bootstrap and manifest on PLATFORM_HOST with a neutral platform payload', async () => {
    await t.factory.tenant({ domains: ['clinica.test'] });
    const host = 'painel.plataforma.test';
    const boot = await t.app.inject({ method: 'GET', url: '/api/public/bootstrap', headers: { host } });
    expect(boot.statusCode).toBe(200);
    expect(boot.json()).toMatchObject({ kind: 'platform', tenant: { slug: 'plataforma', name: 'Plataforma' }, modules: [], push: { publicKey: null } });
    expect(boot.json().theme.brand.name).toBe('Plataforma');

    const page = await t.app.inject({ method: 'GET', url: '/plataforma/clinicas', headers: { host, accept: 'text/html' } });
    expect(page.statusCode).toBe(200);
    expect(page.body).toContain('<title>Plataforma</title>');
    expect(page.body).toContain('"kind":"platform"');

    const manifest = await t.app.inject({ method: 'GET', url: '/manifest.webmanifest', headers: { host } });
    expect(manifest.json()).toMatchObject({ id: '/?app=plataforma', name: 'Plataforma', start_url: '/plataforma' });
    const icon = await t.app.inject({ method: 'GET', url: '/icons/icon-192.png', headers: { host } });
    expect(icon.statusCode).toBe(200);

    // Other tenant APIs still require a clinic on the platform host.
    const me = await t.app.inject({ method: 'GET', url: '/api/auth/me', headers: { host } });
    expect(me.statusCode).toBe(404);
    expect(me.json().error.code).toBe('TENANT_NOT_FOUND');
  });

  it('tls-ask allows registered clinic domains and the platform host only', async () => {
    await t.factory.tenant({ domains: ['clinica.test', 'app.clinica.test'] });
    const ask = async (qs: string) => t.app.inject({ method: 'GET', url: `/internal/tls-ask?${qs}`, headers: { host: 'localhost' } });
    expect((await ask('domain=clinica.test')).statusCode).toBe(200);
    expect((await ask('domain=APP.Clinica.test')).statusCode).toBe(200);
    expect((await ask('domain=painel.plataforma.test')).statusCode).toBe(200);
    expect((await ask('domain=outra.test')).statusCode).toBe(404);
    expect((await ask('')).statusCode).toBe(404);
    expect((await ask('domain=clinica.test')).headers['cache-control']).toBe('no-store');
  });
});

describe('tls-ask with TLS_ASK_TOKEN', () => {
  let t: TestApp;
  beforeAll(async () => {
    t = await buildTestApp({ rateLimit: false, socket: false, env: { TLS_ASK_TOKEN: 'segredo-caddy' } });
  });
  afterAll(async () => {
    await t.close();
  });

  it('requires the token', async () => {
    await t.factory.tenant({ domains: ['clinica.test'] });
    const ask = async (qs: string) => t.app.inject({ method: 'GET', url: `/internal/tls-ask?${qs}` });
    expect((await ask('domain=clinica.test')).statusCode).toBe(403);
    expect((await ask('domain=clinica.test&token=errado')).statusCode).toBe(403);
    expect((await ask('domain=clinica.test&token=segredo-caddy')).statusCode).toBe(200);
    expect((await ask('domain=outra.test&token=segredo-caddy')).statusCode).toBe(404);
  });
});
