import { and, asc, eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AddDomainBodySchema,
  BrandingUploadKindSchema,
  CreateClinicAdminBodySchema,
  CreateClinicAdminResponseSchema,
  CreatePlatformAdminBodySchema,
  CreateTenantBodySchema,
  CreateTenantResponseSchema,
  IdParamsSchema,
  MODULE_CATALOG,
  type ModuleKey,
  type PlatformModuleDto,
  PlatformAdminDetailDtoSchema,
  PlatformAdminListResponseSchema,
  PlatformModuleDtoSchema,
  PlatformModuleListResponseSchema,
  TenantAssetKindSchema,
  TenantAssetListResponseSchema,
  TenantDetailDtoSchema,
  TenantDomainListResponseSchema,
  TenantDomainParamsSchema,
  TenantListQuerySchema,
  TenantListResponseSchema,
  TenantModuleParamsSchema,
  ThemeConfigSchema,
  ThemeResponseSchema,
  UpdateTenantBodySchema,
  UpdateTenantModuleBodySchema,
  parseThemeSafe,
} from '@jornada/shared';
import type { AuditEntry } from '../audit/index.js';
import { hashPassword } from '../auth/passwords.js';
import { type CoreContext, createModuleContext } from '../context.js';
import { type PlatformAdminRow, platformAdmins, tenantModules, tenants, users } from '../db/schema.js';
import { AppError, Errors } from '../http/errors.js';
import { etagMatches } from '../http/host.js';
import { requirePlatformAdmin } from '../http/guards.js';
import type { ZodFastifyInstance } from '../modules/types.js';
import { phoneColumns } from '../users/phone.js';
import { inviteUser } from '../users/service.js';
import {
  addDomain,
  createTenant,
  getTenantDetail,
  listDomains,
  listTenants,
  loadTenantRow,
  removeDomain,
  setPrimaryDomain,
  tenantPublicBaseUrl,
  toClinicAdmin,
} from './tenants.js';

const TenantAssetParams = z.object({ id: z.uuid(), kind: BrandingUploadKindSchema });
const TenantAssetReadParams = z.object({ id: z.uuid(), kind: TenantAssetKindSchema });

function platformActor(request: FastifyRequest, tenantId: string | null): Pick<AuditEntry, 'tenantId' | 'actorType' | 'actorId' | 'ip'> {
  return { tenantId, actorType: 'platform_admin', actorId: request.platformAdmin!.id, ip: request.ip };
}

function adminToDto(row: PlatformAdminRow) {
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
    createdAt: row.createdAt.toISOString(),
  };
}

async function moduleDtos(core: CoreContext, tenantId: string): Promise<PlatformModuleDto[]> {
  const [states, rows] = await Promise.all([
    core.modules.list(tenantId),
    core.db
      .select({ key: tenantModules.moduleKey, updatedAt: tenantModules.updatedAt })
      .from(tenantModules)
      .where(eq(tenantModules.tenantId, tenantId)),
  ]);
  const updated = new Map(rows.map((r) => [r.key, r.updatedAt]));
  // Live state of enabled modules (same hook as the bootstrap); a failure only hides it.
  const live = new Map<string, Record<string, unknown>>();
  await Promise.all(
    states.map(async (s) => {
      const def = core.registry.get(s.key);
      if (!s.enabled || !def?.publicState) return;
      try {
        live.set(s.key, await def.publicState(createModuleContext(core, def.key), tenantId));
      } catch (err) {
        core.logger.error({ err, module: def.key }, 'publicState failed');
      }
    }),
  );
  return states.map((s) => {
    const def = core.registry.get(s.key)!;
    return {
      key: s.key,
      name: MODULE_CATALOG[s.key].name,
      description: MODULE_CATALOG[s.key].description,
      dependsOn: core.registry.depsOf(s.key),
      dependents: core.registry.dependentsOf(s.key),
      enabled: s.enabled,
      settings: s.settings,
      defaults: def.settingsSchema.parse({}) as Record<string, unknown>,
      clinicEditableSettings: [...((def.clinicEditableSettings ?? []) as string[])],
      updatedAt: updated.get(s.key)?.toISOString() ?? null,
      state: live.get(s.key) ?? null,
    };
  });
}

/**
 * Platform admin API (`/api/platform/*`, platform session required): clinics, domains, theme,
 * brand assets, modules, clinic admins and platform operators.
 */
export async function platformRoutes(app: ZodFastifyInstance): Promise<void> {
  const core = app.core;
  app.addHook('onRequest', requirePlatformAdmin);

  // ------------------------------------------------------------------ tenants

  app.get(
    '/api/platform/tenants',
    { schema: { querystring: TenantListQuerySchema, response: { 200: TenantListResponseSchema } } },
    async (request) => ({ items: await listTenants(core, request.query) }),
  );

  app.post(
    '/api/platform/tenants',
    { schema: { body: CreateTenantBodySchema, response: { 201: CreateTenantResponseSchema } } },
    async (request, reply) => {
      const body = request.body;
      const { tenantId, admin } = await createTenant(core, {
        slug: body.slug,
        name: body.name,
        timezone: body.timezone,
        primaryDomain: body.primaryDomain,
        domains: body.domains,
        modules: body.modules,
        admin: body.admin,
      });
      let adminInvite = null;
      if (admin) {
        const baseUrl = await tenantPublicBaseUrl(core, tenantId, request);
        adminInvite = await inviteUser(core, { user: admin, baseUrl: baseUrl!, createdBy: request.platformAdmin!.id });
      }
      await core.audit.log({
        ...platformActor(request, tenantId),
        action: 'platform.tenant.create',
        entity: 'tenant',
        entityId: tenantId,
        metadata: { slug: body.slug, modules: body.modules, admin: admin?.email ?? null },
      });
      return reply.code(201).send({ tenant: await getTenantDetail(core, tenantId), adminInvite });
    },
  );

  app.get(
    '/api/platform/tenants/:id',
    { schema: { params: IdParamsSchema, response: { 200: TenantDetailDtoSchema } } },
    async (request) => getTenantDetail(core, request.params.id),
  );

  app.patch(
    '/api/platform/tenants/:id',
    { schema: { params: IdParamsSchema, body: UpdateTenantBodySchema, response: { 200: TenantDetailDtoSchema } } },
    async (request) => {
      const current = await loadTenantRow(core, request.params.id);
      const body = request.body;
      const patch: Partial<typeof tenants.$inferInsert> = {};
      if (body.name !== undefined && body.name !== current.name) patch.name = body.name;
      if (body.timezone !== undefined && body.timezone !== current.timezone) patch.timezone = body.timezone;
      if (body.status !== undefined && body.status !== current.status) patch.status = body.status;
      if (Object.keys(patch).length > 0) {
        await core.db.update(tenants).set(patch).where(eq(tenants.id, current.id));
        core.tenants.invalidate();
        // A suspended clinic stops answering at once, realtime included.
        if (patch.status === 'suspended') core.realtime.disconnectTenant(current.id);
        await core.audit.log({
          ...platformActor(request, current.id),
          action: 'platform.tenant.update',
          entity: 'tenant',
          entityId: current.id,
          metadata: { fields: Object.keys(patch), ...(patch.status ? { status: patch.status } : {}) },
        });
      }
      return getTenantDetail(core, current.id);
    },
  );

  // ------------------------------------------------------------------ domains

  app.post(
    '/api/platform/tenants/:id/domains',
    { schema: { params: IdParamsSchema, body: AddDomainBodySchema, response: { 201: TenantDomainListResponseSchema } } },
    async (request, reply) => {
      const tenant = await loadTenantRow(core, request.params.id);
      const items = await addDomain(core, tenant.id, request.body.domain, request.body.isPrimary);
      await core.audit.log({
        ...platformActor(request, tenant.id),
        action: 'platform.domain.add',
        entity: 'tenant',
        entityId: tenant.id,
        metadata: { domain: request.body.domain, isPrimary: request.body.isPrimary },
      });
      return reply.code(201).send({ items });
    },
  );

  app.delete(
    '/api/platform/tenants/:id/domains/:domainId',
    { schema: { params: TenantDomainParamsSchema, response: { 200: TenantDomainListResponseSchema } } },
    async (request) => {
      const tenant = await loadTenantRow(core, request.params.id);
      const before = await listDomains(core, tenant.id);
      const items = await removeDomain(core, tenant.id, request.params.domainId);
      await core.audit.log({
        ...platformActor(request, tenant.id),
        action: 'platform.domain.remove',
        entity: 'tenant',
        entityId: tenant.id,
        metadata: { domain: before.find((d) => d.id === request.params.domainId)?.domain ?? null },
      });
      return { items };
    },
  );

  app.post(
    '/api/platform/tenants/:id/domains/:domainId/primary',
    { schema: { params: TenantDomainParamsSchema, response: { 200: TenantDomainListResponseSchema } } },
    async (request) => {
      const tenant = await loadTenantRow(core, request.params.id);
      const items = await setPrimaryDomain(core, tenant.id, request.params.domainId);
      await core.audit.log({
        ...platformActor(request, tenant.id),
        action: 'platform.domain.primary',
        entity: 'tenant',
        entityId: tenant.id,
        metadata: { domain: items.find((d) => d.isPrimary)?.domain ?? null },
      });
      return { items };
    },
  );

  // ------------------------------------------------------------------ theme

  app.get(
    '/api/platform/tenants/:id/theme',
    { schema: { params: IdParamsSchema, response: { 200: ThemeResponseSchema } } },
    async (request) => ({ theme: parseThemeSafe((await loadTenantRow(core, request.params.id)).theme) }),
  );

  app.put(
    '/api/platform/tenants/:id/theme',
    { bodyLimit: 256 * 1024, schema: { params: IdParamsSchema, body: ThemeConfigSchema, response: { 200: ThemeResponseSchema } } },
    async (request) => {
      const tenant = await loadTenantRow(core, request.params.id);
      const before = parseThemeSafe(tenant.theme);
      const theme = request.body;
      await core.db
        .update(tenants)
        .set({ theme: theme as unknown as Record<string, unknown> })
        .where(eq(tenants.id, tenant.id));
      core.branding.invalidate(tenant.id);
      if (before.pwa.backgroundColor !== theme.pwa.backgroundColor) {
        // Maskable and apple-touch icons are composed over the PWA background color.
        await core.branding.regenerateIcons(tenant.id).catch((err: unknown) => request.log.error({ err }, 'failed to regenerate icons'));
      }
      const changed = (Object.keys(theme) as (keyof typeof theme)[]).filter((k) => JSON.stringify(before[k]) !== JSON.stringify(theme[k]));
      await core.audit.log({
        ...platformActor(request, tenant.id),
        action: 'platform.theme.update',
        entity: 'tenant',
        entityId: tenant.id,
        metadata: { sections: changed },
      });
      return { theme };
    },
  );

  // ------------------------------------------------------------------ brand assets

  app.get(
    '/api/platform/tenants/:id/assets',
    { schema: { params: IdParamsSchema, response: { 200: TenantAssetListResponseSchema } } },
    async (request) => {
      const tenant = await loadTenantRow(core, request.params.id);
      return { items: await core.branding.listAssetDtos(tenant.id) };
    },
  );

  app.post(
    '/api/platform/tenants/:id/assets/:kind',
    {
      bodyLimit: Math.round(core.env.UPLOAD_MAX_MB * 1024 * 1024) + 1024 * 1024,
      schema: { params: TenantAssetParams, response: { 201: TenantAssetListResponseSchema } },
    },
    async (request, reply) => {
      const tenant = await loadTenantRow(core, request.params.id);
      if (!(request.headers['content-type'] ?? '').toLowerCase().startsWith('multipart/form-data')) {
        throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Envie a imagem como multipart/form-data (campo "file").');
      }
      const part = await request.file();
      if (!part) throw Errors.validation('Nenhum arquivo enviado.', [{ path: 'file', message: 'Obrigatório' }]);
      const data = await part.toBuffer();
      await core.branding.upload(tenant.id, request.params.kind, data, part.filename);
      await core.audit.log({
        ...platformActor(request, tenant.id),
        action: 'platform.asset.upload',
        entity: 'tenant',
        entityId: tenant.id,
        metadata: { kind: request.params.kind, size: data.length },
      });
      return reply.code(201).send({ items: await core.branding.listAssetDtos(tenant.id) });
    },
  );

  app.delete(
    '/api/platform/tenants/:id/assets/:kind',
    { schema: { params: TenantAssetParams, response: { 200: TenantAssetListResponseSchema } } },
    async (request) => {
      const tenant = await loadTenantRow(core, request.params.id);
      const removed = await core.branding.remove(tenant.id, request.params.kind);
      if (!removed) throw Errors.notFound('Imagem não cadastrada.');
      await core.audit.log({
        ...platformActor(request, tenant.id),
        action: 'platform.asset.remove',
        entity: 'tenant',
        entityId: tenant.id,
        metadata: { kind: request.params.kind },
      });
      return { items: await core.branding.listAssetDtos(tenant.id) };
    },
  );

  /** Preview of an asset for the platform editor (works on any host, no tenant needed). */
  app.get('/api/platform/tenants/:id/assets/:kind', { schema: { params: TenantAssetReadParams } }, async (request, reply) => {
    const tenant = await loadTenantRow(core, request.params.id);
    const image = await core.branding.openAsset(tenant.id, request.params.kind);
    if (!image) throw Errors.notFound('Imagem não cadastrada.');
    reply.header('cache-control', 'private, no-cache');
    reply.header('etag', image.etag);
    if (etagMatches(request, image.etag)) {
      if (!Buffer.isBuffer(image.body)) image.body.destroy();
      return reply.code(304).send();
    }
    reply.header('content-type', image.mime);
    reply.header('content-length', String(image.size));
    if (image.mime === 'image/svg+xml') reply.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    return reply.send(image.body);
  });

  // ------------------------------------------------------------------ modules

  app.get(
    '/api/platform/tenants/:id/modules',
    { schema: { params: IdParamsSchema, response: { 200: PlatformModuleListResponseSchema } } },
    async (request) => {
      const tenant = await loadTenantRow(core, request.params.id);
      return { items: await moduleDtos(core, tenant.id) };
    },
  );

  app.put(
    '/api/platform/tenants/:id/modules/:key',
    { schema: { params: TenantModuleParamsSchema, body: UpdateTenantModuleBodySchema, response: { 200: PlatformModuleDtoSchema } } },
    async (request) => {
      const tenant = await loadTenantRow(core, request.params.id);
      const key: ModuleKey = request.params.key;
      if (!core.registry.has(key)) throw Errors.notFound('Módulo não instalado.');
      const { enabled, settings } = request.body;
      const wasEnabled = await core.modules.isEnabled(tenant.id, key);
      // Validate everything before writing anything.
      if (enabled !== undefined && enabled !== wasEnabled) await core.modules.assertCanSetEnabled(tenant.id, key, enabled);
      if (settings !== undefined) await core.modules.previewSettings(tenant.id, key, settings);
      if (settings !== undefined) await core.modules.updateSettings(tenant.id, key, settings);
      if (enabled !== undefined && enabled !== wasEnabled) {
        await core.modules.setEnabled(tenant.id, key, enabled);
        await core.events.emit('tenant.module.changed', { tenantId: tenant.id, moduleKey: key, enabled });
      }
      await core.audit.log({
        ...platformActor(request, tenant.id),
        action: 'platform.module.update',
        entity: 'module',
        entityId: key,
        metadata: {
          ...(enabled !== undefined && enabled !== wasEnabled ? { enabled } : {}),
          ...(settings !== undefined ? { settings: Object.keys(settings) } : {}),
        },
      });
      const dto = (await moduleDtos(core, tenant.id)).find((m) => m.key === key)!;
      return dto;
    },
  );

  // ------------------------------------------------------------------ clinic admins

  app.post(
    '/api/platform/tenants/:id/admins',
    { schema: { params: IdParamsSchema, body: CreateClinicAdminBodySchema, response: { 200: CreateClinicAdminResponseSchema } } },
    async (request) => {
      const tenant = await loadTenantRow(core, request.params.id);
      const body = request.body;
      const baseUrl = await tenantPublicBaseUrl(core, tenant.id, request);
      if (!baseUrl) throw Errors.validation('Cadastre um domínio para gerar o convite.', [{ path: 'domain', message: 'Obrigatório' }]);
      const [existing] = await core.db
        .select()
        .from(users)
        .where(and(eq(users.tenantId, tenant.id), eq(users.email, body.email)))
        .limit(1);
      let user = existing;
      if (existing && existing.role !== 'admin') {
        throw new AppError(409, 'EMAIL_TAKEN', 'Este e-mail já pertence a outro usuário desta clínica.');
      }
      if (existing?.status === 'disabled') {
        throw new AppError(409, 'USER_DISABLED', 'Este administrador está desativado. Reative-o no painel da clínica.');
      }
      if (!user) {
        const [row] = await core.db
          .insert(users)
          .values({
            tenantId: tenant.id,
            role: 'admin',
            name: body.name,
            email: body.email,
            ...phoneColumns(body.phone),
            jobTitle: 'Administração',
            status: 'invited',
          })
          .returning();
        user = row!;
      }
      const invite = await inviteUser(core, { user, baseUrl, createdBy: request.platformAdmin!.id });
      await core.audit.log({
        ...platformActor(request, tenant.id),
        action: existing ? 'platform.clinic_admin.reinvite' : 'platform.clinic_admin.create',
        entity: 'user',
        entityId: user.id,
        metadata: { emailed: invite.emailed, recovery: invite.recovery },
      });
      return { user: toClinicAdmin(user), invite };
    },
  );

  // ------------------------------------------------------------------ platform operators

  app.get('/api/platform/admins', { schema: { response: { 200: PlatformAdminListResponseSchema } } }, async () => {
    const rows = await core.db.select().from(platformAdmins).orderBy(asc(platformAdmins.name));
    return { items: rows.map(adminToDto) };
  });

  app.post(
    '/api/platform/admins',
    { schema: { body: CreatePlatformAdminBodySchema, response: { 201: PlatformAdminDetailDtoSchema } } },
    async (request, reply) => {
      const { name, email, password } = request.body;
      const [existing] = await core.db.select({ id: platformAdmins.id }).from(platformAdmins).where(eq(platformAdmins.email, email)).limit(1);
      if (existing) throw new AppError(409, 'EMAIL_TAKEN', 'Já existe um operador com este e-mail.');
      const [row] = await core.db.insert(platformAdmins).values({ name, email, passwordHash: await hashPassword(password) }).returning();
      await core.audit.log({ ...platformActor(request, null), action: 'platform.admin.create', entity: 'platform_admin', entityId: row!.id });
      return reply.code(201).send(adminToDto(row!));
    },
  );
}
