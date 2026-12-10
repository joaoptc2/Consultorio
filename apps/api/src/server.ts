import { buildApp } from './app.js';
import { loadEnv } from './config/env.js';
import { createDb } from './core/db/client.js';
import { PgBossJobs } from './core/jobs/pgboss.js';
import { createConsoleLogger } from './core/logging/index.js';

/** Production/dev entrypoint: build the app, start jobs (pg-boss) and listen on HOST:PORT. */
async function main(): Promise<void> {
  const env = loadEnv();
  const db = createDb(env.DATABASE_URL, { max: 15 });
  const jobs = new PgBossJobs(env.DATABASE_URL, createConsoleLogger(env.LOG_LEVEL, { component: 'jobs' }));
  const app = await buildApp({ env, db, jobs });
  jobs.useLogger(app.log);

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    app.log.info({ signal }, 'shutting down');
    const timer = setTimeout(() => process.exit(1), 20_000);
    timer.unref();
    try {
      await jobs.stop();
      await app.close();
      await db.$client.end({ timeout: 5 });
      process.exit(0);
    } catch (err) {
      app.log.error({ err }, 'error during shutdown');
      process.exit(1);
    }
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));

  await jobs.start();
  await app.listen({ port: env.PORT, host: env.HOST });
}

main().catch((err: unknown) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
