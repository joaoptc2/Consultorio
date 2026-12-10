/**
 * Generic module settings form — pure logic (no React).
 *
 * Module settings are free-form JSON validated by each module's Zod schema on the server. The UI
 * infers a field per key from the current value (or the default): string → text input, number →
 * number input, boolean → switch, arrays/objects → JSON textarea. Inputs are edited as text and
 * parsed back on submit, so half-typed numbers/JSON never corrupt the value.
 */

export type SettingsFieldKind = 'string' | 'text' | 'number' | 'boolean' | 'json';

export interface SettingsFieldDescriptor {
  key: string;
  kind: SettingsFieldKind;
  /** The field accepts null (current value or default is null) — an empty input saves null. */
  nullable: boolean;
  /** For `json`: the expected container type. */
  container?: 'array' | 'object';
}

/** Draft edited by the form: text for inputs/number/JSON, booleans for switches. */
export type SettingsDraft = Record<string, string | boolean>;

export type SettingsValues = Record<string, unknown>;

/** Strings longer than this (or multi-line) are edited in a textarea. */
const LONG_TEXT = 80;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function kindOf(value: unknown): { kind: SettingsFieldKind; container?: 'array' | 'object' } | null {
  if (typeof value === 'boolean') return { kind: 'boolean' };
  if (typeof value === 'number') return { kind: 'number' };
  if (typeof value === 'string') return { kind: value.includes('\n') || value.length > LONG_TEXT ? 'text' : 'string' };
  if (Array.isArray(value)) return { kind: 'json', container: 'array' };
  if (isPlainObject(value)) return { kind: 'json', container: 'object' };
  return null;
}

/**
 * Builds one descriptor per key. `keys` restricts/orders the fields (e.g. the clinic-editable
 * ones); otherwise every key of `values` and `defaults` is used, in insertion order.
 */
export function describeSettingsFields(
  values: SettingsValues,
  defaults: SettingsValues = {},
  keys?: readonly string[],
): SettingsFieldDescriptor[] {
  const order = keys ?? [...new Set([...Object.keys(values), ...Object.keys(defaults)])];
  return order.map((key) => {
    const value = values[key];
    const fallback = defaults[key];
    const inferred = kindOf(value) ?? kindOf(fallback);
    const nullable = value === null || fallback === null || value === undefined;
    if (!inferred) {
      // null/undefined everywhere: nothing to infer from — accept text (empty = null).
      return { key, kind: 'string', nullable: true };
    }
    // A string field that holds long text by default stays a textarea even when the value is short.
    const kind = inferred.kind === 'string' && kindOf(fallback)?.kind === 'text' ? 'text' : inferred.kind;
    return { key, kind, nullable, ...(inferred.container ? { container: inferred.container } : {}) };
  });
}

/** Value → draft entry. */
export function valueToDraft(field: SettingsFieldDescriptor, value: unknown): string | boolean {
  switch (field.kind) {
    case 'boolean':
      return value === true;
    case 'number':
      return typeof value === 'number' && Number.isFinite(value) ? String(value) : '';
    case 'json':
      return value === undefined || value === null ? '' : JSON.stringify(value, null, 2);
    default:
      return typeof value === 'string' ? value : value === undefined || value === null ? '' : String(value);
  }
}

export function toDraft(fields: readonly SettingsFieldDescriptor[], values: SettingsValues): SettingsDraft {
  const draft: SettingsDraft = {};
  for (const field of fields) draft[field.key] = valueToDraft(field, values[field.key]);
  return draft;
}

export interface ParsedSettings {
  values: SettingsValues;
  /** key → pt-BR error message. Empty when the draft is valid. */
  errors: Record<string, string>;
}

export const SETTINGS_ERRORS = {
  required: 'Campo obrigatório',
  number: 'Informe um número válido',
  json: 'JSON inválido',
  array: 'Informe uma lista em JSON (ex.: ["a", "b"])',
  object: 'Informe um objeto em JSON (ex.: {"chave": "valor"})',
} as const;

/** Draft → typed values. Invalid entries are reported in `errors` and left out of `values`. */
export function parseDraft(fields: readonly SettingsFieldDescriptor[], draft: SettingsDraft): ParsedSettings {
  const values: SettingsValues = {};
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const raw = draft[field.key];
    if (field.kind === 'boolean') {
      values[field.key] = raw === true;
      continue;
    }
    const text = typeof raw === 'string' ? raw : '';
    if (field.kind === 'number') {
      const trimmed = text.trim().replace(',', '.');
      if (trimmed === '') {
        if (field.nullable) values[field.key] = null;
        else errors[field.key] = SETTINGS_ERRORS.required;
        continue;
      }
      const n = Number(trimmed);
      if (!Number.isFinite(n)) errors[field.key] = SETTINGS_ERRORS.number;
      else values[field.key] = n;
      continue;
    }
    if (field.kind === 'json') {
      if (text.trim() === '') {
        if (field.nullable) values[field.key] = null;
        else errors[field.key] = SETTINGS_ERRORS.required;
        continue;
      }
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch (error) {
        const detail = error instanceof Error ? error.message : '';
        errors[field.key] = detail ? `${SETTINGS_ERRORS.json}: ${detail}` : SETTINGS_ERRORS.json;
        continue;
      }
      if (field.container === 'array' && !Array.isArray(parsed)) {
        errors[field.key] = SETTINGS_ERRORS.array;
        continue;
      }
      if (field.container === 'object' && !isPlainObject(parsed)) {
        errors[field.key] = SETTINGS_ERRORS.object;
        continue;
      }
      values[field.key] = parsed;
      continue;
    }
    // string / text
    values[field.key] = field.nullable && text.trim() === '' ? null : text;
  }
  return { values, errors };
}

/** Stable JSON (sorted object keys) for equality checks. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (isPlainObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** Keys of `next` whose value differs from `original` (the partial body sent to the API). */
export function diffSettings(original: SettingsValues, next: SettingsValues): SettingsValues {
  const patch: SettingsValues = {};
  for (const [key, value] of Object.entries(next)) {
    if (stableStringify(original[key]) !== stableStringify(value)) patch[key] = value;
  }
  return patch;
}

/** "businessHoursLabel" → "Business hours label" (fallback label when the module has no i18n). */
export function humanizeKey(key: string): string {
  const words = key
    .replace(/[_-]+/g, ' ')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Maps API validation details to field keys. Accepts `[{ path: 'body.settings.teamName' | 'teamName', message }]`
 * (400 VALIDATION_ERROR) and `{ fields: ['x'] }` (403 non-editable fields).
 */
export function settingsErrorsFromDetails(details: unknown, keys: readonly string[], forbiddenMessage: string): Record<string, string> {
  const out: Record<string, string> = {};
  const known = new Set(keys);
  if (Array.isArray(details)) {
    for (const issue of details as unknown[]) {
      if (!issue || typeof issue !== 'object') continue;
      const { path, message } = issue as { path?: unknown; message?: unknown };
      if (typeof path !== 'string' || typeof message !== 'string') continue;
      const segments = path.split('.').filter((s) => s !== 'body' && s !== 'settings');
      const key = segments.find((s) => known.has(s));
      if (key) out[key] ??= message;
    }
  } else if (details && typeof details === 'object' && Array.isArray((details as { fields?: unknown }).fields)) {
    for (const field of (details as { fields: unknown[] }).fields) {
      if (typeof field === 'string' && known.has(field)) out[field] = forbiddenMessage;
    }
  }
  return out;
}
