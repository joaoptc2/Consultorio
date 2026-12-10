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

/** Platform admin: tenant list row. */
export const TenantSummaryDtoSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  status: TenantStatusSchema,
  timezone: z.string(),
  primaryDomain: z.string().nullable(),
  enabledModules: z.array(ModuleKeySchema),
  createdAt: IsoDateTime,
});
export type TenantSummaryDto = z.infer<typeof TenantSummaryDtoSchema>;

/** Platform admin: tenant detail. */
export const TenantDetailDtoSchema = TenantSummaryDtoSchema.extend({
  theme: ThemeConfigSchema,
  domains: z.array(TenantDomainDtoSchema),
  modules: z.array(TenantModuleDtoSchema),
  updatedAt: IsoDateTime,
});
export type TenantDetailDto = z.infer<typeof TenantDetailDtoSchema>;

export const CreateTenantBodySchema = z.object({
  slug: TenantSlugSchema,
  name: z.string().trim().min(2).max(120),
  timezone: TimezoneSchema.default(DEFAULT_TIMEZONE),
  domains: z.array(DomainSchema).max(20).default([]),
  modules: z.array(ModuleKeySchema).default([]),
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
