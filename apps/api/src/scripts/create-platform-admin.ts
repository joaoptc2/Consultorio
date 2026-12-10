import { parseArgs } from 'node:util';
import { randomToken } from '../core/crypto/index.js';
import { loadEnv } from '../config/env.js';
import { closeDb, createDb } from '../core/db/client.js';
import { upsertPlatformAdmin } from '../core/platform/service.js';

/**
 * Creates (or updates) a platform admin:
 *   node dist/scripts/create-platform-admin.js --email you@example.com --name "Seu Nome" [--password "..."]
 * Without --password a random one is generated and printed once.
 */
async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { email: { type: 'string' }, name: { type: 'string' }, password: { type: 'string' } },
    strict: true,
  });
  const email = values.email?.trim().toLowerCase();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    console.error('Uso: create-platform-admin --email <email> --name <nome> [--password <senha>]');
    process.exit(2);
  }
  const name = values.name?.trim() || email.split('@')[0]!;
  const generated = !values.password;
  const password = values.password ?? randomToken(12);
  if (password.length < 8) {
    console.error('A senha deve ter pelo menos 8 caracteres.');
    process.exit(2);
  }
  const env = loadEnv();
  const db = createDb(env.DATABASE_URL, { max: 1, appName: 'jornada-cli' });
  try {
    const { admin, created } = await upsertPlatformAdmin(db, { email, name, password });
    console.log(`${created ? 'Criado' : 'Atualizado'}: ${admin.email} (${admin.name})`);
    if (generated) console.log(`Senha gerada (anote agora, não será exibida de novo): ${password}`);
  } finally {
    await closeDb(db);
  }
}

main().catch((err: unknown) => {
  console.error('Falha ao criar o administrador da plataforma:', err);
  process.exit(1);
});
