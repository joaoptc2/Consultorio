import { type Env, loadEnv } from '../config/env.js';
import { exitWithStartupError } from '../config/startup.js';
import { runMigrations } from '../core/db/migrate.js';
import { createConsoleLogger } from '../core/logging/index.js';
import { apiModules } from '../modules/index.js';

/** `pnpm db:migrate` — applies core + module migrations (dependency order). */
async function main(): Promise<void> {
  let env: Env;
  try {
    env = loadEnv();
  } catch (err) {
    exitWithStartupError('As migrações não podem rodar.', err);
  }
  const logger = createConsoleLogger(env.LOG_LEVEL === 'silent' ? 'info' : env.LOG_LEVEL, { script: 'migrate' });
  const result = await runMigrations({ databaseUrl: env.DATABASE_URL, modules: apiModules, logger });
  logger.info(`migrations up to date (${result.applied.join(', ')})`);
}

main().catch((err: unknown) => {
  exitWithStartupError('Falha ao aplicar as migrações do banco de dados.', err, { databaseUrl: process.env.DATABASE_URL });
});
