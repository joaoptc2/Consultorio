import { existsSync, statSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import fastifyStatic from '@fastify/static';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { type BootstrapResponse, cssVarsToString, googleFontsHref, themeColorScheme, themeToCssVars } from '@jornada/shared';
import { buildBootstrap, buildPlatformBootstrap } from '../bootstrap/service.js';
import { ICON_SPECS } from '../branding/icons.js';
import { escapeHtml } from '../mail/index.js';
import { pathOf } from '../tenancy/plugin.js';
import { isPlatformHost } from './host.js';

/** Marker in apps/web/index.html replaced by the tenant head. */
export const TENANT_HEAD_MARKER = '<!--tenant-head-->';

/** Paths never answered by the SPA (JSON 404 instead). */
const RESERVED_RE = /^\/(?:api|socket\.io|internal)(?:\/|$)/;
/** Hashed build assets: a missing file must 404 (never index.html served as JS). */
const ASSETS_RE = /^\/assets\//;
const NO_CACHE_FILES = /^(?:sw\.js|service-worker\.js|registerSW\.js|workbox-[\w-]+\.js|manifest\.webmanifest)$/;

/** JSON for an inline `<script>`: escapes `<`, `>`, `&` and line separators (no `</script>` breakout). */
export function serializeForScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

/**
 * Tenant `<head>` fragment injected in index.html (no brand flash, iOS/Android PWA metadata):
 * title, theme-color, color-scheme, apple-mobile-web-app-* (status bar style from the theme
 * background), manifest, apple-touch-icon, favicon, Google Fonts,
 * `:root{--jr-*}` CSS variables and `window.__BOOTSTRAP__` (same payload as the bootstrap API).
 */
export function renderTenantHead(bootstrap: BootstrapResponse, opts: { iconVersion: string; nonce: string }): string {
  const { theme } = bootstrap;
  const v = encodeURIComponent(opts.iconVersion);
  const fonts = googleFontsHref(theme);
  const scheme = themeColorScheme(theme);
  const lines = [
    `<title>${escapeHtml(theme.pwa.appName)}</title>`,
    `<meta name="theme-color" content="${escapeHtml(theme.pwa.themeColor)}">`,
    `<meta name="application-name" content="${escapeHtml(theme.pwa.appName)}">`,
    `<meta name="apple-mobile-web-app-title" content="${escapeHtml(theme.pwa.shortName)}">`,
    '<meta name="apple-mobile-web-app-capable" content="yes">',
    '<meta name="mobile-web-app-capable" content="yes">',
    // Native controls and the iOS status bar follow the theme background (dark themes: light glyphs).
    `<meta name="color-scheme" content="${scheme}">`,
    `<meta name="apple-mobile-web-app-status-bar-style" content="${scheme === 'dark' ? 'black-translucent' : 'default'}">`,
    '<link rel="manifest" href="/manifest.webmanifest">',
    `<link rel="apple-touch-icon" sizes="180x180" href="${ICON_SPECS.apple_touch_180.path}?v=${v}">`,
    `<link rel="icon" type="image/png" sizes="32x32" href="${ICON_SPECS.favicon_32.path}?v=${v}">`,
    `<link rel="icon" type="image/png" sizes="192x192" href="${ICON_SPECS.icon_192.path}?v=${v}">`,
  ];
  if (fonts) {
    lines.push(
      '<link rel="preconnect" href="https://fonts.googleapis.com">',
      '<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>',
      `<link rel="stylesheet" href="${escapeHtml(fonts)}">`,
    );
  }
  lines.push(
    `<style id="jr-theme">${cssVarsToString(themeToCssVars(theme)).replace(/<\//g, '<\\/')}</style>`,
    `<script nonce="${escapeHtml(opts.nonce)}">window.__BOOTSTRAP__=${serializeForScript(bootstrap)};</script>`,
  );
  return lines.join('\n    ');
}

/** Inserts the head fragment at the marker (or before `</head>`) and adds the nonce to every `<script>`. */
export function injectHead(template: string, head: string, nonce: string): string {
  const withNonce = template.replace(/<script\b(?![^>]*\bnonce=)/gi, `<script nonce="${escapeHtml(nonce)}"`);
  if (withNonce.includes(TENANT_HEAD_MARKER)) return withNonce.replace(TENANT_HEAD_MARKER, () => head);
  return withNonce.replace(/<\/head>/i, () => `${head}\n  </head>`);
}

/** How often production re-checks `index.html` on disk (a redeployed web build is picked up without a restart). */
const INDEX_RECHECK_MS = 5_000;

/**
 * Loads `index.html` from WEB_DIST_DIR and reloads it when its mtime changes. In production the
 * file is stat-ed at most every 5 s (cheap) instead of on every request.
 */
export class IndexHtmlLoader {
  private cached: { html: string; mtimeMs: number } | null = null;
  private missingUntil = 0;
  private checkedAt = 0;

  constructor(
    private readonly distDir: string,
    private readonly production: boolean,
  ) {}

  get file(): string {
    return path.join(this.distDir, 'index.html');
  }

  async load(): Promise<string | null> {
    const now = Date.now();
    if (this.production && this.cached && now - this.checkedAt < INDEX_RECHECK_MS) return this.cached.html;
    if (this.production && now < this.missingUntil) return null;
    try {
      const info = await stat(this.file);
      this.checkedAt = now;
      if (this.cached && this.cached.mtimeMs === info.mtimeMs) return this.cached.html;
      const html = await readFile(this.file, 'utf8');
      this.cached = { html, mtimeMs: info.mtimeMs };
      return html;
    } catch {
      this.cached = null;
      this.missingUntil = now + 5_000;
      return null;
    }
  }
}

function htmlPage(title: string, message: string): string {
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title><style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#F3F3F1;color:#1F2321;font-family:system-ui,-apple-system,'Segoe UI',Roboto,Arial,sans-serif}main{max-width:440px;padding:32px;text-align:center}h1{font-size:20px;margin:0 0 12px}p{margin:0;line-height:1.5;color:#6C706E}code{background:#ECECE9;padding:2px 6px;border-radius:6px}</style></head><body><main><h1>${escapeHtml(title)}</h1><p>${message}</p></main></body></html>`;
}

function wantsHtml(request: FastifyRequest, urlPath: string): boolean {
  const accept = String(request.headers.accept ?? '');
  if (accept.includes('text/html')) return true;
  // No explicit Accept (curl, some crawlers): only extension-less paths are app routes.
  return path.posix.extname(urlPath) === '' && (accept === '' || accept.includes('*/*'));
}

function cacheHeadersFor(reply: FastifyReply, filePath: string): void {
  const base = path.basename(filePath);
  if (NO_CACHE_FILES.test(base)) {
    reply.header('cache-control', 'no-cache');
    if (/^(?:sw|service-worker)\.js$/.test(base)) reply.header('service-worker-allowed', '/');
  } else if (filePath.split(path.sep).includes('assets')) {
    reply.header('cache-control', 'public, max-age=31536000, immutable');
  } else {
    reply.header('cache-control', 'public, max-age=3600');
  }
}

/**
 * Serves the web build (WEB_DIST_DIR) and the SPA fallback:
 * - static files via @fastify/static (`/assets/*` immutable for 1 year; sw.js/workbox no-cache);
 * - any other GET that is not `/api`, `/socket.io` or `/internal` and accepts HTML → index.html
 *   with the tenant head injected (`Cache-Control: no-cache`);
 * - unknown host → 404 page; suspended clinic → 403 page; build missing → 503 page;
 * - everything else (unknown `/api/*`, POST to unknown paths, missing assets) → JSON 404.
 */
export async function registerSpa(app: FastifyInstance): Promise<void> {
  const core = app.core;
  const distDir = core.env.WEB_DIST_DIR;
  const loader = new IndexHtmlLoader(distDir, core.env.isProduction);

  let distExists = false;
  try {
    distExists = existsSync(distDir) && statSync(distDir).isDirectory();
  } catch {
    distExists = false;
  }
  if (distExists) {
    await app.register(fastifyStatic, {
      root: distDir,
      prefix: '/',
      index: false,
      wildcard: true,
      redirect: false,
      cacheControl: false,
      etag: true,
      lastModified: true,
      dotfiles: 'ignore',
      decorateReply: false,
      allowedPath: (pathName) => !RESERVED_RE.test(pathName) && pathName !== '/index.html' && !pathName.endsWith('/'),
      setHeaders: (reply, filePath) => cacheHeadersFor(reply, filePath),
    });
  } else {
    app.log.warn({ distDir }, 'WEB_DIST_DIR not found: the SPA is not served by the API (use the Vite dev server or build apps/web)');
  }

  async function serveSpa(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
    reply.header('cache-control', 'no-cache');
    reply.header('vary', 'Host');
    reply.type('text/html; charset=utf-8');

    const tenant = request.tenantOrNull;
    let bootstrap: BootstrapResponse;
    if (tenant) {
      bootstrap = await buildBootstrap(core, tenant);
    } else if (isPlatformHost(request)) {
      bootstrap = buildPlatformBootstrap();
    } else {
      const resolved = await core.tenants.resolve(request.host);
      if (resolved?.status === 'suspended') {
        return reply.code(403).send(htmlPage('Acesso temporariamente indisponível', 'Este endereço está temporariamente indisponível. Fale com a clínica.'));
      }
      return reply
        .code(404)
        .send(htmlPage('Endereço não encontrado', 'Este endereço não está configurado para nenhuma clínica. Confira o link recebido.'));
    }

    const template = await loader.load();
    if (!template) {
      return reply
        .code(503)
        .header('retry-after', '30')
        .send(
          htmlPage(
            'Aplicativo indisponível',
            `O aplicativo web ainda não foi compilado neste servidor (<code>${escapeHtml(loader.file)}</code> não encontrado). Gere o build com <code>pnpm --filter @jornada/web build</code> ou, em desenvolvimento, use o servidor do Vite (porta 5173).`,
          ),
        );
    }
    const iconVersion = await core.branding.iconVersion(tenant?.id ?? null, bootstrap.theme);
    const head = renderTenantHead(bootstrap, { iconVersion, nonce: reply.scriptNonce });
    return reply.code(200).send(injectHead(template, head, reply.scriptNonce));
  }

  app.setNotFoundHandler(async (request, reply) => {
    const urlPath = pathOf(request.url);
    const isRead = request.method === 'GET' || request.method === 'HEAD';
    if (isRead && !RESERVED_RE.test(urlPath) && !ASSETS_RE.test(urlPath) && wantsHtml(request, urlPath)) {
      return serveSpa(request, reply);
    }
    return reply.status(404).send({ error: { code: 'NOT_FOUND', message: `Rota não encontrada: ${request.method} ${urlPath}` } });
  });
}
