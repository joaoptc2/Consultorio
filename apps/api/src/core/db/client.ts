import { drizzle, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres, { type Sql } from 'postgres';
import * as coreSchema from './schema.js';

export type CoreSchema = typeof coreSchema;
/**
 * Drizzle database handle used everywhere (core + modules). Module tables are imported directly
 * from their own `schema.ts` and used with the query builder (`db.select().from(journeyCases)`),
 * so the relational query API (`db.query.*`) only knows core tables.
 */
export type Db = PostgresJsDatabase<CoreSchema> & { $client: Sql };

export interface CreateDbOptions {
  /** Max pool size (default 10). */
  max?: number;
  /** Application name visible in pg_stat_activity. */
  appName?: string;
}

export function createSql(url: string, opts: CreateDbOptions = {}): Sql {
  return postgres(url, {
    max: opts.max ?? 10,
    idle_timeout: 30,
    connect_timeout: 15,
    onnotice: () => {},
    connection: { application_name: opts.appName ?? 'jornada-api' },
  });
}

export function createDb(url: string, opts: CreateDbOptions = {}): Db {
  const client = createSql(url, opts);
  return drizzle({ client, schema: coreSchema }) as Db;
}

export async function closeDb(db: Db): Promise<void> {
  await db.$client.end({ timeout: 5 });
}

/** Postgres error code of a (possibly drizzle-wrapped) database error. */
export function pgErrorCode(err: unknown): string | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 4 && current; depth++) {
    if (typeof current === 'object' && current !== null) {
      const code = (current as { code?: unknown }).code;
      if (typeof code === 'string' && /^[0-9A-Z]{5}$/.test(code)) return code;
      current = (current as { cause?: unknown }).cause;
    } else {
      break;
    }
  }
  return undefined;
}

export function isUniqueViolation(err: unknown): boolean {
  return pgErrorCode(err) === '23505';
}

/** Constraint name of a (possibly drizzle-wrapped) database error. */
export function pgErrorConstraint(err: unknown): string | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 4 && current; depth++) {
    if (typeof current === 'object' && current !== null) {
      const c = (current as { constraint_name?: unknown; constraint?: unknown }).constraint_name ??
        (current as { constraint?: unknown }).constraint;
      if (typeof c === 'string') return c;
      current = (current as { cause?: unknown }).cause;
    } else {
      break;
    }
  }
  return undefined;
}
