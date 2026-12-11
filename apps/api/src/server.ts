import { constants } from 'node:fs';
import { access, mkdir } from 'node:fs/promises';
import type { FastifyBaseLogger } from 'fastify';
import { buildApp } from './app.js';
import { type Env, loadEnv } from './config/env.js';
import { exitWithStartupError, integrationReport } from './config/startup.js';
import { createDb } from './core/db/client.js';
import { PgBossJobs } from './core/jobs/pgboss.js';
import { createShutdown } from './core/lifecycle.js';
import { createConsoleLogger } from './core/logging/index.js';

/** The uploads folder must exist and be writable (exams, photos, logos, icons). Logged, not fatal. */
async function checkStorage(dir: string, log: FastifyBaseLogger): Promise<void> {
  try {
    await mkdir(dir, { recursive: true });
    await access(dir, constants.W_OK);
  } catch (err) {
    log.error({ err, dir }, 'STORAGE_DIR sem permissão de escrita: uploads (exames, fotos, logos) vão falhar — confira o volume /data/storage');
  }
}

/** Production/dev entrypoint: build the app, start jobs (pg-boss) and listen on HOST:PORT. */
async function main(): Promise<void> {
  let env: Env;
  try {
    env = loadEnv();
  } catch (err) {
    exitWithStartupError('O servidor não pode iniciar.', err);
  }
  const db = createDb(env.DATABASE_URL, { max: 15 });
  const jobs = new PgBossJobs(env.DATABASE_URL, createConsoleLogger(env.LOG_LEVEL, { component: 'jobs' }));
  const app = await buildApp({ env, db, jobs });
  jobs.useLogger(app.log);

  // One line per optional integration (enabled, or why not) — the first thing to read on a new server.
  for (const line of integrationReport(env)) app.log[line.level]({ integration: line.integration, enabled: line.enabled }, line.message);
  await checkStorage(env.STORAGE_DIR, app.log);

  // Below the compose stop_grace_period (30 s): HTTP + sockets, then jobs, then the pool.
  const shutdown = createShutdown({ app, jobs, closeDb: () => db.$client.end({ timeout: 5 }), logger: app.log, timeoutMs: 25_000 });
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
  // Crash (Docker restarts the container) but through the logger: the default printout would carry
  // the raw error, including the SQL parameters of a failed query.
  process.on('uncaughtException', (err) => {
    app.log.fatal({ err }, 'uncaught exception');
    process.exit(1);
  });
  process.on('unhandledRejection', (err) => {
    app.log.fatal({ err }, 'unhandled promise rejection');
    process.exit(1);
  });

  await jobs.start();
  await app.listen({ port: env.PORT, host: env.HOST });
}

main().catch((err: unknown) => {
  exitWithStartupError('Falha ao iniciar o servidor.', err, { databaseUrl: process.env.DATABASE_URL, port: Number(process.env.PORT) || undefined });
});
