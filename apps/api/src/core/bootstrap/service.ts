import { and, eq, inArray } from 'drizzle-orm';
import { type BootstrapResponse, DEFAULT_TIMEZONE, type TenantAssetKind } from '@jornada/shared';
import { fileVersion, PLATFORM_THEME, themeIconVersion } from '../branding/service.js';
import { type CoreContext, createModuleContext } from '../context.js';
import { tenantAssets } from '../db/schema.js';
import { loadTenantTheme } from '../tenancy/theme.js';
import type { TenantContext } from '../tenancy/types.js';

export { themeIconVersion };

/** Placeholder tenant id of the platform payload (PLATFORM_HOST without a clinic). */
export const PLATFORM_TENANT_ID = '00000000-0000-0000-0000-000000000000';

/** Asset file ids of a tenant by kind. */
export async function loadTenantAssetIds(core: CoreContext, tenantId: string, kinds?: TenantAssetKind[]): Promise<Partial<Record<TenantAssetKind, string>>> {
  const rows = await core.db
    .select({ kind: tenantAssets.kind, fileId: tenantAssets.fileId })
    .from(tenantAssets)
    .where(and(eq(tenantAssets.tenantId, tenantId), ...(kinds ? [inArray(tenantAssets.kind, kinds)] : [])));
  const out: Partial<Record<TenantAssetKind, string>> = {};
  for (const r of rows) out[r.kind as TenantAssetKind] = r.fileId;
  return out;
}

/**
 * Public bootstrap payload for a tenant (§6.6). Also used server-side to inject
 * `window.__BOOTSTRAP__` into index.html. Asset URLs:
 * - `logoUrl` / `logoDarkUrl`: `/api/public/assets/logo|logo_dark?v=<version>` (null when not uploaded)
 * - `iconUrl`: `/icons/icon-192.png?v=<version>` (generated from initials when no icon was uploaded)
 */
export async function buildBootstrap(core: CoreContext, tenant: TenantContext): Promise<BootstrapResponse> {
  const [theme, assets, modules] = await Promise.all([
    loadTenantTheme(core.db, tenant.id),
    loadTenantAssetIds(core, tenant.id, ['logo', 'logo_dark', 'icon_192']),
    core.modules.publicModules(tenant.id),
  ]);
  // Live module state (`publicState`, e.g. WhatsApp connected) on top of the public settings.
  for (const entry of modules) {
    const def = core.registry.get(entry.key);
    if (!def?.publicState) continue;
    try {
      entry.settings = { ...entry.settings, ...(await def.publicState(createModuleContext(core, def.key), tenant.id)) };
    } catch (err) {
      core.logger.error({ err, module: def.key }, 'publicState failed');
    }
  }
  return {
    kind: 'tenant',
    tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name, timezone: tenant.timezone },
    theme,
    assets: {
      logoUrl: assets.logo ? `/api/public/assets/logo?v=${fileVersion(assets.logo)}` : null,
      logoDarkUrl: assets.logo_dark ? `/api/public/assets/logo_dark?v=${fileVersion(assets.logo_dark)}` : null,
      iconUrl: `/icons/icon-192.png?v=${assets.icon_192 ? fileVersion(assets.icon_192) : themeIconVersion(theme)}`,
    },
    modules,
    push: { publicKey: core.push.publicKey ?? null },
    uploads: { maxMb: core.env.UPLOAD_MAX_MB },
  };
}

/**
 * Neutral payload for PLATFORM_HOST when it is not a clinic domain: only the `/plataforma` routes
 * are meaningful there. Placeholder tenant (nil id, slug `plataforma`), default theme, no modules.
 */
export function buildPlatformBootstrap(): BootstrapResponse {
  return {
    kind: 'platform',
    tenant: { id: PLATFORM_TENANT_ID, slug: 'plataforma', name: PLATFORM_THEME.brand.name, timezone: DEFAULT_TIMEZONE },
    theme: PLATFORM_THEME,
    assets: { logoUrl: null, logoDarkUrl: null, iconUrl: `/icons/icon-192.png?v=${themeIconVersion(PLATFORM_THEME)}` },
    modules: [],
    push: { publicKey: null },
  };
}
