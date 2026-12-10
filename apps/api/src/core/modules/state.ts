import { and, eq, inArray } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { MODULE_CATALOG, type ModuleKey, deepMerge } from '@jornada/shared';
import type { Db } from '../db/client.js';
import { tenantModules, tenants } from '../db/schema.js';
import { AppError, Errors } from '../http/errors.js';
import type { ModuleRegistry } from './registry.js';
import type { ModuleAccess } from './types.js';

const CACHE_TTL_MS = 30_000;

interface CachedTenantModules {
  rows: Map<string, { enabled: boolean; settings: Record<string, unknown> }>;
  expires: number;
}

export interface TenantModuleState {
  key: ModuleKey;
  enabled: boolean;
  /** Parsed settings (defaults applied). */
  settings: Record<string, unknown>;
}

/**
 * Per-tenant module flags and settings (`tenant_modules`), cached per tenant and invalidated on
 * every write made through this service (call `invalidate()` after writing the table directly).
 */
export class TenantModuleService implements ModuleAccess {
  private readonly cache = new Map<string, CachedTenantModules>();

  constructor(
    private readonly db: Db,
    private readonly registry: ModuleRegistry,
    private readonly logger: FastifyBaseLogger,
  ) {}

  private async load(tenantId: string): Promise<CachedTenantModules['rows']> {
    const now = Date.now();
    const hit = this.cache.get(tenantId);
    if (hit && hit.expires > now) return hit.rows;
    const rows = await this.db
      .select({ moduleKey: tenantModules.moduleKey, enabled: tenantModules.enabled, settings: tenantModules.settings })
      .from(tenantModules)
      .where(eq(tenantModules.tenantId, tenantId));
    const map: CachedTenantModules['rows'] = new Map();
    for (const r of rows) map.set(r.moduleKey, { enabled: r.enabled, settings: r.settings ?? {} });
    this.cache.set(tenantId, { rows: map, expires: now + CACHE_TTL_MS });
    return map;
  }

  /** True when the module is installed (registry) AND enabled for the tenant. */
  async isEnabled(tenantId: string, key: ModuleKey): Promise<boolean> {
    if (!this.registry.has(key)) return false;
    const rows = await this.load(tenantId);
    return rows.get(key)?.enabled === true;
  }

  async getSettings<T>(tenantId: string, key: ModuleKey): Promise<T> {
    const rows = await this.load(tenantId);
    return this.parseSettings(key, rows.get(key)?.settings ?? {}) as T;
  }

  async enabledTenants(key: ModuleKey): Promise<string[]> {
    if (!this.registry.has(key)) return [];
    const rows = await this.db
      .select({ tenantId: tenantModules.tenantId })
      .from(tenantModules)
      .innerJoin(tenants, eq(tenants.id, tenantModules.tenantId))
      .where(and(eq(tenantModules.moduleKey, key), eq(tenantModules.enabled, true), eq(tenants.status, 'active')));
    return rows.map((r) => r.tenantId);
  }

  /** Enabled module keys of the tenant, in dependency order. */
  async enabledKeys(tenantId: string): Promise<ModuleKey[]> {
    const rows = await this.load(tenantId);
    return this.registry.keys.filter((k) => rows.get(k)?.enabled === true);
  }

  /** State of every installed module for the tenant (platform admin screens). */
  async list(tenantId: string): Promise<TenantModuleState[]> {
    const rows = await this.load(tenantId);
    return this.registry.keys.map((key) => ({
      key,
      enabled: rows.get(key)?.enabled === true,
      settings: this.parseSettings(key, rows.get(key)?.settings ?? {}),
    }));
  }

  /** Settings parsed with the module schema; invalid stored values fall back to defaults. */
  parseSettings(key: ModuleKey, raw: unknown): Record<string, unknown> {
    const def = this.registry.get(key);
    if (!def) return {};
    const parsed = def.settingsSchema.safeParse(raw ?? {});
    if (parsed.success) return parsed.data as Record<string, unknown>;
    this.logger.warn({ module: key, issues: parsed.error.issues }, 'invalid stored module settings; using defaults');
    return def.settingsSchema.parse({}) as Record<string, unknown>;
  }

  /** Public settings for the bootstrap (module `publicSettings`, or `{}`). */
  async publicModules(tenantId: string): Promise<{ key: ModuleKey; settings: Record<string, unknown> }[]> {
    const rows = await this.load(tenantId);
    const out: { key: ModuleKey; settings: Record<string, unknown> }[] = [];
    for (const def of this.registry.ordered) {
      const row = rows.get(def.key);
      if (!row?.enabled) continue;
      const settings = this.parseSettings(def.key, row.settings);
      let pub: Record<string, unknown> = {};
      try {
        pub = def.publicSettings ? def.publicSettings(settings) : {};
      } catch (err) {
        this.logger.error({ err, module: def.key }, 'publicSettings failed');
      }
      out.push({ key: def.key, settings: pub });
    }
    return out;
  }

  /**
   * Enables/disables a module for a tenant. Enabling requires its dependencies to be enabled and
   * disabling requires no enabled dependents (409 MODULE_DEPENDENCY otherwise).
   */
  async setEnabled(tenantId: string, key: ModuleKey, enabled: boolean): Promise<void> {
    await this.assertCanSetEnabled(tenantId, key, enabled);
    await this.db
      .insert(tenantModules)
      .values({ tenantId, moduleKey: key, enabled, settings: {} })
      .onConflictDoUpdate({ target: [tenantModules.tenantId, tenantModules.moduleKey], set: { enabled, updatedAt: new Date() } });
    this.invalidate(tenantId);
  }

  /**
   * Throws what `setEnabled` would throw (404 not installed, 409 MODULE_DEPENDENCY) without
   * writing — lets callers validate a combined change (flag + settings) before persisting.
   */
  async assertCanSetEnabled(tenantId: string, key: ModuleKey, enabled: boolean): Promise<void> {
    if (!this.registry.has(key)) throw Errors.notFound('Módulo não instalado.');
    this.invalidate(tenantId);
    const rows = await this.load(tenantId);
    if (enabled) {
      const missing = this.registry.depsOf(key).filter((dep) => rows.get(dep)?.enabled !== true);
      if (missing.length > 0) {
        throw new AppError(
          409,
          'MODULE_DEPENDENCY',
          `Ative antes: ${missing.map((m) => MODULE_CATALOG[m].name).join(', ')}.`,
          { missing },
        );
      }
    } else {
      const dependents = this.registry.dependentsOf(key).filter((dep) => rows.get(dep)?.enabled === true);
      if (dependents.length > 0) {
        throw new AppError(
          409,
          'MODULE_DEPENDENCY',
          `Desative antes: ${dependents.map((m) => MODULE_CATALOG[m].name).join(', ')}.`,
          { dependents },
        );
      }
    }
  }

  /** Validates a settings patch exactly like `updateSettings` without writing (returns the parsed result). */
  async previewSettings(
    tenantId: string,
    key: ModuleKey,
    patch: Record<string, unknown>,
    opts: { clinicOnly?: boolean; replace?: boolean } = {},
  ): Promise<Record<string, unknown>> {
    return this.mergeAndValidate(tenantId, key, patch, opts);
  }

  private async mergeAndValidate(
    tenantId: string,
    key: ModuleKey,
    patch: Record<string, unknown>,
    opts: { clinicOnly?: boolean; replace?: boolean },
  ): Promise<Record<string, unknown>> {
    const def = this.registry.get(key);
    if (!def) throw Errors.notFound('Módulo não instalado.');
    if (opts.clinicOnly) {
      const allowed = new Set<string>((def.clinicEditableSettings ?? []) as string[]);
      const forbidden = Object.keys(patch).filter((k) => !allowed.has(k));
      if (forbidden.length > 0) {
        throw new AppError(403, 'FORBIDDEN', 'Algumas configurações só podem ser alteradas pela plataforma.', { fields: forbidden });
      }
    }
    const [current] = await this.db
      .select({ settings: tenantModules.settings })
      .from(tenantModules)
      .where(and(eq(tenantModules.tenantId, tenantId), eq(tenantModules.moduleKey, key)))
      .limit(1);
    const merged = opts.replace ? patch : deepMerge<Record<string, unknown>>(current?.settings ?? {}, patch);
    const parsed = def.settingsSchema.safeParse(merged);
    if (!parsed.success) {
      throw Errors.validation(
        'Configurações inválidas.',
        parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    }
    return parsed.data as Record<string, unknown>;
  }

  /**
   * Merges `patch` into the stored settings and validates with the module schema (400 on invalid).
   * With `clinicOnly`, only `clinicEditableSettings` keys may be changed (403 otherwise).
   * Returns the parsed settings.
   */
  async updateSettings(
    tenantId: string,
    key: ModuleKey,
    patch: Record<string, unknown>,
    opts: { clinicOnly?: boolean; replace?: boolean } = {},
  ): Promise<Record<string, unknown>> {
    this.invalidate(tenantId);
    const value = await this.mergeAndValidate(tenantId, key, patch, opts);
    await this.db
      .insert(tenantModules)
      .values({ tenantId, moduleKey: key, enabled: false, settings: value })
      .onConflictDoUpdate({ target: [tenantModules.tenantId, tenantModules.moduleKey], set: { settings: value, updatedAt: new Date() } });
    this.invalidate(tenantId);
    return value;
  }

  /** Drops the cache for one tenant (or all). Rows of uninstalled modules are kept untouched. */
  invalidate(tenantId?: string): void {
    if (tenantId) this.cache.delete(tenantId);
    else this.cache.clear();
  }

  /** Bulk read for several tenants (platform list screens). */
  async enabledByTenant(tenantIds: string[]): Promise<Map<string, ModuleKey[]>> {
    const out = new Map<string, ModuleKey[]>();
    if (tenantIds.length === 0) return out;
    const rows = await this.db
      .select({ tenantId: tenantModules.tenantId, moduleKey: tenantModules.moduleKey })
      .from(tenantModules)
      .where(and(inArray(tenantModules.tenantId, tenantIds), eq(tenantModules.enabled, true)));
    for (const id of tenantIds) out.set(id, []);
    for (const r of rows) {
      if (this.registry.has(r.moduleKey)) out.get(r.tenantId)?.push(r.moduleKey);
    }
    for (const [id, keys] of out) out.set(id, this.registry.keys.filter((k) => keys.includes(k)));
    return out;
  }
}
