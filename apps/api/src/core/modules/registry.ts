import { MODULE_CATALOG, type ModuleKey, isModuleKey, sortModulesByDependencies } from '@jornada/shared';
import type { ApiModuleDefinition } from './types.js';

/**
 * Validated, dependency-ordered list of installed modules (from `src/modules/index.ts`).
 * Throws at startup on unknown keys, duplicates, missing dependencies, cycles or settings schemas
 * without defaults.
 */
export class ModuleRegistry {
  readonly ordered: ApiModuleDefinition[];
  private readonly byKey: Map<ModuleKey, ApiModuleDefinition>;

  constructor(definitions: readonly ApiModuleDefinition[]) {
    const byKey = new Map<ModuleKey, ApiModuleDefinition>();
    for (const def of definitions) {
      if (!isModuleKey(def.key)) {
        throw new Error(`Module "${String(def.key)}" is not in MODULE_CATALOG (packages/shared/src/modules.ts)`);
      }
      if (byKey.has(def.key)) throw new Error(`Module "${def.key}" registered twice`);
      const defaults = def.settingsSchema.safeParse({});
      if (!defaults.success) {
        throw new Error(`Module "${def.key}": settingsSchema.parse({}) must succeed (give every field a default)`);
      }
      byKey.set(def.key, def);
    }
    this.byKey = byKey;
    for (const def of byKey.values()) {
      for (const dep of this.depsOf(def)) {
        if (!byKey.has(dep)) throw new Error(`Module "${def.key}" depends on "${dep}", which is not installed`);
      }
    }
    const extra: Partial<Record<ModuleKey, ModuleKey[]>> = {};
    for (const def of byKey.values()) if (def.dependsOn) extra[def.key] = def.dependsOn;
    const order = sortModulesByDependencies([...byKey.keys()], extra);
    this.ordered = order.map((k) => byKey.get(k)!);
  }

  get keys(): ModuleKey[] {
    return this.ordered.map((d) => d.key);
  }

  get(key: ModuleKey): ApiModuleDefinition | undefined {
    return this.byKey.get(key);
  }

  has(key: string): key is ModuleKey {
    return isModuleKey(key) && this.byKey.has(key);
  }

  /** Catalog dependencies + definition dependencies. */
  depsOf(def: ApiModuleDefinition | ModuleKey): ModuleKey[] {
    const d = typeof def === 'string' ? this.byKey.get(def) : def;
    const key = typeof def === 'string' ? def : def.key;
    return [...new Set([...(MODULE_CATALOG[key]?.dependsOn ?? []), ...(d?.dependsOn ?? [])])];
  }

  /** Installed modules that depend directly on `key`. */
  dependentsOf(key: ModuleKey): ModuleKey[] {
    return this.ordered.filter((d) => this.depsOf(d).includes(key)).map((d) => d.key);
  }
}
