import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { type ThemeConfig, TenantAssetKindSchema } from '@jornada/shared';
import { sha256 } from '../crypto/index.js';
import { Errors } from '../http/errors.js';
import { etagMatches, isPlatformHost, setPublicCache } from '../http/host.js';
import type { ZodFastifyInstance } from '../modules/types.js';
import { loadTenantTheme, themeCopy } from '../tenancy/theme.js';
import { ICON_KINDS, ICON_SPECS, type IconKind } from './icons.js';
import { PLATFORM_THEME, type ServedImage } from './service.js';

const PublicAssetParams = z.object({ kind: TenantAssetKindSchema.exclude(['icon_source']) });
const VersionQuery = z.object({ v: z.string().max(64).optional() });

/** Tenant of a non-API request: the clinic, the platform (PLATFORM_HOST) or 404. */
function pwaContext(request: FastifyRequest): { tenantId: string | null } {
  const tenant = request.tenantOrNull;
  if (tenant) return { tenantId: tenant.id };
  if (isPlatformHost(request)) return { tenantId: null };
  throw Errors.tenantNotFound();
}

async function sendImage(request: FastifyRequest, reply: FastifyReply, image: ServedImage, maxAgeSeconds = 300): Promise<FastifyReply> {
  const requested = (request.query as { v?: unknown } | undefined)?.v;
  setPublicCache(reply, { etag: image.etag, version: image.version, requestedVersion: requested, maxAgeSeconds });
  if (etagMatches(request, image.etag)) {
    if (!Buffer.isBuffer(image.body)) image.body.destroy();
    return reply.code(304).send();
  }
  reply.header('content-type', image.mime);
  reply.header('content-length', String(image.size));
  if (image.mime === 'image/svg+xml') {
    // Opened directly, an SVG must not run anything.
    reply.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  }
  return reply.send(image.body);
}

/** Web App Manifest of a tenant (ARCHITECTURE §8). `slug = null` → platform panel. */
export function buildManifest(opts: { slug: string | null; theme: ThemeConfig; iconVersion: string }): Record<string, unknown> {
  const { theme, slug, iconVersion } = opts;
  const v = `?v=${iconVersion}`;
  const description = slug
    ? themeCopy(theme, 'pwa.description', 'Acompanhe sua jornada cirúrgica com a {clinic}.', { clinic: theme.brand.name })
    : 'Painel de operação da plataforma.';
  return {
    id: `/?app=${slug ?? 'plataforma'}`,
    name: theme.pwa.appName,
    short_name: theme.pwa.shortName,
    description,
    lang: 'pt-BR',
    dir: 'ltr',
    start_url: slug ? '/' : '/plataforma',
    scope: '/',
    display: 'standalone',
    theme_color: theme.pwa.themeColor,
    background_color: theme.pwa.backgroundColor,
    categories: ['health', 'medical'],
    prefer_related_applications: false,
    icons: [
      { src: `${ICON_SPECS.icon_192.path}${v}`, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: `${ICON_SPECS.icon_512.path}${v}`, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: `${ICON_SPECS.icon_maskable_512.path}${v}`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}

/**
 * Public brand routes:
 * - `GET /api/public/assets/:kind` (logo, logo_dark → 404 when absent; icon kinds → generated
 *   default when not uploaded), cacheable.
 * - PWA per tenant (Host): `GET /manifest.webmanifest`, `/icons/icon-192.png`, `/icons/icon-512.png`,
 *   `/icons/maskable-512.png`, `/icons/apple-touch-icon.png`, `/icons/favicon-32.png`, `/favicon.ico`.
 */
export async function brandingRoutes(app: ZodFastifyInstance): Promise<void> {
  const core = app.core;

  app.get('/api/public/assets/:kind', { schema: { params: PublicAssetParams, querystring: VersionQuery } }, async (request, reply) => {
    const tenantId = request.tenant.id;
    const kind = request.params.kind;
    if ((ICON_KINDS as readonly string[]).includes(kind)) {
      return sendImage(request, reply, await core.branding.icon(tenantId, kind as IconKind));
    }
    const image = await core.branding.openAsset(tenantId, kind);
    if (!image) throw Errors.notFound('Imagem não cadastrada.');
    return sendImage(request, reply, image);
  });

  app.get('/manifest.webmanifest', async (request, reply) => {
    const { tenantId } = pwaContext(request);
    const theme = tenantId ? await loadTenantTheme(core.db, tenantId) : PLATFORM_THEME;
    const iconVersion = await core.branding.iconVersion(tenantId, theme);
    const manifest = buildManifest({ slug: request.tenantOrNull?.slug ?? null, theme, iconVersion });
    const body = JSON.stringify(manifest);
    const etag = `"${sha256(body).slice(0, 27)}"`;
    reply.header('etag', etag);
    reply.header('cache-control', 'public, max-age=300');
    reply.header('cross-origin-resource-policy', 'cross-origin');
    if (etagMatches(request, etag)) return reply.code(304).send();
    reply.header('content-type', 'application/manifest+json; charset=utf-8');
    return reply.send(body);
  });

  const iconRoutes: [string, IconKind][] = [
    ...ICON_KINDS.map((k): [string, IconKind] => [ICON_SPECS[k].path, k]),
    ['/favicon.ico', 'favicon_32'],
    ['/apple-touch-icon.png', 'apple_touch_180'],
  ];
  for (const [path, kind] of iconRoutes) {
    app.get(path, { schema: { querystring: VersionQuery } }, async (request, reply) => {
      const { tenantId } = pwaContext(request);
      return sendImage(request, reply, await core.branding.icon(tenantId, kind));
    });
  }
}
