import { DEFAULT_UPLOAD_MAX_MB, type TenantPublic } from '@jornada/shared';
import { type ReactNode, createContext, useContext } from 'react';
import type { AppBootstrap } from './bootstrap';

const BootstrapContext = createContext<AppBootstrap | null>(null);

export function TenantProvider({ bootstrap, children }: { bootstrap: AppBootstrap; children: ReactNode }) {
  return <BootstrapContext.Provider value={bootstrap}>{children}</BootstrapContext.Provider>;
}

/** Full bootstrap payload (tenant may be null in platform mode). */
export function useBootstrap(): AppBootstrap {
  const value = useContext(BootstrapContext);
  if (!value) throw new Error('useBootstrap must be used inside <TenantProvider>');
  return value;
}

/**
 * Current tenant `{ id, slug, name, timezone }`. Throws in platform mode (no tenant) — patient and
 * staff areas only exist when a tenant was resolved, so module code can rely on it.
 */
export function useTenant(): TenantPublic {
  const { tenant } = useBootstrap();
  if (!tenant) throw new Error('useTenant called without a tenant (platform mode)');
  return tenant;
}

/** Tenant or null (platform mode). */
export function useTenantOrNull(): TenantPublic | null {
  return useContext(BootstrapContext)?.tenant ?? null;
}

/** Tenant timezone (IANA), default America/Sao_Paulo in platform mode. */
export function useTimezone(): string {
  return useContext(BootstrapContext)?.tenant?.timezone ?? 'America/Sao_Paulo';
}

/** Upload limit in MB the server enforces (`UPLOAD_MAX_MB` from the bootstrap), else the default. */
export function useUploadMaxMb(): number {
  return useContext(BootstrapContext)?.uploads?.maxMb ?? DEFAULT_UPLOAD_MAX_MB;
}
