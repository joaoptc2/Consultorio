import { type ModuleKey } from '@jornada/shared';
import { type ReactNode, createContext, useContext, useMemo } from 'react';
import type { WebModuleDefinition } from '../modules/types';
import { coreMessages } from './pt-BR';
import { type Dictionary, type Translate, type TranslateVars, coreT, createTranslator, mergeDictionaries } from './translator';

const I18nContext = createContext<Translate>(coreT);

export interface I18nProviderProps {
  /** Registered web modules (their `i18n` dictionaries are merged in registry order). */
  modules: readonly WebModuleDefinition[];
  /** Tenant overrides (`theme.copy`), highest precedence. */
  copy?: Dictionary;
  /** Variables available to every string (`clinic`, `app`). */
  defaultVars?: TranslateVars;
  children: ReactNode;
}

export function I18nProvider({ modules, copy, defaultVars, children }: I18nProviderProps) {
  const t = useMemo(() => {
    const dictionary = mergeDictionaries(
      coreMessages,
      modules.map((m) => m.i18n),
      copy,
    );
    return createTranslator(dictionary, defaultVars);
  }, [modules, copy, defaultVars]);
  return <I18nContext.Provider value={t}>{children}</I18nContext.Provider>;
}

/** `const t = useT(); t('account.title'); t('home.greeting', { firstName }); t.plural('x', n)` */
export function useT(): Translate {
  return useContext(I18nContext);
}

export interface KnownI18nKey {
  key: string;
  /** Default pt-BR text (before tenant overrides). */
  defaultText: string;
  source: 'core' | ModuleKey;
}

/**
 * Every translatable key (core + every registered module), with its default text. Used by the
 * platform appearance editor to let the operator override texts (`theme.copy`).
 */
export function listKnownI18nKeys(modules: readonly WebModuleDefinition[]): KnownI18nKey[] {
  const out = new Map<string, KnownI18nKey>();
  for (const [key, defaultText] of Object.entries(coreMessages)) out.set(key, { key, defaultText, source: 'core' });
  for (const mod of modules) {
    for (const [key, defaultText] of Object.entries(mod.i18n ?? {})) out.set(key, { key, defaultText, source: mod.key });
  }
  return [...out.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/** Core keys only. */
export const CORE_I18N_KEYS: readonly string[] = Object.keys(coreMessages);
