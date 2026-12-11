import { z } from 'zod';
import { PermissionSchema, RoleSchema } from '../roles.js';
import { EmailSchema, IsoDateTime, PasswordSchema, PersonNameSchema, PhoneSchema } from './common.js';
import { LegalDocumentRefSchema } from './privacy.js';
import { TenantPublicSchema } from './tenant.js';

/**
 * Non-secret cookies (readable by JavaScript, value `1`) set next to the httpOnly session cookies:
 * they only tell the web app that a session *may* exist, so an anonymous visit does not fire a
 * `/me` request that is bound to answer 401. Never used for authorization.
 */
export const SESSION_HINT_COOKIE = 'jr_s';
export const PLATFORM_SESSION_HINT_COOKIE = 'jr_ps';

export const LoginBodySchema = z.object({
  email: EmailSchema,
  password: z.string().min(1, 'Informe a senha').max(200),
});
export type LoginBody = z.infer<typeof LoginBodySchema>;

/** Logged-in tenant user as returned by the API. */
export const AuthUserDtoSchema = z.object({
  id: z.uuid(),
  tenantId: z.uuid(),
  role: RoleSchema,
  name: z.string(),
  email: z.string(),
  phone: z.string().nullable(),
  jobTitle: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  isProfessional: z.boolean(),
  color: z.string().nullable(),
});
export type AuthUserDto = z.infer<typeof AuthUserDtoSchema>;

/** `GET /api/auth/me`, `GET /api/me`, and the response of login / invite accept. */
export const MeResponseSchema = z.object({
  user: AuthUserDtoSchema,
  permissions: z.array(PermissionSchema),
  tenant: TenantPublicSchema,
});
export type MeResponse = z.infer<typeof MeResponseSchema>;

/** `GET /api/auth/invite/:token` */
export const InviteViewSchema = z.object({
  name: z.string(),
  email: z.string(),
  role: RoleSchema,
  tenantName: z.string(),
  expiresAt: IsoDateTime,
  /** Patients must accept the terms/privacy policy (LGPD) when creating the password. */
  requiresConsent: z.boolean(),
  /** Versions shown on the page (`GET /api/public/legal`); empty for team invites. */
  documents: z.array(LegalDocumentRefSchema),
  /** Phone registered by the clinic (E.164), for optional module fields (e.g. WhatsApp opt-in). */
  phoneE164: z.string().nullable().optional(),
});
export type InviteView = z.infer<typeof InviteViewSchema>;

/**
 * Optional values of modules collected on the invite page (slot `auth.invite.fields`), by module
 * key — e.g. `{ whatsapp: { optIn: true, textVersion: '2026-12' } }`. Small JSON only (≤ 10 modules,
 * ≤ 2 KB in total); delivered as-is in the `user.invite.accepted` event, each module validates its own.
 */
export const InviteExtensionsSchema = z
  .record(z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, 'Módulo inválido'), z.unknown())
  .refine((v) => Object.keys(v).length <= 10, 'Campos demais')
  .refine((v) => JSON.stringify(v).length <= 2048, 'Campos grandes demais');
export type InviteExtensions = z.infer<typeof InviteExtensionsSchema>;

/** `POST /api/auth/invite/:token/accept` */
export const AcceptInviteBodySchema = z.object({
  password: PasswordSchema,
  acceptTerms: z.boolean().optional(),
  /** Document versions the patient read; a newer version published meanwhile answers 409 `LEGAL_VERSION_CHANGED`. */
  documents: z.array(LegalDocumentRefSchema).max(2).optional(),
  /** Optional module fields of the invite page (slot `auth.invite.fields`). */
  extensions: InviteExtensionsSchema.optional(),
});
export type AcceptInviteBody = z.infer<typeof AcceptInviteBodySchema>;

/** `POST /api/auth/forgot-password` */
export const ForgotPasswordBodySchema = z.object({ email: EmailSchema });
export type ForgotPasswordBody = z.infer<typeof ForgotPasswordBodySchema>;

/** `GET /api/auth/reset-password/:token` */
export const ResetTokenViewSchema = z.object({
  name: z.string(),
  email: z.string(),
  expiresAt: IsoDateTime,
});
export type ResetTokenView = z.infer<typeof ResetTokenViewSchema>;

/** `POST /api/auth/reset-password` */
export const ResetPasswordBodySchema = z.object({
  token: z.string().min(10).max(200),
  password: PasswordSchema,
});
export type ResetPasswordBody = z.infer<typeof ResetPasswordBodySchema>;

/** `PATCH /api/me` */
export const UpdateProfileBodySchema = z.object({
  name: PersonNameSchema.optional(),
  phone: PhoneSchema.nullable().optional(),
  avatarFileId: z.uuid().nullable().optional(),
});
export type UpdateProfileBody = z.input<typeof UpdateProfileBodySchema>;

/** `POST /api/me/password` */
export const ChangePasswordBodySchema = z.object({
  currentPassword: z.string().min(1).max(200),
  newPassword: PasswordSchema,
});
export type ChangePasswordBody = z.infer<typeof ChangePasswordBodySchema>;

// ---------------------------------------------------------------- platform admin

export const PlatformLoginBodySchema = LoginBodySchema;
export type PlatformLoginBody = LoginBody;

export const PlatformAdminDtoSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  name: z.string(),
});
export type PlatformAdminDto = z.infer<typeof PlatformAdminDtoSchema>;

/** `GET /api/platform/auth/me` and platform login response. */
export const PlatformMeResponseSchema = z.object({ admin: PlatformAdminDtoSchema });
export type PlatformMeResponse = z.infer<typeof PlatformMeResponseSchema>;
