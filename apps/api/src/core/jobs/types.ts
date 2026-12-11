/**
 * Background jobs (pg-boss in production, in-memory in tests). Queue names are prefixed by the
 * module key (`agenda.google.pull`). Handlers receiving tenant data MUST check
 * `ctx.modules.isEnabled(data.tenantId, '<key>')` before acting.
 */
export interface JobInfo {
  id: string;
  name: string;
  retryCount: number;
  signal?: AbortSignal;
}

export type JobHandler<T extends object = Record<string, unknown>> = (data: T, job: JobInfo) => Promise<void>;

export interface RegisterJobOptions {
  /** Concurrent workers in this process (pg-boss localConcurrency). Default 1. */
  teamSize?: number;
  /** Retries before failing (default 3). */
  retryLimit?: number;
  /** Seconds between retries (default 30; exponential when retryBackoff). */
  retryDelay?: number;
  retryBackoff?: boolean;
  /** Max seconds a job may run (default 15 min). */
  expireInSeconds?: number;
  /**
   * Seconds a finished job (and its payload) stays in the pg-boss archive (default 7 days). Queues
   * whose payloads carry message content use a short value (applied when the queue is created).
   */
  deleteAfterSeconds?: number;
}

export interface SendJobOptions {
  /** Date, seconds from now, or ISO string. */
  startAfter?: Date | number | string;
  /** Deduplicates queued jobs with the same key. */
  singletonKey?: string;
  /** Throttle window for singletonKey (seconds). */
  singletonSeconds?: number;
  retryLimit?: number;
  priority?: number;
}

export interface ScheduleJobOptions {
  /** IANA time zone for the cron expression (default UTC). */
  tz?: string;
}

export interface Jobs {
  register<T extends object>(name: string, handler: JobHandler<T>, opts?: RegisterJobOptions): Promise<void>;
  send<T extends object>(name: string, data: T, opts?: SendJobOptions): Promise<string | null>;
  /** Recurring job (cron, 5 fields). The queue must have a registered handler. */
  schedule(name: string, cron: string, data?: object, opts?: ScheduleJobOptions): Promise<void>;
  unschedule(name: string): Promise<void>;
  /** Starts processing (server only; scripts and tests never call it on pg-boss). */
  start(): Promise<void>;
  stop(): Promise<void>;
}
