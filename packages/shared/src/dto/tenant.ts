import { z } from 'zod';
import { ModuleKeySchema } from '../modules.js';
import { ThemeConfigSchema } from '../theme.js';
import { IsoDateTime } from './common.js';

export const TENANT_STATUSES = ['active', 'suspended'] as const;
export const TenantStatusSchema = z.enum(TENANT_STATUSES);
export type TenantStatus = z.infer<typeof TenantStatusSchema>;

export const TENANT_ASSET_KINDS = [
  'logo',
  'logo_dark',
  'icon_source',
  'icon_192',
  'icon_512',
  'icon_maskable_512',
  'apple_touch_180',
  'favicon_32',
] as const;
export const TenantAssetKindSchema = z.enum(TENANT_ASSET_KINDS);
export type TenantAssetKind = z.infer<typeof TenantAssetKindSchema>;

export const DEFAULT_TIMEZONE = 'America/Sao_Paulo';

/** Public tenant identity (bootstrap, /me). */
export const TenantPublicSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  timezone: z.string(),
});
export type TenantPublic = z.infer<typeof TenantPublicSchema>;

export const TenantSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/, 'Use letras minúsculas, números e hífen (até 40)');

/** Lowercase hostname without port/scheme (e.g. `app.clinica.com.br`, `localhost`). */
export const DomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .transform((v) => v.replace(/\.$/, ''))
  .pipe(
    z
      .string()
      .max(253)
      .regex(
        /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/,
        'Domínio inválido (ex.: app.suaclinica.com.br)',
      ),
  );

export const TimezoneSchema = z
  .string()
  .min(1)
  .max(64)
  .refine((tz) => {
    try {
      new Intl.DateTimeFormat('pt-BR', { timeZone: tz });
      return true;
    } catch {
      return false;
    }
  }, 'Fuso horário inválido');

export const TenantDomainDtoSchema = z.object({
  id: z.uuid(),
  domain: z.string(),
  isPrimary: z.boolean(),
});
export type TenantDomainDto = z.infer<typeof TenantDomainDtoSchema>;

export const TenantModuleDtoSchema = z.object({
  key: ModuleKeySchema,
  enabled: z.boolean(),
  settings: z.record(z.string(), z.unknown()),
});
export type TenantModuleDto = z.infer<typeof TenantModuleDtoSchema>;

/** Uploaded/generated brand asset of a tenant (platform admin view). */
export const TenantAssetDtoSchema = z.object({
  kind: TenantAssetKindSchema,
  /** Preview URL for the platform admin (`/api/platform/tenants/:id/assets/:kind?v=...`). */
  url: z.string(),
  mime: z.string(),
  size: z.number().int(),
  updatedAt: IsoDateTime,
});
export type TenantAssetDto = z.infer<typeof TenantAssetDtoSchema>;

/** Clinic administrator (role `admin`) as seen by the platform admin. */
export const ClinicAdminDtoSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  status: z.enum(['invited', 'active', 'disabled']),
  lastLoginAt: IsoDateTime.nullable(),
});
export type ClinicAdminDto = z.infer<typeof ClinicAdminDtoSchema>;

/** Platform admin: tenant list row. */
export const TenantSummaryDtoSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  status: TenantStatusSchema,
  timezone: z.string(),
  primaryDomain: z.string().nullable(),
  domains: z.array(TenantDomainDtoSchema),
  enabledModules: z.array(ModuleKeySchema),
  /** Users that are not disabled. */
  counts: z.object({ patients: z.number().int(), staff: z.number().int() }),
  createdAt: IsoDateTime,
});
export type TenantSummaryDto = z.infer<typeof TenantSummaryDtoSchema>;

/** Platform admin: tenant detail. */
export const TenantDetailDtoSchema = TenantSummaryDtoSchema.extend({
  theme: ThemeConfigSchema,
  modules: z.array(TenantModuleDtoSchema),
  assets: z.array(TenantAssetDtoSchema),
  clinicAdmins: z.array(ClinicAdminDtoSchema),
  updatedAt: IsoDateTime,
});
export type TenantDetailDto = z.infer<typeof TenantDetailDtoSchema>;

/** First clinic administrator created together with the tenant (receives an invite link). */
export const ClinicAdminInputSchema = z.object({
  name: z.string().trim().min(2, 'Informe o nome').max(120),
  email: z.string().trim().toLowerCase().pipe(z.email('E-mail inválido').max(254)),
  phone: z
    .string()
    .trim()
    .max(30)
    .regex(/^[+\d\s().-]*$/, 'Telefone inválido')
    .nullable()
    .optional(),
});
export type ClinicAdminInput = z.input<typeof ClinicAdminInputSchema>;

/**
 * `POST /api/platform/tenants`. `primaryDomain` (when given) becomes the primary domain and
 * `domains` are extra domains; without `primaryDomain` the first of `domains` is the primary.
 * `modules` must include their dependencies. `admin` creates the first clinic admin (invited).
 */
export const CreateTenantBodySchema = z.object({
  slug: TenantSlugSchema,
  name: z.string().trim().min(2).max(120),
  timezone: TimezoneSchema.default(DEFAULT_TIMEZONE),
  primaryDomain: DomainSchema.optional(),
  domains: z.array(DomainSchema).max(20).default([]),
  modules: z.array(ModuleKeySchema).default([]),
  admin: ClinicAdminInputSchema.optional(),
});
export type CreateTenantBody = z.input<typeof CreateTenantBodySchema>;

export const UpdateTenantBodySchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  timezone: TimezoneSchema.optional(),
  status: TenantStatusSchema.optional(),
});
export type UpdateTenantBody = z.infer<typeof UpdateTenantBodySchema>;

export const AddDomainBodySchema = z.object({
  domain: DomainSchema,
  isPrimary: z.boolean().default(false),
});
export type AddDomainBody = z.input<typeof AddDomainBodySchema>;

export const UpdateTenantModuleBodySchema = z.object({
  enabled: z.boolean().optional(),
  settings: z.record(z.string(), z.unknown()).optional(),
});
export type UpdateTenantModuleBody = z.infer<typeof UpdateTenantModuleBodySchema>;
