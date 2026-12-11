import { parseArgs } from 'node:util';
import { randomToken } from '../core/crypto/index.js';
import { type Env, loadEnv } from '../config/env.js';
import { exitWithStartupError } from '../config/startup.js';
import { closeDb, createDb } from '../core/db/client.js';
import { upsertPlatformAdmin } from '../core/platform/service.js';

const USAGE = `Uso: create-platform-admin --email <email> [--name <nome>] [--password <senha> | --password-stdin]
  sem senha: gera uma aleatória e mostra uma única vez
  --password-stdin: lê a senha da entrada padrão (não fica no histórico nem na lista de processos), ex.:
    printf '%s' "$SENHA" | docker compose exec -T app node dist/scripts/create-platform-admin.js --email voce@exemplo.com --password-stdin
Se o e-mail já existir, o nome e a senha são atualizados (serve para redefinir a senha).`;

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as string));
  // Only the trailing newline of `echo` is dropped: spaces inside/around a password are kept.
  return Buffer.concat(chunks).toString('utf8').replace(/\r?\n$/, '');
}

/**
 * Creates (or updates) a platform admin:
 *   node dist/scripts/create-platform-admin.js --email you@example.com --name "Seu Nome" [--password "..." | --password-stdin]
 * Without a password a random one is generated and printed once.
 */
async function main(): Promise<void> {
  let values: { email?: string; name?: string; password?: string; 'password-stdin'?: boolean; help?: boolean };
  try {
    ({ values } = parseArgs({
      options: {
        email: { type: 'string' },
        name: { type: 'string' },
        password: { type: 'string' },
        'password-stdin': { type: 'boolean', default: false },
        help: { type: 'boolean', short: 'h' },
      },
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
  const email = values.email?.trim().toLowerCase();
  if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    console.error(`Informe um e-mail válido em --email.\n\n${USAGE}`);
    process.exit(2);
  }
  if (values.password !== undefined && values['password-stdin']) {
    console.error(`Use --password OU --password-stdin, não os dois.\n\n${USAGE}`);
    process.exit(2);
  }
  const name = values.name?.trim() || email.split('@')[0]!;
  const supplied = values['password-stdin'] ? await readStdin() : values.password;
  const generated = !supplied;
  const password = supplied || randomToken(12);
  if (password.length < 8) {
    console.error('A senha deve ter pelo menos 8 caracteres.');
    process.exit(2);
  }
  let env: Env;
  try {
    env = loadEnv();
  } catch (err) {
    exitWithStartupError('Não foi possível criar o administrador.', err);
  }
  const db = createDb(env.DATABASE_URL, { max: 1, appName: 'jornada-cli' });
  try {
    const { admin, created } = await upsertPlatformAdmin(db, { email, name, password });
    console.log(`${created ? 'Criado' : 'Atualizado'}: ${admin.email} (${admin.name})`);
    if (generated) console.log(`Senha gerada (anote agora, não será exibida de novo): ${password}`);
    const host = env.PLATFORM_HOST;
    console.log(`Acesse ${host ? `${env.isProduction ? 'https' : 'http'}://${host}` : '<PLATFORM_HOST>'}/plataforma`);
  } finally {
    await closeDb(db);
  }
}

main().catch((err: unknown) => {
  exitWithStartupError('Falha ao criar o administrador da plataforma.', err, { databaseUrl: process.env.DATABASE_URL });
});
