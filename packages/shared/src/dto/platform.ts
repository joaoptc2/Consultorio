import { z } from 'zod';
import { ModuleKeySchema } from '../modules.js';
import { ThemeConfigSchema } from '../theme.js';
import { EmailSchema, IsoDateTime, PasswordSchema, PersonNameSchema } from './common.js';
import { InviteResponseSchema } from './patient.js';
import {
  ClinicAdminDtoSchema,
  ClinicAdminInputSchema,
  TenantAssetDtoSchema,
  TenantDetailDtoSchema,
  TenantDomainDtoSchema,
  TenantStatusSchema,
  TenantSummaryDtoSchema,
} from './tenant.js';

/**
 * Platform admin API (`/api/platform/*`, cookie `jr_pat`). Every route answers 401 without a
 * platform session; when PLATFORM_HOST is set they only answer on that host (404 elsewhere).
 */

/** `GET /api/platform/tenants?q=&status=` */
export const TenantListQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  status: TenantStatusSchema.optional(),
});
export type TenantListQuery = z.input<typeof TenantListQuerySchema>;

export const TenantListResponseSchema = z.object({ items: z.array(TenantSummaryDtoSchema) });
export type TenantListResponse = z.infer<typeof TenantListResponseSchema>;

/** `POST /api/platform/tenants` → 201 */
export const CreateTenantResponseSchema = z.object({
  tenant: TenantDetailDtoSchema,
  /** Invite of the first clinic admin (null when `admin` was not sent). */
  adminInvite: InviteResponseSchema.nullable(),
});
export type CreateTenantResponse = z.infer<typeof CreateTenantResponseSchema>;

/** Domain routes (`POST/DELETE /api/platform/tenants/:id/domains...`) answer the full list. */
export const TenantDomainListResponseSchema = z.object({ items: z.array(TenantDomainDtoSchema) });
export type TenantDomainListResponse = z.infer<typeof TenantDomainListResponseSchema>;

export const TenantDomainParamsSchema = z.object({ id: z.uuid(), domainId: z.uuid() });

/** `PUT /api/platform/tenants/:id/theme` body is a full `ThemeConfig` (missing fields get defaults). */
export const ThemeResponseSchema = z.object({ theme: ThemeConfigSchema });
export type ThemeResponse = z.infer<typeof ThemeResponseSchema>;

/** Kinds accepted by `POST /api/platform/tenants/:id/assets/:kind` (icons are generated from `icon_source`). */
export const BRANDING_UPLOAD_KINDS = ['logo', 'logo_dark', 'icon_source'] as const;
export const BrandingUploadKindSchema = z.enum(BRANDING_UPLOAD_KINDS);
export type BrandingUploadKind = z.infer<typeof BrandingUploadKindSchema>;

/** Accepted formats for logos and the app icon (sniffed from the bytes). */
export const ALLOWED_BRANDING_MIME = ['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'] as const;
/** Minimum width/height (px) of the uploaded app icon (raster formats). */
export const ICON_SOURCE_MIN_SIZE = 512;

export const TenantAssetListResponseSchema = z.object({ items: z.array(TenantAssetDtoSchema) });
export type TenantAssetListResponse = z.infer<typeof TenantAssetListResponseSchema>;

/** `GET /api/platform/tenants/:id/modules` (catalog + state of every installed module). */
export const PlatformModuleDtoSchema = z.object({
  key: ModuleKeySchema,
  name: z.string(),
  description: z.string(),
  /** Modules that must be enabled before this one. */
  dependsOn: z.array(ModuleKeySchema),
  /** Installed modules that depend on this one. */
  dependents: z.array(ModuleKeySchema),
  enabled: z.boolean(),
  /** Parsed settings (defaults applied). */
  settings: z.record(z.string(), z.unknown()),
  /** Settings defaults (`settingsSchema.parse({})`). */
  defaults: z.record(z.string(), z.unknown()),
  /** Settings keys the clinic admin may edit in `/painel/configuracoes`. */
  clinicEditableSettings: z.array(z.string()),
  updatedAt: IsoDateTime.nullable(),
  /**
   * Live state of an enabled module (`publicState` of the API module, e.g. WhatsApp
   * `{ connected, displayPhone }`), null when disabled or the module has none. Never secrets.
   */
  state: z.record(z.string(), z.unknown()).nullable().optional(),
});
export type PlatformModuleDto = z.infer<typeof PlatformModuleDtoSchema>;

export const PlatformModuleListResponseSchema = z.object({ items: z.array(PlatformModuleDtoSchema) });
export type PlatformModuleListResponse = z.infer<typeof PlatformModuleListResponseSchema>;

export const TenantModuleParamsSchema = z.object({ id: z.uuid(), key: ModuleKeySchema });

/** `POST /api/platform/tenants/:id/admins` — creates (or re-invites) a clinic administrator. */
export const CreateClinicAdminBodySchema = ClinicAdminInputSchema;
export type CreateClinicAdminBody = z.input<typeof CreateClinicAdminBodySchema>;

export const CreateClinicAdminResponseSchema = z.object({
  user: ClinicAdminDtoSchema,
  invite: InviteResponseSchema,
});
export type CreateClinicAdminResponse = z.infer<typeof CreateClinicAdminResponseSchema>;

/** Platform operators (`/api/platform/admins`). */
export const PlatformAdminDetailDtoSchema = z.object({
  id: z.uuid(),
  email: z.string(),
  name: z.string(),
  lastLoginAt: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
});
export type PlatformAdminDetailDto = z.infer<typeof PlatformAdminDetailDtoSchema>;

export const PlatformAdminListResponseSchema = z.object({ items: z.array(PlatformAdminDetailDtoSchema) });
export type PlatformAdminListResponse = z.infer<typeof PlatformAdminListResponseSchema>;

export const CreatePlatformAdminBodySchema = z.object({
  name: PersonNameSchema,
  email: EmailSchema,
  password: PasswordSchema,
});
export type CreatePlatformAdminBody = z.infer<typeof CreatePlatformAdminBodySchema>;
