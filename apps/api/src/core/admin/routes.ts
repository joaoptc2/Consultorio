import { and, asc, count, desc, eq, gte, like, lte, type SQL } from 'drizzle-orm';
import {
  AuditLogListQuerySchema,
  AuditLogListResponseSchema,
  type AuditLogDto,
  ClinicInfoDtoSchema,
  ClinicModuleDtoSchema,
  ClinicModuleListResponseSchema,
  MODULE_CATALOG,
  type ModuleKey,
  ModuleKeyParamsSchema,
  UpdateClinicModuleSettingsBodySchema,
} from '@jornada/shared';
import { auditActor } from '../audit/index.js';
import type { CoreContext } from '../context.js';
import { auditLogs, tenantDomains, tenants, users } from '../db/schema.js';
import { Errors } from '../http/errors.js';
import { requirePermission } from '../http/guards.js';
import type { ZodFastifyInstance } from '../modules/types.js';

const manageSettings = requirePermission('clinic.settings.manage');
const readAudit = requirePermission('audit.read');

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (m) => `\\${m}`);
}

/** Module as seen by the clinic admin: only the clinic-editable settings (platform-only fields stay hidden). */
async function clinicModule(core: CoreContext, tenantId: string, key: ModuleKey) {
  const def = core.registry.get(key)!;
  const editable = [...((def.clinicEditableSettings ?? []) as string[])];
  const all = await core.modules.getSettings<Record<string, unknown>>(tenantId, key);
  const settings: Record<string, unknown> = {};
  for (const field of editable) if (field in all) settings[field] = all[field];
  return {
    key,
    name: MODULE_CATALOG[key].name,
    description: MODULE_CATALOG[key].description,
    settings,
    clinicEditableSettings: editable,
  };
}

/**
 * Clinic admin API (`/api/admin/*`): module settings the clinic may edit and the audit log
 * (LGPD) of the clinic.
 */
export async function adminRoutes(app: ZodFastifyInstance): Promise<void> {
  const core = app.core;

  app.get('/api/admin/clinic', { onRequest: manageSettings, schema: { response: { 200: ClinicInfoDtoSchema } } }, async (request) => {
    const tenantId = request.tenant.id;
    const [tenant] = await core.db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    if (!tenant) throw Errors.notFound('Clínica não encontrada.');
    const domains = await core.db
      .select({ domain: tenantDomains.domain, isPrimary: tenantDomains.isPrimary })
      .from(tenantDomains)
      .where(eq(tenantDomains.tenantId, tenantId))
      .orderBy(desc(tenantDomains.isPrimary), asc(tenantDomains.domain));
    return {
      id: tenant.id,
      slug: tenant.slug,
      name: tenant.name,
      timezone: tenant.timezone,
      status: tenant.status === 'suspended' ? ('suspended' as const) : ('active' as const),
      domains,
      createdAt: tenant.createdAt.toISOString(),
    };
  });

  app.get('/api/admin/modules', { onRequest: manageSettings, schema: { response: { 200: ClinicModuleListResponseSchema } } }, async (request) => {
    const tenantId = request.tenant.id;
    const keys = await core.modules.enabledKeys(tenantId);
    return { items: await Promise.all(keys.map((key) => clinicModule(core, tenantId, key))) };
  });

  app.put(
    '/api/admin/modules/:key/settings',
    {
      onRequest: manageSettings,
      schema: { params: ModuleKeyParamsSchema, body: UpdateClinicModuleSettingsBodySchema, response: { 200: ClinicModuleDtoSchema } },
    },
    async (request) => {
      const tenantId = request.tenant.id;
      const key = request.params.key;
      if (!core.registry.has(key)) throw Errors.notFound('Módulo não instalado.');
      if (!(await core.modules.isEnabled(tenantId, key))) throw Errors.moduleDisabled();
      const patch = request.body;
      await core.modules.updateSettings(tenantId, key, patch, { clinicOnly: true });
      await core.audit.log({
        ...auditActor(request),
        action: 'clinic.module.settings_update',
        entity: 'module',
        entityId: key,
        metadata: { fields: Object.keys(patch) },
      });
      return clinicModule(core, tenantId, key);
    },
  );

  app.get(
    '/api/admin/audit-logs',
    { onRequest: readAudit, schema: { querystring: AuditLogListQuerySchema, response: { 200: AuditLogListResponseSchema } } },
    async (request) => {
      const tenantId = request.tenant.id;
      const q = request.query;
      const conditions: SQL[] = [eq(auditLogs.tenantId, tenantId)];
      if (q.action) {
        const prefix = q.action.endsWith('*') ? q.action.slice(0, -1) : q.action.endsWith('.') ? q.action : null;
        conditions.push(prefix !== null ? like(auditLogs.action, `${escapeLike(prefix)}%`) : eq(auditLogs.action, q.action));
      }
      if (q.actorId) conditions.push(eq(auditLogs.actorId, q.actorId));
      if (q.actorType) conditions.push(eq(auditLogs.actorType, q.actorType));
      if (q.entity) conditions.push(eq(auditLogs.entity, q.entity));
      if (q.entityId) conditions.push(eq(auditLogs.entityId, q.entityId));
      if (q.from) conditions.push(gte(auditLogs.createdAt, new Date(q.from)));
      if (q.to) conditions.push(lte(auditLogs.createdAt, new Date(q.to)));
      const where = and(...conditions);

      const [totalRow] = await core.db.select({ value: count() }).from(auditLogs).where(where);
      const rows = await core.db
        .select({ log: auditLogs, userName: users.name })
        .from(auditLogs)
        .leftJoin(users, and(eq(auditLogs.actorType, 'user'), eq(users.id, auditLogs.actorId), eq(users.tenantId, tenantId)))
        .where(where)
        .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
        .limit(q.pageSize)
        .offset((q.page - 1) * q.pageSize);

      const items: AuditLogDto[] = rows.map(({ log, userName }) => ({
        id: log.id,
        actorType: (['user', 'platform_admin', 'system', 'anonymous'].includes(log.actorType) ? log.actorType : 'system') as AuditLogDto['actorType'],
        // Platform operators are shown generically to the clinic (no operator id or name).
        actorId: log.actorType === 'platform_admin' ? null : log.actorId,
        actorName: log.actorType === 'user' ? (userName ?? null) : log.actorType === 'platform_admin' ? 'Plataforma' : null,
        action: log.action,
        entity: log.entity,
        entityId: log.entityId,
        metadata: log.metadata ?? {},
        ip: log.ip,
        createdAt: log.createdAt.toISOString(),
      }));
      return { items, total: Number(totalRow?.value ?? 0), page: q.page, pageSize: q.pageSize };
    },
  );
}
