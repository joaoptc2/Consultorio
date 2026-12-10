import postgres from 'postgres';
import { runMigrations } from '../core/db/migrate.js';
import { createConsoleLogger } from '../core/logging/index.js';
import { apiModules } from '../modules/index.js';

export const DEFAULT_TEST_DATABASE_URL = 'postgres://jornada:jornada@localhost:5432/jornada_test';

/** Creates the test database if missing, recreates its schemas and applies every migration. */
export default async function globalSetup(): Promise<void> {
  process.env.NODE_ENV = 'test';
  const url = process.env.DATABASE_URL_TEST ?? DEFAULT_TEST_DATABASE_URL;
  const parsed = new URL(url);
  const dbName = decodeURIComponent(parsed.pathname.replace(/^\//, ''));
  if (!/^[a-zA-Z0-9_]+$/.test(dbName)) throw new Error(`Unsafe test database name: ${dbName}`);

  const adminUrl = new URL(url);
  adminUrl.pathname = '/postgres';
  const admin = postgres(adminUrl.toString(), { max: 1, onnotice: () => {} });
  try {
    const exists = await admin`select 1 from pg_database where datname = ${dbName}`;
    if (exists.length === 0) await admin.unsafe(`create database "${dbName}"`);
  } finally {
    await admin.end({ timeout: 5 });
  }

  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await sql.unsafe('drop schema if exists public cascade; create schema public; drop schema if exists drizzle cascade; drop schema if exists pgboss cascade;');
  } finally {
    await sql.end({ timeout: 5 });
  }

  await runMigrations({ databaseUrl: url, modules: apiModules, logger: createConsoleLogger('warn') });
}
