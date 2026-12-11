import type { FastifyBaseLogger } from 'fastify';
import { PgBoss } from 'pg-boss';
import type { JobHandler, Jobs, RegisterJobOptions, ScheduleJobOptions, SendJobOptions } from './types.js';

interface Registration {
  name: string;
  handler: JobHandler<object>;
  opts: RegisterJobOptions;
}

/**
 * pg-boss 12 implementation. `register()`/`schedule()` called before `start()` are queued and
 * applied on start (queues are created before `work`/`send`/`schedule`, as v12 requires).
 */
export class PgBossJobs implements Jobs {
  private boss: PgBoss | null = null;
  private starting: Promise<void> | null = null;
  private readonly registrations = new Map<string, Registration>();
  private readonly schedules = new Map<string, { cron: string; data?: object; opts?: ScheduleJobOptions }>();
  private readonly createdQueues = new Set<string>();

  constructor(
    private readonly connectionString: string,
    private logger: FastifyBaseLogger,
    private readonly options: { schema?: string } = {},
  ) {}

  /** Swaps the logger (server.ts passes the Fastify logger once the app exists). */
  useLogger(logger: FastifyBaseLogger): void {
    this.logger = logger.child({ component: 'jobs' });
  }

  get started(): boolean {
    return this.boss !== null;
  }

  async register<T extends object>(name: string, handler: JobHandler<T>, opts: RegisterJobOptions = {}): Promise<void> {
    if (this.registrations.has(name)) throw new Error(`Job "${name}" already registered`);
    const reg: Registration = { name, handler: handler as JobHandler<object>, opts };
    this.registrations.set(name, reg);
    if (this.boss) await this.startWorker(this.boss, reg);
  }

  async send<T extends object>(name: string, data: T, opts: SendJobOptions = {}): Promise<string | null> {
    const boss = await this.requireBoss();
    await this.ensureQueue(boss, name, this.registrations.get(name)?.opts);
    return boss.send(name, data, {
      ...(opts.startAfter !== undefined ? { startAfter: opts.startAfter } : {}),
      ...(opts.singletonKey ? { singletonKey: opts.singletonKey } : {}),
      ...(opts.singletonSeconds ? { singletonSeconds: opts.singletonSeconds } : {}),
      ...(opts.retryLimit !== undefined ? { retryLimit: opts.retryLimit } : {}),
      ...(opts.priority !== undefined ? { priority: opts.priority } : {}),
    });
  }

  async schedule(name: string, cron: string, data?: object, opts?: ScheduleJobOptions): Promise<void> {
    this.schedules.set(name, { cron, data, opts });
    if (this.boss) await this.applySchedule(this.boss, name);
  }

  async unschedule(name: string): Promise<void> {
    this.schedules.delete(name);
    if (this.boss) await this.boss.unschedule(name);
  }

  async start(): Promise<void> {
    if (this.boss) return;
    if (this.starting) return this.starting;
    this.starting = (async () => {
      const boss = new PgBoss({
        connectionString: this.connectionString,
        schema: this.options.schema ?? 'pgboss',
        application_name: 'jornada-jobs',
      });
      boss.on('error', (err: unknown) => this.logger.error({ err }, 'pg-boss error'));
      await boss.start();
      this.boss = boss;
      for (const reg of this.registrations.values()) await this.startWorker(boss, reg);
      for (const name of this.schedules.keys()) await this.applySchedule(boss, name);
      this.logger.info({ queues: [...this.registrations.keys()] }, 'jobs started');
    })();
    try {
      await this.starting;
    } finally {
      this.starting = null;
    }
  }

  async stop(): Promise<void> {
    const boss = this.boss;
    this.boss = null;
    this.createdQueues.clear();
    if (boss) await boss.stop({ graceful: true, timeout: 10_000 });
  }

  private async requireBoss(): Promise<PgBoss> {
    if (this.starting) await this.starting;
    if (!this.boss) throw new Error('Jobs not started (call jobs.start() in the server process)');
    return this.boss;
  }

  private async ensureQueue(boss: PgBoss, name: string, opts?: RegisterJobOptions): Promise<void> {
    if (this.createdQueues.has(name)) return;
    const existing = await boss.getQueue(name);
    if (!existing) {
      await boss.createQueue(name, {
        retryLimit: opts?.retryLimit ?? 3,
        retryDelay: opts?.retryDelay ?? 30,
        retryBackoff: opts?.retryBackoff ?? true,
        expireInSeconds: opts?.expireInSeconds ?? 900,
        ...(opts?.deleteAfterSeconds !== undefined ? { deleteAfterSeconds: opts.deleteAfterSeconds } : {}),
      });
    }
    this.createdQueues.add(name);
  }

  private async startWorker(boss: PgBoss, reg: Registration): Promise<void> {
    await this.ensureQueue(boss, reg.name, reg.opts);
    await boss.work<object>(reg.name, { localConcurrency: reg.opts.teamSize ?? 1, batchSize: 1 }, async (jobs) => {
      for (const job of jobs) {
        try {
          await reg.handler(job.data ?? {}, { id: job.id, name: job.name, retryCount: job.retryCount, signal: job.signal });
        } catch (err) {
          this.logger.error({ err, job: job.name, jobId: job.id }, 'job failed');
          throw err;
        }
      }
    });
  }

  private async applySchedule(boss: PgBoss, name: string): Promise<void> {
    const s = this.schedules.get(name);
    if (!s) return;
    await this.ensureQueue(boss, name, this.registrations.get(name)?.opts);
    await boss.schedule(name, s.cron, s.data ?? null, s.opts?.tz ? { tz: s.opts.tz } : {});
  }
}
