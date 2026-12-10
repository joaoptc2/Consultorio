import { parseArgs } from 'node:util';
import { loadEnv } from '../config/env.js';
import { createCoreContext } from '../core/context.js';
import { closeDb, createDb } from '../core/db/client.js';
import { MemoryJobs } from '../core/jobs/memory.js';
import { createConsoleLogger } from '../core/logging/index.js';
import { LogMailer } from '../core/mail/index.js';
import { apiModules } from '../modules/index.js';
import { DEMO_PASSWORD, seedDemoData } from './lib/demo-seed.js';

/** `pnpm db:seed [--reset]` — demo tenants, users and module data (dates relative to now). */
async function main(): Promise<void> {
  const { values } = parseArgs({ options: { reset: { type: 'boolean', default: false } }, strict: true });
  const env = loadEnv();
  if (env.isProduction && values.reset && process.env.ALLOW_PRODUCTION_RESET !== 'true') {
    console.error('Recusado: --reset em produção apaga todos os dados. Defina ALLOW_PRODUCTION_RESET=true se for intencional.');
    process.exit(2);
  }
  const logger = createConsoleLogger(env.LOG_LEVEL === 'silent' ? 'info' : env.LOG_LEVEL, { script: 'seed' });
  const db = createDb(env.DATABASE_URL, { max: 4, appName: 'jornada-seed' });
  try {
    const core = createCoreContext({ env, db, logger, modules: apiModules, jobs: new MemoryJobs(), mail: new LogMailer(logger) });
    const result = await seedDemoData(core, { reset: values.reset });
    if (result.skipped) return;
    console.log('\nDados de demonstração criados (senha de todos: %s):', DEMO_PASSWORD);
    for (const t of result.tenants) {
      console.log(`  • ${t.slug}: ${t.domains.map((d) => `http://${d}:5173`).join(', ')} — módulos: ${t.modules.join(', ')}`);
    }
    console.log('  • Plataforma: admin@plataforma.demo (em /plataforma)');
    console.log('  • Clínica Fadel: admin@fadel.demo, ana@fadel.demo, samir@fadel.demo, mariana@fadel.demo …');
    console.log('  • Clínica Aurora: admin@aurora.demo, clara@aurora.demo, rafael@aurora.demo, luisa@aurora.demo …\n');
  } finally {
    await closeDb(db);
  }
}

main().catch((err: unknown) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
