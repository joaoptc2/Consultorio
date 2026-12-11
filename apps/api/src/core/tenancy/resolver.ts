import { eq } from 'drizzle-orm';
import type { Db } from '../db/client.js';
import { tenantDomains, tenants } from '../db/schema.js';
import type { ResolvedTenant } from './types.js';

const CACHE_TTL_MS = 60_000;
/** Upper bound of cached hosts (misses included): random `Host` headers must not grow memory forever. */
const MAX_CACHED_HOSTS = 5_000;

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
    private readonly options: {
      defaultTenantSlug?: string;
      ttlMs?: number;
      /** Hosts that never fall back to DEFAULT_TENANT_SLUG (PLATFORM_HOST). */
      noFallbackHosts?: readonly string[];
      /** Max cached hosts (default 5 000). */
      maxCachedHosts?: number;
    } = {},
  ) {}

  async resolve(host: string | undefined | null): Promise<ResolvedTenant | null> {
    const normalized = normalizeHost(host);
    if (!normalized) return this.fallback();
    const fallback = (): Promise<ResolvedTenant | null> =>
      this.options.noFallbackHosts?.includes(normalized) ? Promise.resolve(null) : this.fallback();
    const now = Date.now();
    const cached = this.byHost.get(normalized);
    if (cached && cached.expires > now) return cached.tenant ?? (await fallback());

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
    this.remember(normalized, { tenant, expires: now + (this.options.ttlMs ?? CACHE_TTL_MS) }, now);
    return tenant ?? (await fallback());
  }

  private remember(host: string, entry: { tenant: ResolvedTenant | null; expires: number }, now: number): void {
    const max = this.options.maxCachedHosts ?? MAX_CACHED_HOSTS;
    if (this.byHost.size >= max && !this.byHost.has(host)) {
      for (const [key, value] of this.byHost) if (value.expires <= now) this.byHost.delete(key);
      if (this.byHost.size >= max) this.byHost.clear();
    }
    this.byHost.set(host, entry);
  }

  /** Number of cached hosts (tests/diagnostics). */
  get cacheSize(): number {
    return this.byHost.size;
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

  private broadcaster: (() => void) | null = null;

  /**
   * Registers how a local `invalidate()` is announced to the other API processes (and to this one
   * when it runs scripts): the app wires it to a Postgres NOTIFY (`core/tenancy/sync.ts`).
   */
  setBroadcaster(fn: (() => void) | null): void {
    this.broadcaster = fn;
  }

  /** Clears the cache (all hosts) and tells the other processes. Call after changing tenants, domains or tenant status. */
  invalidate(): void {
    this.invalidateLocal();
    this.broadcaster?.();
  }

  /** Clears this process' cache only (used when another process announced a change). */
  invalidateLocal(): void {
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
