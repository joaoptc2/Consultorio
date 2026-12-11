/**
 * Operator-facing startup messages (pt-BR, no stack traces): invalid configuration, database not
 * reachable, port in use… and one line per optional integration at boot (enabled or why not).
 * Used by server.ts and the CLI scripts (migrate, seed, create-platform-admin).
 */
import { EnvError } from './env.js';
import type { Env } from './env.js';
import { vapidConfigFromEnv } from '../core/notifications/web-push.js';

/** Where the operator fixes the configuration (Docker Compose on the server / local development). */
export const ENV_FILE_HINT =
  'Corrija o arquivo deploy/.env no servidor e aplique com: cd deploy && docker compose up -d (em desenvolvimento: apps/api/.env).';

export function formatEnvError(err: EnvError): string {
  const lines = err.issues.map((i) => `  • ${i.variable}: ${i.message}`);
  return [`Configuração inválida (${err.issues.length === 1 ? '1 variável' : `${err.issues.length} variáveis`}):`, ...lines, ENV_FILE_HINT].join('\n');
}

/** Error chain (`cause`) as a flat list, outermost first. */
function chain(err: unknown): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  let current: unknown = err;
  for (let i = 0; i < 5 && current && typeof current === 'object'; i++) {
    out.push(current as Record<string, unknown>);
    current = (current as { cause?: unknown }).cause;
  }
  return out;
}

function field(err: unknown, key: string): string | undefined {
  for (const e of chain(err)) {
    const v = e[key];
    if (typeof v === 'string' || typeof v === 'number') return String(v);
  }
  return undefined;
}

/** `host:port` of a postgres URL (never the user or the password). */
export function databaseTarget(url: string | undefined): string {
  if (!url) return 'DATABASE_URL';
  try {
    const u = new URL(url);
    return `${u.hostname}:${u.port || '5432'}${u.pathname}`;
  } catch {
    return 'DATABASE_URL (URL inválida)';
  }
}

/**
 * One readable paragraph for a startup failure. Known cases get an explanation and the next step;
 * anything else shows the error name and message only (no stack trace, no connection string).
 */
export function formatStartupError(err: unknown, ctx: { databaseUrl?: string; port?: number } = {}): string {
  if (err instanceof EnvError) return formatEnvError(err);
  const code = field(err, 'code');
  const db = databaseTarget(ctx.databaseUrl);
  switch (code) {
    case 'ECONNREFUSED':
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
    case 'ETIMEDOUT':
    case 'CONNECT_TIMEOUT':
      return `Não foi possível conectar ao PostgreSQL em ${db} (${code}). O serviço "db" está rodando e saudável? Confira com: cd deploy && docker compose ps (e docker compose logs db).`;
    case '28P01':
      return `O PostgreSQL recusou a senha (${db}). Atenção: o Postgres só lê POSTGRES_PASSWORD na PRIMEIRA inicialização do volume — se você trocou a senha em deploy/.env depois, volte a senha antiga ou altere-a dentro do banco (ALTER USER ... PASSWORD ...).`;
    case '3D000':
      return `O banco de dados de ${db} não existe. Confira POSTGRES_DB / DATABASE_URL em deploy/.env.`;
    case 'EADDRINUSE':
      return `A porta${ctx.port ? ` ${ctx.port}` : ''} já está em uso por outro processo. Pare o outro processo ou mude PORT.`;
    case 'EACCES':
    case 'EROFS':
      return `Sem permissão de escrita (${field(err, 'path') ?? 'arquivo'}). Confira STORAGE_DIR e as permissões do volume (no Docker: /data/storage pertence ao usuário "node").`;
    default: {
      const name = field(err, 'name') ?? (err instanceof Error ? err.name : 'Erro');
      const message = err instanceof Error ? err.message : String(err);
      return `${name}: ${message.split('\n')[0]}${code ? ` (${code})` : ''}`;
    }
  }
}

/** Prints the startup failure for the operator and exits (stack trace only with LOG_LEVEL=debug/trace). */
export function exitWithStartupError(prefix: string, err: unknown, ctx: { databaseUrl?: string; port?: number } = {}): never {
  console.error(`[jornada] ${prefix}\n${formatStartupError(err, ctx)}`);
  if (['debug', 'trace'].includes(process.env.LOG_LEVEL ?? '') && err instanceof Error && err.stack) console.error(err.stack);
  process.exit(1);
}

export interface IntegrationLine {
  integration: 'email' | 'push' | 'google' | 'whatsapp' | 'platform' | 'tls' | 'cookies' | 'tenancy';
  level: 'info' | 'warn';
  enabled: boolean;
  message: string;
}

/** One line per optional integration / risky setting, logged once when the server starts. */
export function integrationReport(env: Env): IntegrationLine[] {
  const lines: IntegrationLine[] = [];
  lines.push(
    env.SMTP_URL
      ? { integration: 'email', level: 'info', enabled: true, message: 'e-mail ativo (SMTP_URL configurado)' }
      : {
          integration: 'email',
          level: 'info',
          enabled: false,
          message: 'e-mail desativado (SMTP_URL vazio): convites e recuperação de senha não saem por e-mail — use o link do convite (copiar ou WhatsApp)',
        },
  );
  const vapid = vapidConfigFromEnv(env);
  lines.push(
    vapid
      ? vapid.subject.endsWith('@localhost')
        ? {
            integration: 'push',
            level: 'warn',
            enabled: true,
            message: `notificações push ativas, mas o remetente VAPID é ${vapid.subject} e o iPhone (Apple) recusa: defina VAPID_SUBJECT=mailto:voce@seudominio.com.br (ou PLATFORM_HOST/MAIL_FROM)`,
          }
        : { integration: 'push', level: 'info', enabled: true, message: `notificações push ativas (remetente VAPID ${vapid.subject})` }
      : {
          integration: 'push',
          level: 'info',
          enabled: false,
          message: 'notificações push desativadas (VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY vazios): gere o par com node dist/scripts/generate-vapid.js',
        },
  );
  const google = { GOOGLE_CLIENT_ID: env.GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET: env.GOOGLE_CLIENT_SECRET, GOOGLE_OAUTH_REDIRECT_URL: env.GOOGLE_OAUTH_REDIRECT_URL };
  const missing = Object.entries(google)
    .filter(([, v]) => !v)
    .map(([k]) => k);
  if (missing.length === 0) lines.push({ integration: 'google', level: 'info', enabled: true, message: `Google Agenda ativo (retorno OAuth: ${env.GOOGLE_OAUTH_REDIRECT_URL})` });
  else if (missing.length === 3) {
    lines.push({ integration: 'google', level: 'info', enabled: false, message: 'Google Agenda desativado (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET e GOOGLE_OAUTH_REDIRECT_URL vazios): a agenda funciona sem sincronizar' });
  } else {
    lines.push({ integration: 'google', level: 'warn', enabled: false, message: `Google Agenda desativado: configuração incompleta, faltam ${missing.join(', ')}` });
  }
  lines.push(
    env.WHATSAPP_FAKE_GATEWAY
      ? { integration: 'whatsapp', level: 'warn', enabled: true, message: 'WhatsApp SIMULADO (WHATSAPP_FAKE_GATEWAY=true): nenhuma mensagem sai de verdade' }
      : {
          integration: 'whatsapp',
          level: 'info',
          enabled: true,
          message: `WhatsApp em modo manual: cada clínica cola as credenciais do próprio app da Meta no painel (Graph API ${env.WHATSAPP_GRAPH_VERSION})`,
        },
  );
  if (env.isProduction) {
    if (!env.PLATFORM_HOST) {
      lines.push({ integration: 'platform', level: 'warn', enabled: false, message: 'PLATFORM_HOST vazio: o painel /plataforma responde em qualquer domínio e o OAuth do Google não tem um endereço fixo' });
    }
    if (!env.TLS_ASK_TOKEN) {
      lines.push({ integration: 'tls', level: 'warn', enabled: false, message: 'TLS_ASK_TOKEN vazio: o endpoint interno que autoriza certificados das clínicas está sem token (recomendado: openssl rand -hex 32)' });
    }
    if (!env.COOKIE_SECURE) {
      lines.push({ integration: 'cookies', level: 'warn', enabled: false, message: 'COOKIE_SECURE=false em produção: as sessões também funcionam por http — use só para testes sem HTTPS' });
    }
    if (env.DEFAULT_TENANT_SLUG) {
      lines.push({ integration: 'tenancy', level: 'warn', enabled: true, message: `DEFAULT_TENANT_SLUG=${env.DEFAULT_TENANT_SLUG}: qualquer domínio desconhecido abre essa clínica` });
    }
  }
  return lines;
}
