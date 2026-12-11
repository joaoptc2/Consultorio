import {
  type BootstrapModule,
  type BootstrapResponse,
  ModuleKeySchema,
  type TenantPublic,
  TenantPublicSchema,
  type ThemeConfig,
  defaultTheme,
  parseThemeSafe,
} from '@jornada/shared';
import { ApiError, api } from '../api/client';
import { endpoints } from '../api/endpoints';

/**
 * Bootstrap as used by the web app. `tenant` is null only in "platform mode": the API answered
 * `kind: 'platform'` (PLATFORM_HOST, DECISIONS B1 — its placeholder tenant is ignored) or the host is
 * not a clinic and the path is `/plataforma`. The app then runs only the platform routes.
 */
export interface AppBootstrap {
  tenant: TenantPublic | null;
  theme: ThemeConfig;
  assets: BootstrapResponse['assets'];
  modules: BootstrapModule[];
  push: { publicKey: string | null };
  /** Server upload limit in MB (`UPLOAD_MAX_MB`); absent → `DEFAULT_UPLOAD_MAX_MB`. */
  uploads?: { maxMb: number };
}

export type BootFailureReason = 'tenant-not-found' | 'tenant-suspended' | 'network' | 'unknown';

export type BootResult = { kind: 'ready'; data: AppBootstrap } | { kind: 'error'; reason: BootFailureReason; message?: string };

declare global {
  interface Window {
    /** Injected by the API in index.html (same payload as GET /api/public/bootstrap). */
    __BOOTSTRAP__?: unknown;
  }
}

const DEFAULT_ASSETS: BootstrapResponse['assets'] = { logoUrl: null, logoDarkUrl: null, iconUrl: '/icons/icon-192.png' };

/** Neutral payload for platform mode (no tenant). */
export function platformBootstrap(theme: ThemeConfig = defaultTheme): AppBootstrap {
  return { tenant: null, theme, assets: DEFAULT_ASSETS, modules: [], push: { publicKey: null } };
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/**
 * Validates/normalizes a raw bootstrap payload. Never throws for a bad theme (falls back to
 * defaults) or unknown module keys (ignored). Returns null when the shape is unusable.
 */
export function normalizeBootstrap(raw: unknown): AppBootstrap | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const platform = r.kind === 'platform' || r.tenant === null;
  const tenantParsed = platform ? null : TenantPublicSchema.safeParse(r.tenant);
  const tenant = tenantParsed?.success ? tenantParsed.data : null;
  if (!platform && !tenant) return null;

  const assetsRaw = (r.assets && typeof r.assets === 'object' ? r.assets : {}) as Record<string, unknown>;
  const modulesRaw = Array.isArray(r.modules) ? r.modules : [];
  const modules: BootstrapModule[] = [];
  for (const m of modulesRaw) {
    if (!m || typeof m !== 'object') continue;
    const key = ModuleKeySchema.safeParse((m as { key?: unknown }).key);
    if (!key.success) continue;
    const settings = (m as { settings?: unknown }).settings;
    modules.push({
      key: key.data,
      settings: settings && typeof settings === 'object' && !Array.isArray(settings) ? (settings as Record<string, unknown>) : {},
    });
  }
  const pushRaw = (r.push && typeof r.push === 'object' ? r.push : {}) as Record<string, unknown>;
  const uploadsRaw = (r.uploads && typeof r.uploads === 'object' ? r.uploads : {}) as Record<string, unknown>;
  const maxMb = uploadsRaw.maxMb;

  return {
    tenant,
    theme: parseThemeSafe(r.theme),
    assets: {
      logoUrl: str(assetsRaw.logoUrl),
      logoDarkUrl: str(assetsRaw.logoDarkUrl),
      iconUrl: str(assetsRaw.iconUrl) ?? DEFAULT_ASSETS.iconUrl,
    },
    modules: platform ? [] : modules,
    push: { publicKey: platform ? null : str(pushRaw.publicKey) },
    ...(typeof maxMb === 'number' && Number.isInteger(maxMb) && maxMb > 0 ? { uploads: { maxMb } } : {}),
  };
}

export function isPlatformPath(pathname: string): boolean {
  return pathname === '/plataforma' || pathname.startsWith('/plataforma/');
}

/**
 * Loads the bootstrap: `window.__BOOTSTRAP__` (production, injected by the API) or
 * `GET /api/public/bootstrap` (dev). `kind: 'platform'` (PLATFORM_HOST) → platform mode on any path
 * (the router sends everything to `/plataforma`); a host without clinic → platform mode only on
 * `/plataforma` paths, "clinic not found" elsewhere.
 */
export async function loadBootstrap(pathname: string = window.location.pathname): Promise<BootResult> {
  const injected = typeof window !== 'undefined' ? window.__BOOTSTRAP__ : undefined;
  if (injected !== undefined && injected !== null) {
    const normalized = normalizeBootstrap(injected);
    if (normalized) return { kind: 'ready', data: normalized };
  }

  try {
    const raw = await api.get<unknown>(endpoints.bootstrap, { skipRefresh: true });
    const normalized = normalizeBootstrap(raw);
    if (!normalized) return { kind: 'error', reason: 'unknown' };
    return { kind: 'ready', data: normalized };
  } catch (error) {
    if (error instanceof ApiError) {
      const noTenant = error.code === 'TENANT_NOT_FOUND' || error.code === 'TENANT_SUSPENDED';
      if (noTenant && isPlatformPath(pathname)) return { kind: 'ready', data: platformBootstrap() };
      if (error.code === 'TENANT_NOT_FOUND') return { kind: 'error', reason: 'tenant-not-found', message: error.message };
      if (error.code === 'TENANT_SUSPENDED') return { kind: 'error', reason: 'tenant-suspended', message: error.message };
      if (error.status === 0) return { kind: 'error', reason: 'network' };
      return { kind: 'error', reason: 'unknown', message: error.message };
    }
    return { kind: 'error', reason: 'unknown' };
  }
}
