import { z } from 'zod';
import { toE164 } from '../phone.js';

/** ISO-8601 datetime string in UTC (what the API sends for every timestamp). */
export const IsoDateTime = z.string();
/** Calendar date `YYYY-MM-DD`. */
export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Data inválida (AAAA-MM-DD)');

export const UuidSchema = z.uuid();
export const IdParamsSchema = z.object({ id: z.uuid() });
export type IdParams = z.infer<typeof IdParamsSchema>;

export const OkResponseSchema = z.object({ ok: z.literal(true) });
export type OkResponse = z.infer<typeof OkResponseSchema>;

export const PaginationQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

export function paginatedSchema<T extends z.ZodType>(item: T) {
  return z.object({
    items: z.array(item),
    total: z.number().int(),
    page: z.number().int(),
    pageSize: z.number().int(),
  });
}
export interface Paginated<T> {
  items: T[];
  total: number;
  page: number;
  pageSize: number;
}

/** `?flag=true|false|1|0` querystring boolean (z.coerce.boolean() treats "false" as true). */
export const QueryBoolean = z
  .union([z.boolean(), z.enum(['true', 'false', '1', '0'])])
  .transform((v) => v === true || v === 'true' || v === '1');

export const EmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email('E-mail inválido').max(254));

export const PasswordSchema = z
  .string()
  .min(8, 'A senha deve ter pelo menos 8 caracteres')
  .max(200, 'Senha muito longa');

export const PersonNameSchema = z.string().trim().min(2, 'Informe o nome').max(120);

/**
 * Phone as typed by the user. Output kept as before (digits, with the leading `+` when typed), but
 * the number must be convertible to E.164 by `toE164` (Brazilian numbers validated; see
 * `phone.ts`) — the API derives `users.phone_e164` from it.
 */
export const PhoneSchema = z
  .string()
  .trim()
  .max(30)
  .regex(/^[+\d\s().-]*$/, 'Telefone inválido')
  .transform((v) => {
    const digits = v.replace(/\D/g, '');
    return digits.length === 0 ? null : (v.trim().startsWith('+') ? '+' : '') + digits;
  })
  .refine((v) => v === null || (v.replace('+', '').length >= 10 && v.replace('+', '').length <= 15 && toE164(v) !== null), 'Telefone inválido');

export const HexColorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Cor inválida (#RRGGBB)');
