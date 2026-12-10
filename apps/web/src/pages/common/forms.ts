import type { z } from 'zod';
import { isApiError } from '@/core/api';

export type FieldErrors<K extends string = string> = Partial<Record<K, string>>;

/** First Zod issue message per top-level field (client-side validation with the shared schemas). */
export function zodFieldErrors(error: z.ZodError): FieldErrors {
  const out: FieldErrors = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? '');
    if (key && out[key] === undefined) out[key] = issue.message;
  }
  return out;
}

/** Field errors of an API VALIDATION_ERROR (`details: [{ path: 'body.email', message }]`). */
export function apiFieldErrors(error: unknown): FieldErrors {
  if (!isApiError(error)) return {};
  const out: FieldErrors = {};
  for (const [path, message] of Object.entries(error.fieldErrors)) {
    const key = path.split('.')[0] ?? path;
    out[key] ??= message;
  }
  return out;
}

/** `''` → null, otherwise the trimmed string. */
export function emptyToNull(value: string): string | null {
  const v = value.trim();
  return v === '' ? null : v;
}

/** Turns “Clínica São José!” into `clinica-sao-jose` (tenant slug suggestion). */
export function slugify(input: string, max = 40): string {
  return input
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, max)
    .replace(/-+$/g, '');
}
