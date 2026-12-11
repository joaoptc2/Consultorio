import { defineConfig } from 'drizzle-kit';

/**
 * Migrations are generated per scope — each module owns its tables and migrations:
 *   DRIZZLE_SCOPE=core    pnpm --filter @jornada/api db:generate
 *   DRIZZLE_SCOPE=journey pnpm --filter @jornada/api db:generate
 * Module schemas may import core tables (for foreign keys) but must only EXPORT their own tables.
 */
const SCOPES = {
  core: { schema: './src/core/db/schema.ts', out: './src/core/db/migrations' },
  journey: { schema: './src/modules/journey/schema.ts', out: './src/modules/journey/migrations' },
  chat: { schema: './src/modules/chat/schema.ts', out: './src/modules/chat/migrations' },
  agenda: { schema: './src/modules/agenda/schema.ts', out: './src/modules/agenda/migrations' },
  whatsapp: { schema: './src/modules/whatsapp/schema.ts', out: './src/modules/whatsapp/migrations' },
} as const;

type Scope = keyof typeof SCOPES;

const scope = (process.env.DRIZZLE_SCOPE ?? 'core') as Scope;
if (!(scope in SCOPES)) {
  throw new Error(`Unknown DRIZZLE_SCOPE "${scope}". Use one of: ${Object.keys(SCOPES).join(', ')}`);
}

export default defineConfig({
  dialect: 'postgresql',
  schema: SCOPES[scope].schema,
  out: SCOPES[scope].out,
  dbCredentials: { url: process.env.DATABASE_URL ?? 'postgres://jornada:jornada@localhost:5432/jornada_dev' },
  migrations: { table: `__migrations_${scope}`, schema: 'drizzle' },
  strict: true,
  verbose: true,
});
