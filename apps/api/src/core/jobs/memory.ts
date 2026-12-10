import { randomUUID } from 'node:crypto';
import type { JobHandler, Jobs, RegisterJobOptions, ScheduleJobOptions, SendJobOptions } from './types.js';

export interface SentJob {
  id: string;
  name: string;
  data: object;
  opts: SendJobOptions;
}

export interface DrainResult {
  processed: number;
  failed: { name: string; id: string; error: unknown }[];
}

/**
 * In-memory Jobs for tests and CLI scripts: `send` records the job; `drain()` runs handlers until
 * the queue is empty (handlers may enqueue more). Singleton keys dedupe queued jobs like pg-boss.
 */
export class MemoryJobs implements Jobs {
  readonly handlers = new Map<string, { handler: JobHandler<object>; opts: RegisterJobOptions }>();
  readonly schedules = new Map<string, { cron: string; data?: object; opts?: ScheduleJobOptions }>();
  /** Every job ever sent (not cleared by drain). */
  readonly sent: SentJob[] = [];
  private queue: SentJob[] = [];

  async register<T extends object>(name: string, handler: JobHandler<T>, opts: RegisterJobOptions = {}): Promise<void> {
    if (this.handlers.has(name)) throw new Error(`Job "${name}" already registered`);
    this.handlers.set(name, { handler: handler as JobHandler<object>, opts });
  }

  async send<T extends object>(name: string, data: T, opts: SendJobOptions = {}): Promise<string | null> {
    if (opts.singletonKey && this.queue.some((j) => j.name === name && j.opts.singletonKey === opts.singletonKey)) {
      return null;
    }
    const job: SentJob = { id: randomUUID(), name, data, opts };
    this.sent.push(job);
    this.queue.push(job);
    return job.id;
  }

  async schedule(name: string, cron: string, data?: object, opts?: ScheduleJobOptions): Promise<void> {
    this.schedules.set(name, { cron, data, opts });
  }

  async unschedule(name: string): Promise<void> {
    this.schedules.delete(name);
  }

  async start(): Promise<void> {}
  async stop(): Promise<void> {}

  /** Jobs waiting to be drained (optionally filtered by name). */
  pending(name?: string): SentJob[] {
    return this.queue.filter((j) => !name || j.name === name);
  }

  /**
   * Runs queued jobs (optionally only one queue name) until none is left. By default rethrows the
   * first handler error after the queue is processed; pass `{ throwOnError: false }` to inspect
   * `failed` instead. Jobs without a handler stay queued.
   */
  async drain(opts: { name?: string; throwOnError?: boolean; maxIterations?: number } = {}): Promise<DrainResult> {
    const result: DrainResult = { processed: 0, failed: [] };
    const max = opts.maxIterations ?? 1000;
    for (let i = 0; i < max; i++) {
      const idx = this.queue.findIndex((j) => (!opts.name || j.name === opts.name) && this.handlers.has(j.name));
      if (idx === -1) break;
      const [job] = this.queue.splice(idx, 1) as [SentJob];
      const entry = this.handlers.get(job.name)!;
      try {
        await entry.handler(job.data, { id: job.id, name: job.name, retryCount: 0 });
      } catch (error) {
        result.failed.push({ name: job.name, id: job.id, error });
      }
      result.processed++;
    }
    if ((opts.throwOnError ?? true) && result.failed.length > 0) {
      const first = result.failed[0]!;
      throw first.error instanceof Error ? first.error : new Error(`Job ${first.name} failed: ${String(first.error)}`);
    }
    return result;
  }

  /** Runs a registered handler immediately (simulates a cron tick). */
  async trigger(name: string, data?: object): Promise<void> {
    const entry = this.handlers.get(name);
    if (!entry) throw new Error(`No handler registered for "${name}"`);
    await entry.handler(data ?? this.schedules.get(name)?.data ?? {}, { id: randomUUID(), name, retryCount: 0 });
  }

  /** Clears queued/sent jobs (handlers and schedules are kept). */
  reset(): void {
    this.queue = [];
    this.sent.length = 0;
  }
}
