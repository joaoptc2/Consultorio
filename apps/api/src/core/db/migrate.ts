import { existsSync } from 'node:fs';
import path from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import type { FastifyBaseLogger } from 'fastify';
import type { ApiModuleDefinition } from '../modules/types.js';
import { ModuleRegistry } from '../modules/registry.js';
import { coreMigrationsDir, moduleMigrationsDir } from '../paths.js';
import { createSql } from './client.js';

/** Schema holding the per-scope migration control tables (`__migrations_<scope>`). */
export const MIGRATIONS_SCHEMA = 'drizzle';
/** Advisory lock key so concurrent deploys never migrate at the same time. */
const MIGRATION_LOCK_KEY = 727_001;

export interface MigrationScope {
  scope: string;
  folder: string;
}

/** Core first, then each installed module in dependency order. Scopes without a journal are skipped. */
export function migrationScopes(modules: readonly ApiModuleDefinition[]): { run: MigrationScope[]; skipped: string[] } {
  const registry = new ModuleRegistry(modules);
  const all: MigrationScope[] = [
    { scope: 'core', folder: coreMigrationsDir() },
    ...registry.keys.map((key) => ({ scope: key, folder: moduleMigrationsDir(key) })),
  ];
  const run: MigrationScope[] = [];
  const skipped: string[] = [];
  for (const s of all) {
    if (existsSync(path.join(s.folder, 'meta', '_journal.json'))) run.push(s);
    else skipped.push(s.scope);
  }
  return { run, skipped };
}

/** Applies pending migrations of every scope (drizzle migrator, one control table per scope). */
export async function runMigrations(opts: {
  databaseUrl: string;
  modules: readonly ApiModuleDefinition[];
  logger: FastifyBaseLogger;
}): Promise<{ applied: string[]; skipped: string[] }> {
  const { run, skipped } = migrationScopes(opts.modules);
  const sql = createSql(opts.databaseUrl, { max: 1, appName: 'jornada-migrate' });
  try {
    await sql`select pg_advisory_lock(${MIGRATION_LOCK_KEY})`;
    try {
      const db = drizzle({ client: sql });
      for (const s of run) {
        opts.logger.info({ scope: s.scope }, 'applying migrations');
        await migrate(db, {
          migrationsFolder: s.folder,
          migrationsTable: `__migrations_${s.scope}`,
          migrationsSchema: MIGRATIONS_SCHEMA,
        });
      }
    } finally {
      await sql`select pg_advisory_unlock(${MIGRATION_LOCK_KEY})`;
    }
  } finally {
    await sql.end({ timeout: 5 });
  }
  if (skipped.length > 0) opts.logger.info({ skipped }, 'scopes without migrations (no journal yet)');
  return { applied: run.map((s) => s.scope), skipped };
}
