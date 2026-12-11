import { parseArgs } from 'node:util';
import { loadEnv } from '../config/env.js';
import { createCoreContext } from '../core/context.js';
import { closeDb, createDb } from '../core/db/client.js';
import { MemoryJobs } from '../core/jobs/memory.js';
import { createConsoleLogger } from '../core/logging/index.js';
import { LogMailer } from '../core/mail/index.js';
import { apiModules } from '../modules/index.js';
import { broadcastTenancyChange } from '../core/tenancy/sync.js';
import { demoSeedPolicy, seedDemoData } from './lib/demo-seed.js';

/** `pnpm db:seed [--reset]` — demo tenants, users and module data (dates relative to now). */
async function main(): Promise<void> {
  const { values } = parseArgs({ options: { reset: { type: 'boolean', default: false } }, strict: true });
  const env = loadEnv();
  const policy = demoSeedPolicy(env, { reset: values.reset });
  if (!policy.allowed) {
    console.error(policy.reason);
    process.exit(2);
  }
  const logger = createConsoleLogger(env.LOG_LEVEL === 'silent' ? 'info' : env.LOG_LEVEL, { script: 'seed' });
  const db = createDb(env.DATABASE_URL, { max: 4, appName: 'jornada-seed' });
  try {
    const core = createCoreContext({ env, db, logger, modules: apiModules, jobs: new MemoryJobs(), mail: new LogMailer(logger) });
    const result = await seedDemoData(core, { reset: values.reset, password: policy.password, localDomains: policy.localDomains });
    // Running servers cache Host → tenant: tell them the tenants were (re)created.
    await broadcastTenancyChange(db, logger);
    if (result.skipped) return;
    console.log('\nDados de demonstração criados (senha de todos: %s):', result.password);
    for (const t of result.tenants) {
      const where = t.domains.length > 0 ? t.domains.map((d) => (env.isProduction ? `https://${d}` : `http://${d}:5173`)).join(', ') : 'sem domínio (cadastre em /plataforma)';
      console.log(`  • ${t.slug}: ${where} — módulos: ${t.modules.join(', ')}`);
    }
    console.log('  • Plataforma: admin@plataforma.demo (em /plataforma)');
    console.log('  • Clínica Fadel: admin@fadel.demo, ana@fadel.demo, samir@fadel.demo, mariana@fadel.demo …');
    console.log('  • Clínica Aurora: admin@aurora.demo, clara@aurora.demo, rafael@aurora.demo, luisa@aurora.demo …\n');
    if (env.isProduction) console.log('Guarde a senha acima: ela não é exibida de novo. Troque-a ou remova as contas de demonstração depois.\n');
  } finally {
    await closeDb(db);
  }
}

main().catch((err: unknown) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
