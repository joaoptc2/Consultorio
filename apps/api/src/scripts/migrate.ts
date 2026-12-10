import { loadEnv } from '../config/env.js';
import { runMigrations } from '../core/db/migrate.js';
import { createConsoleLogger } from '../core/logging/index.js';
import { apiModules } from '../modules/index.js';

/** `pnpm db:migrate` — applies core + module migrations (dependency order). */
async function main(): Promise<void> {
  const env = loadEnv();
  const logger = createConsoleLogger(env.LOG_LEVEL === 'silent' ? 'info' : env.LOG_LEVEL, { script: 'migrate' });
  const result = await runMigrations({ databaseUrl: env.DATABASE_URL, modules: apiModules, logger });
  logger.info(`migrations up to date (${result.applied.join(', ')})`);
}

main().catch((err: unknown) => {
  console.error('Migration failed:', err);
  process.exit(1);
});
