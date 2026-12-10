import { coreMessages } from './pt-BR';

export type Dictionary = Readonly<Record<string, string>>;
export type TranslateVars = Record<string, string | number | null | undefined>;

export interface Translate {
  (key: string, vars?: TranslateVars): string;
  /** Picks `<key>.one` when `count === 1`, else `<key>.other`; `{count}` is always available. */
  plural(key: string, count: number, vars?: TranslateVars): string;
  /** True when the key exists in the merged dictionary. */
  has(key: string): boolean;
}

/** Replaces `{name}` placeholders. Unknown placeholders are kept as-is; null/undefined become ''. */
export function interpolate(template: string, vars?: TranslateVars): string {
  if (!vars) return template;
  return template.replace(/\{(\w+)\}/g, (match, name: string) => {
    if (!(name in vars)) return match;
    const value = vars[name];
    return value === null || value === undefined ? '' : String(value);
  });
}

/**
 * Merges dictionaries with increasing precedence:
 * core pt-BR  <  module dictionaries (in the given order)  <  tenant `theme.copy`.
 * Empty strings in `copy` are ignored (they would blank the UI).
 */
export function mergeDictionaries(
  core: Dictionary,
  moduleDictionaries: readonly (Dictionary | undefined)[],
  copy?: Dictionary,
): Record<string, string> {
  const out: Record<string, string> = { ...core };
  for (const dict of moduleDictionaries) {
    if (dict) Object.assign(out, dict);
  }
  if (copy) {
    for (const [key, value] of Object.entries(copy)) {
      if (typeof value === 'string' && value.trim() !== '') out[key] = value;
    }
  }
  return out;
}

/** Creates `t(key, vars)` over a merged dictionary. Missing keys return the key itself. */
export function createTranslator(dictionary: Dictionary, defaultVars: TranslateVars = {}): Translate {
  const t = ((key: string, vars?: TranslateVars) => {
    const template = dictionary[key];
    if (template === undefined) {
      if (import.meta.env?.DEV && !import.meta.env?.VITEST) console.warn(`[i18n] missing key "${key}"`);
      return key;
    }
    return interpolate(template, { ...defaultVars, ...vars });
  }) as Translate;
  t.plural = (key, count, vars) => {
    const variant = count === 1 ? `${key}.one` : `${key}.other`;
    const resolved = dictionary[variant] !== undefined ? variant : key;
    return t(resolved, { count, ...vars });
  };
  t.has = (key) => dictionary[key] !== undefined;
  return t;
}

/** Translator with only the core dictionary (boot screens, outside providers, tests). */
export const coreT: Translate = createTranslator(coreMessages);
