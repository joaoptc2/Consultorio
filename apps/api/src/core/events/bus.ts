import type { FastifyBaseLogger } from 'fastify';
import type { DomainEventHandler, DomainEventName, DomainEvents } from './types.js';

/**
 * Typed in-process event bus. `emit` runs every listener concurrently and resolves when all have
 * settled; listener errors are logged and never propagate to the emitter. Callers may `await`
 * (deterministic, used in tests) or fire-and-forget with `void bus.emit(...)`.
 */
export class EventBus {
  private readonly handlers = new Map<DomainEventName, Set<DomainEventHandler<DomainEventName>>>();

  constructor(private readonly logger: FastifyBaseLogger) {}

  on<K extends DomainEventName>(name: K, handler: DomainEventHandler<K>): () => void {
    let set = this.handlers.get(name);
    if (!set) {
      set = new Set();
      this.handlers.set(name, set);
    }
    set.add(handler as DomainEventHandler<DomainEventName>);
    return () => this.off(name, handler);
  }

  off<K extends DomainEventName>(name: K, handler: DomainEventHandler<K>): void {
    this.handlers.get(name)?.delete(handler as DomainEventHandler<DomainEventName>);
  }

  listenerCount(name: DomainEventName): number {
    return this.handlers.get(name)?.size ?? 0;
  }

  async emit<K extends DomainEventName>(name: K, payload: DomainEvents[K]): Promise<void> {
    const set = this.handlers.get(name);
    if (!set || set.size === 0) return;
    const results = await Promise.allSettled(
      [...set].map(async (handler) => {
        await (handler as DomainEventHandler<K>)(payload);
      }),
    );
    for (const r of results) {
      if (r.status === 'rejected') {
        this.logger.error({ err: r.reason, event: name }, 'domain event listener failed');
      }
    }
  }

  clear(): void {
    this.handlers.clear();
  }
}
