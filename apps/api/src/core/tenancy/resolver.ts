import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { tenantDomains, tenants } from '../db/schema.js';
import type { ResolvedTenant } from './types.js';

const CACHE_TTL_MS = 60_000;

/** Normalizes a Host header value: lowercase, without port, trailing dot or brackets. */
export function normalizeHost(host: string | undefined | null): string | null {
  if (!host) return null;
  let h = host.split(',')[0]!.trim().toLowerCase();
  if (h.startsWith('[')) {
    const end = h.indexOf(']');
    h = end > 0 ? h.slice(1, end) : h;
  } else {
    h = h.replace(/:\d+$/, '');
  }
  h = h.replace(/\.$/, '');
  return h.length > 0 && h.length <= 253 ? h : null;
}

/**
 * Host → tenant (via `tenant_domains`), with a 60 s in-memory cache (including misses) and
 * `invalidate()` for when the platform admin changes tenants/domains. Falls back to
 * DEFAULT_TENANT_SLUG when the host matches no domain (dev/localhost).
 */
export class TenantResolver {
  private readonly byHost = new Map<string, { tenant: ResolvedTenant | null; expires: number }>();

  constructor(
    private readonly db: Db,
    private readonly options: { defaultTenantSlug?: string; ttlMs?: number } = {},
  ) {}

  async resolve(host: string | undefined | null): Promise<ResolvedTenant | null> {
    const normalized = normalizeHost(host);
    if (!normalized) return this.fallback();
    const now = Date.now();
    const cached = this.byHost.get(normalized);
    if (cached && cached.expires > now) return cached.tenant ?? (await this.fallback());

    const [row] = await this.db
      .select({
        id: tenants.id,
        slug: tenants.slug,
        name: tenants.name,
        timezone: tenants.timezone,
        status: tenants.status,
      })
      .from(tenantDomains)
      .innerJoin(tenants, eq(tenants.id, tenantDomains.tenantId))
      .where(eq(tenantDomains.domain, normalized))
      .limit(1);
    const tenant = row ? toResolved(row) : null;
    this.byHost.set(normalized, { tenant, expires: now + (this.options.ttlMs ?? CACHE_TTL_MS) });
    return tenant ?? (await this.fallback());
  }

  /** Tenant by id (not cached). */
  async byId(id: string): Promise<ResolvedTenant | null> {
    const [row] = await this.db
      .select({ id: tenants.id, slug: tenants.slug, name: tenants.name, timezone: tenants.timezone, status: tenants.status })
      .from(tenants)
      .where(eq(tenants.id, id))
      .limit(1);
    return row ? toResolved(row) : null;
  }

  /** Tenant by slug (not cached). */
  async bySlug(slug: string): Promise<ResolvedTenant | null> {
    const [row] = await this.db
      .select({ id: tenants.id, slug: tenants.slug, name: tenants.name, timezone: tenants.timezone, status: tenants.status })
      .from(tenants)
      .where(eq(tenants.slug, slug))
      .limit(1);
    return row ? toResolved(row) : null;
  }

  /** Whether `host` is a registered tenant domain (used by the on-demand TLS check). */
  async isKnownDomain(host: string): Promise<boolean> {
    const normalized = normalizeHost(host);
    if (!normalized) return false;
    const [row] = await this.db
      .select({ id: tenantDomains.id })
      .from(tenantDomains)
      .where(eq(tenantDomains.domain, normalized))
      .limit(1);
    return Boolean(row);
  }

  /** Clears the cache (all hosts). Call after changing tenants, domains or tenant status. */
  invalidate(): void {
    this.byHost.clear();
    this.fallbackCache = null;
  }

  private fallbackCache: { tenant: ResolvedTenant | null; expires: number } | null = null;

  private async fallback(): Promise<ResolvedTenant | null> {
    const slug = this.options.defaultTenantSlug;
    if (!slug) return null;
    const now = Date.now();
    if (this.fallbackCache && this.fallbackCache.expires > now) return this.fallbackCache.tenant;
    const tenant = await this.bySlug(slug);
    this.fallbackCache = { tenant, expires: now + (this.options.ttlMs ?? CACHE_TTL_MS) };
    return tenant;
  }
}

function toResolved(row: { id: string; slug: string; name: string; timezone: string; status: string }): ResolvedTenant {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    timezone: row.timezone,
    status: row.status === 'suspended' ? 'suspended' : 'active',
  };
}
