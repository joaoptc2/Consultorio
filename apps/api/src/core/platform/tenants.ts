import { and, asc, eq, ilike, inArray, ne, or, type SQL, sql } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import {
  type ClinicAdminDto,
  type ModuleKey,
  type TenantDetailDto,
  type TenantDomainDto,
  type TenantStatus,
  type TenantSummaryDto,
  type ThemeConfig,
  ThemeConfigSchema,
  parseThemeSafe,
} from '@jornada/shared';
import type { CoreContext } from '../context.js';
import { isUniqueViolation } from '../db/client.js';
import { type TenantRow, type UserRow, tenantDomains, tenantModules, tenants, users } from '../db/schema.js';
import { AppError, Errors } from '../http/errors.js';
import { normalizeHost } from '../tenancy/resolver.js';
import { fillTemplate } from '../tenancy/theme.js';
import { phoneColumns } from '../users/phone.js';

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (m) => `\\${m}`);
}

/** Tenant row or 404. */
export async function loadTenantRow(core: CoreContext, tenantId: string): Promise<TenantRow> {
  const [row] = await core.db.select().from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (!row) throw Errors.notFound('Clínica não encontrada.');
  return row;
}

export async function listDomains(core: CoreContext, tenantId: string): Promise<TenantDomainDto[]> {
  const rows = await core.db
    .select({ id: tenantDomains.id, domain: tenantDomains.domain, isPrimary: tenantDomains.isPrimary })
    .from(tenantDomains)
    .where(eq(tenantDomains.tenantId, tenantId))
    .orderBy(sql`${tenantDomains.isPrimary} desc`, asc(tenantDomains.domain));
  return rows;
}

/**
 * Public base URL of a tenant for links sent outside the browser (invites): PUBLIC_BASE_URL_TEMPLATE
 * (`{domain}`, `{slug}`), else `https://<primary domain>` in production; in development the
 * protocol and port of the current request are kept (e.g. `http://fadel.localhost:5173`).
 */
export async function tenantPublicBaseUrl(core: CoreContext, tenantId: string, request?: FastifyRequest): Promise<string | null> {
  const [tenant] = await core.db.select({ slug: tenants.slug }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  const domains = await listDomains(core, tenantId);
  const domain = domains.find((d) => d.isPrimary)?.domain ?? domains[0]?.domain;
  if (!tenant || !domain) return null;
  const template = core.env.PUBLIC_BASE_URL_TEMPLATE;
  if (template) return fillTemplate(template, { domain, slug: tenant.slug }).replace(/\/$/, '');
  if (core.env.isProduction || !request) return `https://${domain}`;
  const port = /:(\d+)$/.exec(request.host)?.[1];
  return `${request.protocol}://${domain}${port ? `:${port}` : ''}`;
}

/** Normalizes a domain typed by the operator (scheme, path, port and trailing dot removed). */
export function normalizeDomainInput(raw: string): string {
  let value = raw.trim().toLowerCase().replace(/^[a-z]+:\/\//, '');
  value = value.split(/[/?#]/)[0] ?? '';
  return normalizeHost(value) ?? '';
}

/** Throws 409 DOMAIN_TAKEN when a domain belongs to another tenant or is the platform host. */
async function assertDomainsAvailable(core: CoreContext, domains: string[], exceptTenantId?: string): Promise<void> {
  if (domains.length === 0) return;
  const platformHost = core.env.PLATFORM_HOST;
  const reserved = domains.find((d) => platformHost && d === platformHost);
  if (reserved) {
    throw new AppError(409, 'DOMAIN_TAKEN', `O domínio ${reserved} é reservado para o painel da plataforma.`, { domain: reserved });
  }
  const rows = await core.db
    .select({ domain: tenantDomains.domain, tenantId: tenantDomains.tenantId })
    .from(tenantDomains)
    .where(inArray(tenantDomains.domain, domains));
  const taken = rows.find((r) => r.tenantId !== exceptTenantId);
  if (taken) throw new AppError(409, 'DOMAIN_TAKEN', `O domínio ${taken.domain} já pertence a outra clínica.`, { domain: taken.domain });
  const own = rows.find((r) => r.tenantId === exceptTenantId);
  if (own) throw new AppError(409, 'DOMAIN_TAKEN', `O domínio ${own.domain} já está cadastrado nesta clínica.`, { domain: own.domain });
}

function domainConflict(err: unknown, domain: string): never {
  if (isUniqueViolation(err)) throw new AppError(409, 'DOMAIN_TAKEN', `O domínio ${domain} já está em uso.`, { domain });
  throw err;
}

export async function addDomain(core: CoreContext, tenantId: string, rawDomain: string, makePrimary: boolean): Promise<TenantDomainDto[]> {
  const domain = normalizeDomainInput(rawDomain);
  if (!domain) throw Errors.validation('Domínio inválido.', [{ path: 'domain', message: 'Domínio inválido' }]);
  await assertDomainsAvailable(core, [domain], tenantId);
  const existing = await listDomains(core, tenantId);
  const primary = makePrimary || existing.length === 0;
  try {
    await core.db.transaction(async (tx) => {
      if (primary) await tx.update(tenantDomains).set({ isPrimary: false }).where(eq(tenantDomains.tenantId, tenantId));
      await tx.insert(tenantDomains).values({ tenantId, domain, isPrimary: primary });
    });
  } catch (err) {
    domainConflict(err, domain);
  }
  core.tenants.invalidate();
  return listDomains(core, tenantId);
}

export async function removeDomain(core: CoreContext, tenantId: string, domainId: string): Promise<TenantDomainDto[]> {
  const domains = await listDomains(core, tenantId);
  const target = domains.find((d) => d.id === domainId);
  if (!target) throw Errors.notFound('Domínio não encontrado.');
  await core.db.transaction(async (tx) => {
    await tx.delete(tenantDomains).where(and(eq(tenantDomains.tenantId, tenantId), eq(tenantDomains.id, domainId)));
    if (target.isPrimary) {
      const next = domains.find((d) => d.id !== domainId);
      if (next) await tx.update(tenantDomains).set({ isPrimary: true }).where(and(eq(tenantDomains.tenantId, tenantId), eq(tenantDomains.id, next.id)));
    }
  });
  core.tenants.invalidate();
  return listDomains(core, tenantId);
}

export async function setPrimaryDomain(core: CoreContext, tenantId: string, domainId: string): Promise<TenantDomainDto[]> {
  const domains = await listDomains(core, tenantId);
  if (!domains.some((d) => d.id === domainId)) throw Errors.notFound('Domínio não encontrado.');
  await core.db.transaction(async (tx) => {
    await tx.update(tenantDomains).set({ isPrimary: false }).where(eq(tenantDomains.tenantId, tenantId));
    await tx.update(tenantDomains).set({ isPrimary: true }).where(and(eq(tenantDomains.tenantId, tenantId), eq(tenantDomains.id, domainId)));
  });
  core.tenants.invalidate();
  return listDomains(core, tenantId);
}

interface TenantCounts {
  patients: number;
  staff: number;
}

async function countsByTenant(core: CoreContext, tenantIds: string[]): Promise<Map<string, TenantCounts>> {
  const out = new Map<string, TenantCounts>();
  for (const id of tenantIds) out.set(id, { patients: 0, staff: 0 });
  if (tenantIds.length === 0) return out;
  const rows = await core.db
    .select({
      tenantId: users.tenantId,
      patients: sql<number>`count(*) filter (where ${users.role} = 'patient')`.mapWith(Number),
      staff: sql<number>`count(*) filter (where ${users.role} <> 'patient')`.mapWith(Number),
    })
    .from(users)
    .where(and(inArray(users.tenantId, tenantIds), ne(users.status, 'disabled')))
    .groupBy(users.tenantId);
  for (const r of rows) out.set(r.tenantId, { patients: r.patients, staff: r.staff });
  return out;
}

async function domainsByTenant(core: CoreContext, tenantIds: string[]): Promise<Map<string, TenantDomainDto[]>> {
  const out = new Map<string, TenantDomainDto[]>();
  for (const id of tenantIds) out.set(id, []);
  if (tenantIds.length === 0) return out;
  const rows = await core.db
    .select({ id: tenantDomains.id, tenantId: tenantDomains.tenantId, domain: tenantDomains.domain, isPrimary: tenantDomains.isPrimary })
    .from(tenantDomains)
    .where(inArray(tenantDomains.tenantId, tenantIds))
    .orderBy(sql`${tenantDomains.isPrimary} desc`, asc(tenantDomains.domain));
  for (const r of rows) out.get(r.tenantId)?.push({ id: r.id, domain: r.domain, isPrimary: r.isPrimary });
  return out;
}

function toSummary(row: TenantRow, domains: TenantDomainDto[], enabledModules: ModuleKey[], counts: TenantCounts): TenantSummaryDto {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    status: (row.status === 'suspended' ? 'suspended' : 'active') as TenantStatus,
    timezone: row.timezone,
    primaryDomain: domains.find((d) => d.isPrimary)?.domain ?? domains[0]?.domain ?? null,
    domains,
    enabledModules,
    counts,
    createdAt: row.createdAt.toISOString(),
  };
}

export async function listTenants(core: CoreContext, query: { q?: string; status?: TenantStatus }): Promise<TenantSummaryDto[]> {
  const conditions: SQL[] = [];
  if (query.status) conditions.push(eq(tenants.status, query.status));
  const q = query.q?.trim();
  if (q) {
    const like = `%${escapeLike(q)}%`;
    const domainMatch = core.db.select({ id: tenantDomains.tenantId }).from(tenantDomains).where(ilike(tenantDomains.domain, like));
    conditions.push(or(ilike(tenants.name, like), ilike(tenants.slug, like), inArray(tenants.id, domainMatch))!);
  }
  const rows = await core.db
    .select()
    .from(tenants)
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(asc(tenants.name));
  const ids = rows.map((r) => r.id);
  const [domains, modules, counts] = await Promise.all([domainsByTenant(core, ids), core.modules.enabledByTenant(ids), countsByTenant(core, ids)]);
  return rows.map((r) => toSummary(r, domains.get(r.id) ?? [], modules.get(r.id) ?? [], counts.get(r.id)!));
}

function toClinicAdmin(row: UserRow): ClinicAdminDto {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    status: (['invited', 'active', 'disabled'].includes(row.status) ? row.status : 'invited') as ClinicAdminDto['status'],
    lastLoginAt: row.lastLoginAt ? row.lastLoginAt.toISOString() : null,
  };
}

export { toClinicAdmin };

export async function getTenantDetail(core: CoreContext, tenantId: string): Promise<TenantDetailDto> {
  const row = await loadTenantRow(core, tenantId);
  const [domains, modules, counts, assets, admins] = await Promise.all([
    listDomains(core, tenantId),
    core.modules.list(tenantId),
    countsByTenant(core, [tenantId]),
    core.branding.listAssetDtos(tenantId),
    core.db
      .select()
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.role, 'admin')))
      .orderBy(asc(users.name)),
  ]);
  const summary = toSummary(
    row,
    domains,
    modules.filter((m) => m.enabled).map((m) => m.key),
    counts.get(tenantId)!,
  );
  return {
    ...summary,
    theme: parseThemeSafe(row.theme),
    modules,
    assets,
    clinicAdmins: admins.map(toClinicAdmin),
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** Theme of a new clinic: default look with the clinic name in the brand/PWA fields. */
export function initialTheme(name: string): ThemeConfig {
  const clean = name.replace(/[<>{}]/g, '').replace(/\s+/g, ' ').trim() || 'Clínica';
  const first = clean.split(' ')[0] ?? clean;
  return ThemeConfigSchema.parse({
    brand: {
      name: clean.slice(0, 80),
      shortName: first.slice(0, 30),
      wordmark: { text: clean.toLocaleUpperCase('pt-BR').slice(0, 60) },
    },
    pwa: { appName: clean.slice(0, 60), shortName: first.slice(0, 20) },
  });
}

export interface CreateTenantInput {
  slug: string;
  name: string;
  timezone: string;
  primaryDomain?: string;
  domains: string[];
  modules: ModuleKey[];
  admin?: { name: string; email: string; phone?: string | null };
}

/**
 * Creates a clinic (tenant + domains + enabled modules + optional first admin, invited) in one
 * transaction. Returns the tenant id and the admin user (to be invited by the caller).
 */
export async function createTenant(core: CoreContext, input: CreateTenantInput): Promise<{ tenantId: string; admin: UserRow | null }> {
  const domains = [...new Set([...(input.primaryDomain ? [input.primaryDomain] : []), ...input.domains].map(normalizeDomainInput).filter(Boolean))];
  if (input.admin && domains.length === 0) {
    throw Errors.validation('Cadastre um domínio para gerar o convite do administrador.', [{ path: 'primaryDomain', message: 'Obrigatório' }]);
  }
  const [existing] = await core.db.select({ id: tenants.id }).from(tenants).where(eq(tenants.slug, input.slug)).limit(1);
  if (existing) throw new AppError(409, 'SLUG_TAKEN', 'Já existe uma clínica com este identificador.', { slug: input.slug });
  await assertDomainsAvailable(core, domains);

  const modules = [...new Set(input.modules)];
  const notInstalled = modules.filter((m) => !core.registry.has(m));
  if (notInstalled.length > 0) throw Errors.validation('Módulo não instalado.', notInstalled.map((m) => ({ path: 'modules', message: m })));
  const missing = modules.flatMap((m) => core.registry.depsOf(m).filter((dep) => !modules.includes(dep)));
  if (missing.length > 0) {
    throw new AppError(409, 'MODULE_DEPENDENCY', 'Inclua também os módulos dos quais os escolhidos dependem.', { missing: [...new Set(missing)] });
  }

  let created: { tenantId: string; admin: UserRow | null };
  try {
    created = await core.db.transaction(async (tx) => {
      const [tenant] = await tx
        .insert(tenants)
        .values({ slug: input.slug, name: input.name, timezone: input.timezone, status: 'active', theme: initialTheme(input.name) as unknown as Record<string, unknown> })
        .returning({ id: tenants.id });
      const tenantId = tenant!.id;
      if (domains.length > 0) {
        await tx.insert(tenantDomains).values(domains.map((domain, i) => ({ tenantId, domain, isPrimary: i === 0 })));
      }
      if (modules.length > 0) {
        await tx.insert(tenantModules).values(modules.map((moduleKey) => ({ tenantId, moduleKey, enabled: true, settings: {} })));
      }
      let admin: UserRow | null = null;
      if (input.admin) {
        const [row] = await tx
          .insert(users)
          .values({
            tenantId,
            role: 'admin',
            name: input.admin.name,
            email: input.admin.email.trim().toLowerCase(),
            ...phoneColumns(input.admin.phone),
            jobTitle: 'Administração',
            status: 'invited',
          })
          .returning();
        admin = row!;
      }
      return { tenantId, admin };
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw new AppError(409, 'CONFLICT', 'Identificador ou domínio já em uso.');
    throw err;
  }
  core.modules.invalidate(created.tenantId);
  core.tenants.invalidate();
  return created;
}
