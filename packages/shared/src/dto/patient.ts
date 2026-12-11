import { z } from 'zod';
import {
  EmailSchema,
  IsoDate,
  IsoDateTime,
  PaginationQuerySchema,
  PersonNameSchema,
  PhoneSchema,
  paginatedSchema,
} from './common.js';

export const USER_STATUSES = ['invited', 'active', 'disabled'] as const;
export const UserStatusSchema = z.enum(USER_STATUSES);
export type UserStatus = z.infer<typeof UserStatusSchema>;

export const USER_STATUS_LABELS: Record<UserStatus, string> = {
  invited: 'Convite pendente',
  active: 'Ativo',
  disabled: 'Desativado',
};

/** Validates a CPF (11 digits + check digits). Accepts formatted input; returns digits only. */
export function normalizeCpf(input: string): string | null {
  const digits = input.replace(/\D/g, '');
  if (digits.length !== 11 || /^(\d)\1{10}$/.test(digits)) return null;
  const calc = (len: number): number => {
    let sum = 0;
    for (let i = 0; i < len; i++) sum += Number(digits[i]) * (len + 1 - i);
    const rest = (sum * 10) % 11;
    return rest === 10 ? 0 : rest;
  };
  if (calc(9) !== Number(digits[9]) || calc(10) !== Number(digits[10])) return null;
  return digits;
}

export const CpfSchema = z
  .string()
  .trim()
  .transform((v, ctx) => {
    if (v === '') return null;
    const cpf = normalizeCpf(v);
    if (!cpf) {
      ctx.addIssue({ code: 'custom', message: 'CPF inválido' });
      return z.NEVER;
    }
    return cpf;
  });

export const PatientDtoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  /** `phone` normalized to E.164 (`+5511988887777`); null when there is no usable number. */
  phoneE164: z.string().nullable(),
  status: UserStatusSchema,
  birthDate: IsoDate.nullable(),
  cpf: z.string().nullable(),
  notes: z.string().nullable(),
  consentAt: IsoDateTime.nullable(),
  /** Set when an admin anonymized the patient (LGPD): identifiers erased, clinical records kept. */
  anonymizedAt: IsoDateTime.nullable(),
  avatarUrl: z.string().nullable(),
  lastLoginAt: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
});
export type PatientDto = z.infer<typeof PatientDtoSchema>;

/** `GET /api/patients?q=&status=&page=&pageSize=` */
export const PatientListQuerySchema = PaginationQuerySchema.extend({
  q: z.string().trim().max(100).optional(),
  status: UserStatusSchema.optional(),
});
export type PatientListQuery = z.input<typeof PatientListQuerySchema>;

/**
 * Item of the patient list/search (`GET /api/patients`): identification and contact only. CPF,
 * birth date, internal notes and consent stay on `GET /api/patients/:id` (audited `patient.view`) —
 * a list page must not work as a bulk export of sensitive data (LGPD data minimization).
 */
export const PatientListItemDtoSchema = PatientDtoSchema.pick({
  id: true,
  name: true,
  email: true,
  phone: true,
  status: true,
  avatarUrl: true,
  lastLoginAt: true,
  createdAt: true,
});
export type PatientListItemDto = z.infer<typeof PatientListItemDtoSchema>;

export const PatientListResponseSchema = paginatedSchema(PatientListItemDtoSchema);
export type PatientListResponse = z.infer<typeof PatientListResponseSchema>;

/** `POST /api/patients` */
export const CreatePatientBodySchema = z.object({
  name: PersonNameSchema,
  email: EmailSchema,
  phone: PhoneSchema.nullable().optional(),
  birthDate: IsoDate.nullable().optional(),
  cpf: CpfSchema.nullable().optional(),
  notes: z.string().trim().max(5000).nullable().optional(),
});
export type CreatePatientBody = z.input<typeof CreatePatientBodySchema>;

/**
 * `GET /api/patients/phone-lookup?phone=&excludeId=` (staff, `patients.read`): normalized number and
 * other patients of the clinic with the same line (Brazilian mobiles match with or without the 9th
 * digit). Used by the patient form to show the E.164 number and a duplicate warning before saving.
 * Audited (`patient.phone_lookup`, never the typed number).
 */
export const PatientPhoneLookupQuerySchema = z.object({
  phone: z.string().trim().max(30),
  /** The patient being edited (left out of the duplicates). */
  excludeId: z.uuid().optional(),
});
export type PatientPhoneLookupQuery = z.input<typeof PatientPhoneLookupQuerySchema>;

export const PatientPhoneDuplicateSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  status: UserStatusSchema,
});
export type PatientPhoneDuplicate = z.infer<typeof PatientPhoneDuplicateSchema>;

export const PatientPhoneLookupResponseSchema = z.object({
  /** E.164 form of the typed number; null when it is not a usable number. */
  phoneE164: z.string().nullable(),
  /** Other patients with the same number (max 10). */
  duplicates: z.array(PatientPhoneDuplicateSchema),
});
export type PatientPhoneLookupResponse = z.infer<typeof PatientPhoneLookupResponseSchema>;

/** `PATCH /api/patients/:id` */
export const UpdatePatientBodySchema = CreatePatientBodySchema.partial();
export type UpdatePatientBody = z.input<typeof UpdatePatientBodySchema>;

/**
 * `POST /api/patients/:id/invite` and `POST /api/staff/:id/invite`. For an account that was
 * already activated the link is a **recovery** link (password reset, no consent recorded): with
 * SMTP configured it goes only to the person's e-mail (`inviteUrl`/`whatsappUrl` null) so the team
 * never holds a link that sets the password of someone else's account.
 */
export const InviteResponseSchema = z.object({
  /** Null when the link was sent only to the person's e-mail (recovery of an active account). */
  inviteUrl: z.string().nullable(),
  /** True when the account was already active: the link resets the password (`/redefinir-senha/...`). */
  recovery: z.boolean(),
  /** `https://wa.me/<phone>?text=...` with a ready pt-BR message; null when the user has no phone. */
  whatsappUrl: z.string().nullable(),
  expiresAt: IsoDateTime,
  /** True when the invite was also sent by e-mail (SMTP configured). */
  emailed: z.boolean(),
});
export type InviteResponse = z.infer<typeof InviteResponseSchema>;
