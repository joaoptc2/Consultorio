import type { ModuleServiceKey, ModuleServices } from './types.js';

export class ServiceRegistry {
  private readonly services = new Map<string, unknown>();

  provide<K extends ModuleServiceKey>(key: K, implementation: ModuleServices[K]): void {
    if (this.services.has(key as string)) throw new Error(`Service "${String(key)}" already provided`);
    this.services.set(key as string, implementation);
  }

  /** The service, or undefined when the providing module is not installed. */
  get<K extends ModuleServiceKey>(key: K): ModuleServices[K] | undefined {
    return this.services.get(key as string) as ModuleServices[K] | undefined;
  }

  /** The service; throws when missing. */
  require<K extends ModuleServiceKey>(key: K): ModuleServices[K] {
    const svc = this.get(key);
    if (svc === undefined) throw new Error(`Service "${String(key)}" is not available`);
    return svc;
  }

  has(key: ModuleServiceKey): boolean {
    return this.services.has(key as string);
  }

  keys(): string[] {
    return [...this.services.keys()];
  }
}
