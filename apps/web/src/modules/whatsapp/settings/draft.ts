/**
 * Pure logic of the WhatsApp settings editor (clinic page and platform panel): normalisation with
 * the shared zod schema, diff of changed keys, client validation and server error mapping. Errors
 * are keyed by dotted path (`optOutKeywords`, `optOutKeywords.2`).
 */
import { WHATSAPP_CLINIC_EDITABLE_SETTINGS, type WhatsAppSettings, WhatsAppSettingsSchema } from '@jornada/shared';

export type WhatsAppSettingsErrors = Record<string, string>;

export const WHATSAPP_SETTINGS_KEYS = WHATSAPP_CLINIC_EDITABLE_SETTINGS;

/** Suggested auto reply when the admin turns it on (editable). */
export const DEFAULT_UNKNOWN_AUTO_REPLY =
  'Olá! Recebemos sua mensagem. Ainda não encontramos seu cadastro por este número; nossa equipe vai verificar e responder em breve.';

const DEFAULTS: WhatsAppSettings = WhatsAppSettingsSchema.parse({});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Turns stored settings (possibly partial or with invalid values) into complete `WhatsAppSettings`:
 * valid keys are kept, invalid or missing ones fall back to the defaults (per key).
 */
export function normalizeWhatsAppSettings(input: unknown): WhatsAppSettings {
  const source = isRecord(input) ? input : {};
  const whole = WhatsAppSettingsSchema.safeParse(source);
  if (whole.success) return whole.data;
  const out: Record<string, unknown> = { ...DEFAULTS };
  for (const key of WHATSAPP_SETTINGS_KEYS) {
    if (!(key in source)) continue;
    const single = WhatsAppSettingsSchema.safeParse({ [key]: source[key] });
    if (single.success) out[key] = single.data[key];
  }
  return out as WhatsAppSettings;
}

function same(a: unknown, b: unknown): boolean {
  return JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
}

/** Keys whose value differs between the draft and the saved settings → partial PUT body. */
export function diffWhatsAppSettings(draft: WhatsAppSettings, saved: WhatsAppSettings): Partial<WhatsAppSettings> {
  const out: Record<string, unknown> = {};
  for (const key of WHATSAPP_SETTINGS_KEYS) {
    if (!same(draft[key], saved[key])) out[key] = draft[key];
  }
  return out as Partial<WhatsAppSettings>;
}

/** Validates a draft with the shared schema (same rules as the API). Empty object = valid. */
export function validateWhatsAppSettings(draft: WhatsAppSettings): WhatsAppSettingsErrors {
  const result = WhatsAppSettingsSchema.safeParse(draft);
  if (result.success) return {};
  const errors: WhatsAppSettingsErrors = {};
  for (const issue of result.error.issues) {
    const path = issue.path.map(String).join('.');
    if (path && !errors[path]) errors[path] = issue.message;
  }
  return errors;
}

/**
 * Maps API validation details (`[{ path: 'body.optOutKeywords.0', message }]` or `{ fields: [...] }`
 * for forbidden keys) to editor errors.
 */
export function whatsappSettingsErrorsFromDetails(details: unknown, forbiddenMessage: string): WhatsAppSettingsErrors {
  const errors: WhatsAppSettingsErrors = {};
  const known = new Set<string>(WHATSAPP_SETTINGS_KEYS);
  if (Array.isArray(details)) {
    for (const issue of details as unknown[]) {
      if (!isRecord(issue) || typeof issue.message !== 'string') continue;
      const raw = issue.path;
      const segments = (Array.isArray(raw) ? raw.map(String) : typeof raw === 'string' ? raw.split('.') : []).filter(
        (s) => s !== 'body' && s !== 'settings',
      );
      const start = segments.findIndex((s) => known.has(s));
      if (start === -1) continue;
      errors[segments.slice(start).join('.')] ??= issue.message;
    }
  } else if (isRecord(details) && Array.isArray(details.fields)) {
    for (const field of details.fields) {
      if (typeof field === 'string' && known.has(field)) errors[field] = forbiddenMessage;
    }
  }
  return errors;
}

/** First error under a path prefix (`optOutKeywords` → any keyword error). */
export function errorUnder(errors: WhatsAppSettingsErrors, prefix: string): string | undefined {
  if (errors[prefix]) return errors[prefix];
  const key = Object.keys(errors).find((k) => k.startsWith(`${prefix}.`));
  return key ? errors[key] : undefined;
}
