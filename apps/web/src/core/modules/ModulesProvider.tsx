import type { BootstrapModule, ModuleKey } from '@jornada/shared';
import { type ReactNode, createContext, useContext, useMemo } from 'react';
import { selectEnabledModules } from './registry';
import type { WebModuleDefinition } from './types';

export interface ModulesContextValue {
  /** Every web module in the codebase (`src/modules/index.ts`). */
  registered: readonly WebModuleDefinition[];
  /** Registered ∩ enabled for this tenant, in registry order. */
  enabled: readonly WebModuleDefinition[];
  isEnabled(key: ModuleKey): boolean;
  /** Public settings of an enabled module (bootstrap `modules[].settings`), `{}` when absent. */
  settings(key: ModuleKey): Record<string, unknown>;
}

const EMPTY: ModulesContextValue = {
  registered: [],
  enabled: [],
  isEnabled: () => false,
  settings: () => ({}),
};

const ModulesContext = createContext<ModulesContextValue>(EMPTY);

export interface ModulesProviderProps {
  registered: readonly WebModuleDefinition[];
  /** Bootstrap `modules` (only enabled ones are listed by the API). */
  bootstrapModules: readonly BootstrapModule[];
  children: ReactNode;
}

export function ModulesProvider({ registered, bootstrapModules, children }: ModulesProviderProps) {
  const value = useMemo<ModulesContextValue>(() => {
    const settingsByKey = new Map<ModuleKey, Record<string, unknown>>(bootstrapModules.map((m) => [m.key, m.settings ?? {}]));
    const enabled = selectEnabledModules(registered, new Set(settingsByKey.keys()));
    const enabledKeys = new Set(enabled.map((m) => m.key));
    return {
      registered,
      enabled,
      isEnabled: (key) => enabledKeys.has(key),
      settings: (key) => settingsByKey.get(key) ?? {},
    };
  }, [registered, bootstrapModules]);
  return <ModulesContext.Provider value={value}>{children}</ModulesContext.Provider>;
}

/** Registered + enabled modules for the current tenant. */
export function useModules(): ModulesContextValue {
  return useContext(ModulesContext);
}

/** Enabled module definitions (registry order). */
export function useEnabledModules(): readonly WebModuleDefinition[] {
  return useContext(ModulesContext).enabled;
}

/** `useModuleEnabled('chat')` — true when the module is enabled for the tenant (and registered on the web). */
export function useModuleEnabled(key: ModuleKey): boolean {
  return useContext(ModulesContext).isEnabled(key);
}

/** Public settings of a module from the bootstrap (`publicSettings` on the API). */
export function useModuleSettings<T extends Record<string, unknown> = Record<string, unknown>>(key: ModuleKey): T {
  return useContext(ModulesContext).settings(key) as T;
}
