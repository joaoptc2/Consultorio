import { describe, expect, it } from 'vitest';
import { apiModules } from '../../modules/index.js';
import { createConsoleLogger } from '../logging/index.js';
import { getTestEnv } from '../../test/helpers.js';
import { migrationScopes, runMigrations } from './migrate.js';

describe('migrations', () => {
  it('runs core first, then every installed module (all have a journal)', () => {
    const { run, skipped } = migrationScopes(apiModules);
    expect(run[0]?.scope).toBe('core');
    expect(run.map((s) => s.scope)).toEqual(expect.arrayContaining(['journey', 'chat', 'agenda', 'whatsapp']));
    expect(skipped).toEqual([]);
  });

  it('fails loudly when the core migrations are missing (image packaged without them) instead of skipping', async () => {
    expect(() => migrationScopes(apiModules, '/nao/existe/migrations')).toThrow(/Migrações do core não encontradas em \/nao\/existe\/migrations/);
    await expect(
      runMigrations({ databaseUrl: getTestEnv().DATABASE_URL, modules: apiModules, logger: createConsoleLogger('silent'), coreDir: '/nao/existe/migrations' }),
    ).rejects.toThrow(/deploy\/Dockerfile/);
  });

  it('is idempotent: running again applies nothing new and does not fail', async () => {
    const result = await runMigrations({ databaseUrl: getTestEnv().DATABASE_URL, modules: apiModules, logger: createConsoleLogger('silent') });
    expect(result.applied[0]).toBe('core');
  });
});
