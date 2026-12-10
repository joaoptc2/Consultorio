import type { Sql } from 'postgres';

/** Truncates every table of the `public` schema (core + modules). Migration tables live in `drizzle`. */
export async function truncateAllTables(sql: Sql): Promise<void> {
  const rows = await sql<{ tablename: string }[]>`select tablename from pg_tables where schemaname = 'public'`;
  if (rows.length === 0) return;
  const list = rows.map((r) => `"public"."${r.tablename.replace(/"/g, '""')}"`).join(', ');
  await sql.unsafe(`truncate table ${list} restart identity cascade`);
}
