import { z } from 'zod';
import { ModuleKeySchema } from '../modules.js';
import { IsoDateTime, PaginationQuerySchema, paginatedSchema } from './common.js';
import { TenantStatusSchema } from './tenant.js';

/**
 * Clinic admin API (`/api/admin/*`, role with `clinic.settings.manage` / `audit.read`).
 */

/**
 * `GET /api/admin/clinic` — read-only identity of the clinic for its administrators (name, address
 * domains, timezone). Appearance and domains are managed by the platform operator.
 */
export const ClinicInfoDtoSchema = z.object({
  id: z.uuid(),
  slug: z.string(),
  name: z.string(),
  timezone: z.string(),
  status: TenantStatusSchema,
  /** Primary domain first. */
  domains: z.array(z.object({ domain: z.string(), isPrimary: z.boolean() })),
  createdAt: IsoDateTime,
});
export type ClinicInfoDto = z.infer<typeof ClinicInfoDtoSchema>;

/** `GET /api/admin/modules` — modules enabled for the clinic. */
export const ClinicModuleDtoSchema = z.object({
  key: ModuleKeySchema,
  name: z.string(),
  description: z.string(),
  /** Parsed settings (defaults applied). Includes platform-only keys (read-only for the clinic). */
  settings: z.record(z.string(), z.unknown()),
  /** Keys the clinic admin may change with `PUT /api/admin/modules/:key/settings`. */
  clinicEditableSettings: z.array(z.string()),
});
export type ClinicModuleDto = z.infer<typeof ClinicModuleDtoSchema>;

export const ClinicModuleListResponseSchema = z.object({ items: z.array(ClinicModuleDtoSchema) });
export type ClinicModuleListResponse = z.infer<typeof ClinicModuleListResponseSchema>;

/**
 * `PUT /api/admin/modules/:key/settings` — partial settings (deep-merged and validated with the
 * module schema). Keys outside `clinicEditableSettings` → 403 FORBIDDEN (`details.fields`).
 */
export const UpdateClinicModuleSettingsBodySchema = z.record(z.string(), z.unknown());
export type UpdateClinicModuleSettingsBody = z.infer<typeof UpdateClinicModuleSettingsBodySchema>;

export const ModuleKeyParamsSchema = z.object({ key: ModuleKeySchema });

export const AUDIT_ACTOR_TYPES = ['user', 'platform_admin', 'system', 'anonymous'] as const;
export const AuditActorTypeSchema = z.enum(AUDIT_ACTOR_TYPES);

export const AuditLogDtoSchema = z.object({
  id: z.uuid(),
  actorType: AuditActorTypeSchema,
  actorId: z.uuid().nullable(),
  /** User name, "Plataforma" for platform operators, null for system/anonymous. */
  actorName: z.string().nullable(),
  action: z.string(),
  entity: z.string().nullable(),
  entityId: z.string().nullable(),
  metadata: z.record(z.string(), z.unknown()),
  ip: z.string().nullable(),
  createdAt: IsoDateTime,
});
export type AuditLogDto = z.infer<typeof AuditLogDtoSchema>;

/**
 * `GET /api/admin/audit-logs?page=&pageSize=&action=&actorId=&entity=&entityId=&from=&to=`
 * `action` matches exactly or by prefix when it ends with `.` or `*` (e.g. `patient.`).
 */
export const AuditLogListQuerySchema = PaginationQuerySchema.extend({
  action: z.string().trim().max(120).optional(),
  actorId: z.uuid().optional(),
  actorType: AuditActorTypeSchema.optional(),
  entity: z.string().trim().max(60).optional(),
  entityId: z.string().trim().max(120).optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
});
export type AuditLogListQuery = z.input<typeof AuditLogListQuerySchema>;

export const AuditLogListResponseSchema = paginatedSchema(AuditLogDtoSchema);
export type AuditLogListResponse = z.infer<typeof AuditLogListResponseSchema>;
