import type { FastifyBaseLogger } from 'fastify';

export interface ShutdownParts {
  /** Fastify app: `close()` stops accepting connections, closes the sockets (preClose) and waits for in-flight requests. */
  app: { close(): Promise<unknown> };
  /** Background jobs (pg-boss): graceful stop, waits for running handlers. */
  jobs: { stop(): Promise<void> };
  /** Closes the database pool (last: requests and jobs above still need it). */
  closeDb(): Promise<void>;
  logger: FastifyBaseLogger;
  /** Force exit after this many ms (keep it below the compose `stop_grace_period`, 30 s). */
  timeoutMs?: number;
  exit?: (code: number) => void;
}

/**
 * SIGTERM/SIGINT handler of the server: HTTP + Socket.IO first (no new work), then the job workers
 * (finish what is running), then the database pool. Exits 0 when everything closed in time, 1 on
 * error or timeout. Calling it again while it runs is a no-op.
 */
export function createShutdown(parts: ShutdownParts): (signal: string) => Promise<void> {
  const exit = parts.exit ?? ((code: number) => process.exit(code));
  let running: Promise<void> | null = null;
  return (signal: string) => {
    if (running) return running;
    running = (async () => {
      const started = Date.now();
      parts.logger.info({ signal }, 'shutting down');
      const timer = setTimeout(() => {
        parts.logger.error({ signal, timeoutMs: parts.timeoutMs ?? 20_000 }, 'shutdown timed out; forcing exit');
        exit(1);
      }, parts.timeoutMs ?? 20_000);
      timer.unref();
      try {
        await parts.app.close();
        await parts.jobs.stop();
        await parts.closeDb();
        clearTimeout(timer);
        parts.logger.info({ signal, ms: Date.now() - started }, 'shutdown complete');
        exit(0);
      } catch (err) {
        clearTimeout(timer);
        parts.logger.error({ err }, 'error during shutdown');
        exit(1);
      }
    })();
    return running;
  };
}
