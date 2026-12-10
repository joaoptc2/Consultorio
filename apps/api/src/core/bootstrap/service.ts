import { and, eq, inArray } from 'drizzle-orm';
import { type BootstrapResponse, type ThemeConfig, type TenantAssetKind } from '@jornada/shared';
import type { CoreContext } from '../context.js';
import { sha256 } from '../crypto/index.js';
import { tenantAssets } from '../db/schema.js';
import { loadTenantTheme } from '../tenancy/theme.js';
import type { TenantContext } from '../tenancy/types.js';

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

/** Version string for cache-busting generated icons (changes when brand/primary color change). */
export function themeIconVersion(theme: ThemeConfig): string {
  return sha256(`${theme.brand.shortName}|${theme.colors.primary}|${theme.colors.primaryFg}|${theme.pwa.backgroundColor}`).slice(0, 10);
}

/**
 * Public bootstrap payload for a tenant (§6.6). Also used server-side to inject
 * `window.__BOOTSTRAP__` into index.html. Asset URLs:
 * - `logoUrl` / `logoDarkUrl`: `/api/public/assets/logo|logo_dark?v=<fileId>` (null when not uploaded)
 * - `iconUrl`: `/icons/icon-192.png?v=<version>` (generated from initials when no icon was uploaded)
 */
export async function buildBootstrap(core: CoreContext, tenant: TenantContext): Promise<BootstrapResponse> {
  const [theme, assets, modules] = await Promise.all([
    loadTenantTheme(core.db, tenant.id),
    loadTenantAssetIds(core, tenant.id, ['logo', 'logo_dark', 'icon_192']),
    core.modules.publicModules(tenant.id),
  ]);
  const short = (id: string) => id.replace(/-/g, '').slice(0, 12);
  return {
    tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name, timezone: tenant.timezone },
    theme,
    assets: {
      logoUrl: assets.logo ? `/api/public/assets/logo?v=${short(assets.logo)}` : null,
      logoDarkUrl: assets.logo_dark ? `/api/public/assets/logo_dark?v=${short(assets.logo_dark)}` : null,
      iconUrl: `/icons/icon-192.png?v=${assets.icon_192 ? short(assets.icon_192) : themeIconVersion(theme)}`,
    },
    modules,
    push: { publicKey: core.push.publicKey ?? core.env.VAPID_PUBLIC_KEY ?? null },
  };
}
