import { parseArgs } from 'node:util';
import { type Env, loadEnv } from '../config/env.js';
import { exitWithStartupError } from '../config/startup.js';
import { createCoreContext } from '../core/context.js';
import { closeDb, createDb } from '../core/db/client.js';
import { MemoryJobs } from '../core/jobs/memory.js';
import { createConsoleLogger } from '../core/logging/index.js';
import { LogMailer } from '../core/mail/index.js';
import { apiModules } from '../modules/index.js';
import { broadcastTenancyChange } from '../core/tenancy/sync.js';
import { DEMO_PLATFORM_ADMIN_EMAIL, demoSeedPolicy, parseDemoDomains, seedDemoData } from './lib/demo-seed.js';
import { formatSeedSummary } from './lib/seed-summary.js';

const USAGE = `Uso: seed.js [--reset] [--domain <clínica>=<domínio> ...]
  --reset                 apaga TODOS os dados antes (em produção exige ALLOW_PRODUCTION_RESET=true)
  --domain fadel=<host>   domínio real de uma clínica de demonstração (repita para cada domínio;
                          clínicas: fadel, aurora). Ex.: --domain fadel=fadel.seudominio.com.br
Em produção o seed exige ALLOW_PRODUCTION_SEED=true e usa uma senha aleatória (exibida uma vez).`;

/** `pnpm db:seed [--reset] [--domain fadel=host]` — demo tenants, users and module data (dates relative to now). */
async function main(): Promise<void> {
  let values: { reset?: boolean; domain?: string[]; help?: boolean };
  try {
    ({ values } = parseArgs({
      options: { reset: { type: 'boolean', default: false }, domain: { type: 'string', multiple: true }, help: { type: 'boolean', short: 'h' } },
      strict: true,
    }));
  } catch (err) {
    console.error(`${err instanceof Error ? err.message : String(err)}\n\n${USAGE}`);
    process.exit(2);
  }
  if (values.help) {
    console.log(USAGE);
    return;
  }
  let domains: Record<string, string[]>;
  try {
    domains = parseDemoDomains(values.domain ?? []);
  } catch (err) {
    console.error(`${err instanceof Error ? err.message : String(err)}\n\n${USAGE}`);
    process.exit(2);
  }
  let env: Env;
  try {
    env = loadEnv();
  } catch (err) {
    exitWithStartupError('O seed não pode rodar.', err);
  }
  const policy = demoSeedPolicy(env, { reset: values.reset ?? false });
  if (!policy.allowed) {
    console.error(policy.reason);
    process.exit(2);
  }
  const logger = createConsoleLogger(env.LOG_LEVEL === 'silent' ? 'info' : env.LOG_LEVEL, { script: 'seed' });
  const db = createDb(env.DATABASE_URL, { max: 4, appName: 'jornada-seed' });
  try {
    const core = createCoreContext({ env, db, logger, modules: apiModules, jobs: new MemoryJobs(), mail: new LogMailer(logger) });
    const result = await seedDemoData(core, { reset: values.reset, password: policy.password, localDomains: policy.localDomains, domains });
    // Running servers cache Host → tenant: tell them the tenants were (re)created.
    await broadcastTenancyChange(db, logger);
    if (result.skipped) {
      console.log('\nO banco já tem clínicas: nada foi feito. Use --reset para recriar os dados de demonstração (apaga tudo).');
      if (Object.keys(domains).length > 0) {
        console.log('Para só adicionar um domínio a uma clínica que já existe, use o painel /plataforma (clínica → Domínios).');
      }
      console.log('');
      return;
    }
    const summary = formatSeedSummary(result, {
      isProduction: env.isProduction,
      platformHost: env.PLATFORM_HOST ?? '',
      platformAdminEmail: DEMO_PLATFORM_ADMIN_EMAIL,
      givenDomains: Object.values(domains).flat(),
    });
    console.log(summary.join('\n'));
  } finally {
    await closeDb(db);
  }
}

main().catch((err: unknown) => {
  exitWithStartupError('Falha ao criar os dados de demonstração.', err, { databaseUrl: process.env.DATABASE_URL });
});
