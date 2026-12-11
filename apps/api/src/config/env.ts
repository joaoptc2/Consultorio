import { z } from 'zod';
import { fromApiRoot } from '../core/paths.js';

/** Development-only secrets. Rejected in production. */
const DEV_JWT_SECRET = 'dev-only-jwt-secret-change-me-0123456789abcdef';
const DEV_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');

/** Empty or blank values count as "not set". */
function optionalValue(v: string | undefined): string | undefined {
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

/** Treats empty strings as "not set" so `.env` files with `FOO=` behave like missing vars. */
const optionalString = z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), z.string().trim().optional());

const booleanFromEnv = z.preprocess((v) => {
  if (typeof v === 'boolean') return v;
  if (typeof v !== 'string' || v.trim() === '') return undefined;
  return ['1', 'true', 'yes', 'on'].includes(v.trim().toLowerCase());
}, z.boolean().optional());

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  HOST: optionalString.transform((v) => v ?? '0.0.0.0'),
  DATABASE_URL: optionalString.transform((v) => v ?? 'postgres://jornada:jornada@localhost:5432/jornada_dev'),
  DATABASE_URL_TEST: optionalString.transform((v) => v ?? 'postgres://jornada:jornada@localhost:5432/jornada_test'),
  JWT_SECRET: optionalString,
  APP_ENCRYPTION_KEY: optionalString,
  COOKIE_SECURE: booleanFromEnv,
  DEFAULT_TENANT_SLUG: optionalString,
  PLATFORM_HOST: optionalString.transform((v) => v?.toLowerCase().replace(/:\d+$/, '')),
  PUBLIC_BASE_URL_TEMPLATE: optionalString,
  STORAGE_DIR: optionalString.transform((v) => v ?? './storage'),
  // Whole MiB only: the Caddyfile builds `{$UPLOAD_MAX_MB}.9MiB`, so "15.5" would break the proxy
  // (OPS-5). Empty means "not set", like the other variables.
  UPLOAD_MAX_MB: z.preprocess(
    (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
    z.coerce.number().int().min(1).max(200).default(15),
  ),
  WEB_DIST_DIR: optionalString.transform((v) => v ?? '../web/dist'),
  VAPID_PUBLIC_KEY: optionalString,
  VAPID_PRIVATE_KEY: optionalString,
  VAPID_SUBJECT: optionalString,
  SMTP_URL: optionalString,
  MAIL_FROM: optionalString,
  GOOGLE_CLIENT_ID: optionalString,
  GOOGLE_CLIENT_SECRET: optionalString,
  GOOGLE_OAUTH_REDIRECT_URL: optionalString,
  TLS_ASK_TOKEN: optionalString,
  // WhatsApp Cloud API (module `whatsapp`, manual mode: the secrets belong to each clinic, in the DB).
  WHATSAPP_GRAPH_VERSION: optionalString.pipe(
    z
      .string()
      .regex(/^v\d{1,3}\.\d$/, 'use the form v25.0')
      .optional(),
  ),
  WHATSAPP_GRAPH_BASE_URL: optionalString.pipe(z.url({ protocol: /^https?$/ }).optional()),
  WHATSAPP_FAKE_GATEWAY: booleanFromEnv,
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
});

export interface Env {
  NODE_ENV: 'development' | 'test' | 'production';
  isProduction: boolean;
  isTest: boolean;
  PORT: number;
  HOST: string;
  DATABASE_URL: string;
  DATABASE_URL_TEST: string;
  JWT_SECRET: string;
  /** 32 raw bytes decoded from APP_ENCRYPTION_KEY (base64). */
  APP_ENCRYPTION_KEY: Buffer;
  COOKIE_SECURE: boolean;
  DEFAULT_TENANT_SLUG: string | undefined;
  PLATFORM_HOST: string | undefined;
  PUBLIC_BASE_URL_TEMPLATE: string | undefined;
  /** Absolute path (relative values are resolved from the api package root). */
  STORAGE_DIR: string;
  UPLOAD_MAX_MB: number;
  /** Absolute path (relative values are resolved from the api package root). */
  WEB_DIST_DIR: string;
  VAPID_PUBLIC_KEY: string | undefined;
  VAPID_PRIVATE_KEY: string | undefined;
  VAPID_SUBJECT: string | undefined;
  SMTP_URL: string | undefined;
  MAIL_FROM: string | undefined;
  GOOGLE_CLIENT_ID: string | undefined;
  GOOGLE_CLIENT_SECRET: string | undefined;
  GOOGLE_OAUTH_REDIRECT_URL: string | undefined;
  TLS_ASK_TOKEN: string | undefined;
  /** Graph API version of the WhatsApp Cloud API calls (default `v25.0`). */
  WHATSAPP_GRAPH_VERSION: string;
  /** Graph API base URL, without trailing slash (default `https://graph.facebook.com`; tests point it to a mock). */
  WHATSAPP_GRAPH_BASE_URL: string;
  /** Development/test only: every WhatsApp account uses the fake gateway (refused in production). */
  WHATSAPP_FAKE_GATEWAY: boolean;
  LOG_LEVEL: 'fatal' | 'error' | 'warn' | 'info' | 'debug' | 'trace' | 'silent';
}

/** One invalid/missing variable, with an operator-facing explanation (pt-BR). */
export interface EnvIssue {
  variable: string;
  message: string;
}

/** Invalid environment: every problem found, per variable (see `formatEnvError` in startup.ts). */
export class EnvError extends Error {
  readonly issues: EnvIssue[];
  constructor(issues: EnvIssue[]) {
    super(`Invalid environment: ${issues.map((i) => `${i.variable}: ${i.message}`).join('; ')}`);
    this.name = 'EnvError';
    this.issues = issues;
  }
}

/** Explanations for values that do not parse (the zod message is generic and may be in English). */
const FORMAT_HINTS: Record<string, string> = {
  NODE_ENV: 'use development, test ou production',
  PORT: 'número inteiro de 1 a 65535',
  UPLOAD_MAX_MB: 'número inteiro de 1 a 200, sem casas decimais (ex.: 15)',
  LOG_LEVEL: 'use fatal, error, warn, info, debug, trace ou silent',
  WHATSAPP_GRAPH_VERSION: 'use o formato v25.0 (ou deixe vazio)',
  WHATSAPP_GRAPH_BASE_URL: 'URL http(s) completa (ou deixe vazio para usar https://graph.facebook.com)',
};

const HOSTNAME_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;

function isHttpsOrLoopback(raw: string): boolean {
  const url = new URL(raw);
  return url.protocol === 'https:' || ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
}

function decodeKey(raw: string): Buffer | null {
  try {
    const buf = Buffer.from(raw, 'base64');
    return buf.length === 32 ? buf : null;
  } catch {
    return null;
  }
}

/**
 * Why a database URL cannot work, or null. The Compose file builds it from POSTGRES_PASSWORD, so a
 * password with `/ @ # ? %` (e.g. from `openssl rand -base64`) silently points to the wrong host.
 */
export function databaseUrlProblem(url: string): string | null {
  const special = 'a senha (POSTGRES_PASSWORD) parece ter caracteres que quebram a URL (/ @ # ? % ou espaço) — use só letras e números (openssl rand -hex 24) ou codifique-os (%2F, %40…)';
  if (!/^postgres(?:ql)?:\/\//i.test(url)) return 'use o formato postgres://USUARIO:SENHA@HOST:5432/BANCO';
  const rest = url.slice(url.indexOf('://') + 3);
  const authority = rest.split(/[/?#]/)[0] ?? '';
  if (/\s/.test(url) || (rest.includes('@') && !authority.includes('@')) || (authority.match(/@/g) ?? []).length > 1) return special;
  try {
    decodeURIComponent(authority);
    const parsed = new URL(url);
    if (!parsed.hostname) return 'falta o host do banco: postgres://USUARIO:SENHA@HOST:5432/BANCO';
  } catch {
    return special;
  }
  return null;
}

/**
 * Reads and validates the environment. Fails fast (throws EnvError) on invalid values and, in
 * production, when JWT_SECRET / APP_ENCRYPTION_KEY are missing, weak or equal to the dev defaults.
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const issues: EnvIssue[] = [];
  let parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    // Report every unparseable variable, then keep validating the rest (all problems in one go).
    const bad = new Set<string>();
    for (const i of parsed.error.issues) {
      const variable = String(i.path[0] ?? '?');
      if (bad.has(variable)) continue;
      bad.add(variable);
      issues.push({ variable, message: FORMAT_HINTS[variable] ?? i.message });
    }
    parsed = EnvSchema.safeParse(Object.fromEntries(Object.entries(source).filter(([k]) => !bad.has(k))));
    if (!parsed.success) throw new EnvError(issues);
  }
  const e = parsed.data;
  const isProduction = e.NODE_ENV === 'production';
  const problem = (variable: string, message: string) => issues.push({ variable, message });

  if (isProduction && !optionalValue(source.DATABASE_URL)) {
    problem('DATABASE_URL', 'obrigatório em produção (no Docker Compose ele é montado a partir de POSTGRES_USER, POSTGRES_PASSWORD e POSTGRES_DB)');
  } else if (optionalValue(source.DATABASE_URL)) {
    const dbProblem = databaseUrlProblem(e.DATABASE_URL);
    if (dbProblem) problem('DATABASE_URL', dbProblem);
  }

  let jwtSecret = e.JWT_SECRET;
  if (!jwtSecret) {
    if (isProduction) problem('JWT_SECRET', 'obrigatório em produção, mínimo de 32 caracteres — gere com: openssl rand -base64 48');
    jwtSecret = DEV_JWT_SECRET;
  } else if (jwtSecret.length < 32) {
    problem('JWT_SECRET', `precisa ter pelo menos 32 caracteres (tem ${jwtSecret.length}) — gere com: openssl rand -base64 48`);
  } else if (isProduction && jwtSecret === DEV_JWT_SECRET) {
    problem('JWT_SECRET', 'não use o valor de desenvolvimento em produção — gere com: openssl rand -base64 48');
  }

  let encryptionKey: Buffer;
  if (!e.APP_ENCRYPTION_KEY) {
    if (isProduction) problem('APP_ENCRYPTION_KEY', 'obrigatório em produção: exatamente 32 bytes em base64 — gere com: openssl rand -base64 32');
    encryptionKey = Buffer.from(DEV_ENCRYPTION_KEY, 'base64');
  } else {
    const key = decodeKey(e.APP_ENCRYPTION_KEY);
    if (!key) {
      problem('APP_ENCRYPTION_KEY', 'precisa ser exatamente 32 bytes em base64 — gere com: openssl rand -base64 32');
      encryptionKey = Buffer.alloc(32);
    } else {
      if (isProduction && e.APP_ENCRYPTION_KEY === DEV_ENCRYPTION_KEY) {
        problem('APP_ENCRYPTION_KEY', 'não use o valor de desenvolvimento em produção — gere com: openssl rand -base64 32');
      }
      encryptionKey = key;
    }
  }

  if (e.PLATFORM_HOST && !HOSTNAME_RE.test(e.PLATFORM_HOST)) {
    problem('PLATFORM_HOST', 'informe só o domínio, sem https:// e sem barra (ex.: plataforma.seudominio.com.br)');
  }
  if (e.TLS_ASK_TOKEN && !/^[A-Za-z0-9_-]+$/.test(e.TLS_ASK_TOKEN)) {
    problem('TLS_ASK_TOKEN', 'use apenas letras e números (o valor vai na URL do Caddy) — gere com: openssl rand -hex 32');
  }
  if (e.SMTP_URL && !/^smtps?:\/\/[^\s]+$/i.test(e.SMTP_URL)) {
    problem('SMTP_URL', 'use o formato smtps://USUARIO:SENHA@HOST:465 ou smtp://USUARIO:SENHA@HOST:587');
  }
  if (e.GOOGLE_OAUTH_REDIRECT_URL && !/^https?:\/\/[^\s]+$/i.test(e.GOOGLE_OAUTH_REDIRECT_URL)) {
    problem('GOOGLE_OAUTH_REDIRECT_URL', 'URL completa, ex.: https://plataforma.seudominio.com.br/api/m/agenda/public/google/callback');
  }
  if (e.VAPID_PUBLIC_KEY && !e.VAPID_PRIVATE_KEY) problem('VAPID_PRIVATE_KEY', 'obrigatório quando VAPID_PUBLIC_KEY está preenchido (gere o par com generate-vapid)');
  if (e.VAPID_PRIVATE_KEY && !e.VAPID_PUBLIC_KEY) problem('VAPID_PUBLIC_KEY', 'obrigatório quando VAPID_PRIVATE_KEY está preenchido (gere o par com generate-vapid)');
  if (isProduction && e.WHATSAPP_FAKE_GATEWAY) {
    problem('WHATSAPP_FAKE_GATEWAY', 'não pode ser ligado em produção (simularia todos os envios do WhatsApp) — remova a linha ou use false');
  }
  // The clinics' access tokens travel in the Authorization header: plain http only to a local mock.
  if (isProduction && e.WHATSAPP_GRAPH_BASE_URL && !isHttpsOrLoopback(e.WHATSAPP_GRAPH_BASE_URL)) {
    problem('WHATSAPP_GRAPH_BASE_URL', 'precisa usar https em produção (http só para um simulador local em localhost) — normalmente deixe vazio');
  }

  if (issues.length > 0) throw new EnvError(issues);

  return Object.freeze({
    NODE_ENV: e.NODE_ENV,
    isProduction,
    isTest: e.NODE_ENV === 'test',
    PORT: e.PORT,
    HOST: e.HOST,
    DATABASE_URL: e.DATABASE_URL,
    DATABASE_URL_TEST: e.DATABASE_URL_TEST,
    JWT_SECRET: jwtSecret,
    APP_ENCRYPTION_KEY: encryptionKey,
    COOKIE_SECURE: e.COOKIE_SECURE ?? isProduction,
    DEFAULT_TENANT_SLUG: e.DEFAULT_TENANT_SLUG,
    PLATFORM_HOST: e.PLATFORM_HOST,
    PUBLIC_BASE_URL_TEMPLATE: e.PUBLIC_BASE_URL_TEMPLATE,
    STORAGE_DIR: fromApiRoot(e.STORAGE_DIR),
    UPLOAD_MAX_MB: e.UPLOAD_MAX_MB,
    WEB_DIST_DIR: fromApiRoot(e.WEB_DIST_DIR),
    VAPID_PUBLIC_KEY: e.VAPID_PUBLIC_KEY,
    VAPID_PRIVATE_KEY: e.VAPID_PRIVATE_KEY,
    VAPID_SUBJECT: e.VAPID_SUBJECT,
    SMTP_URL: e.SMTP_URL,
    MAIL_FROM: e.MAIL_FROM,
    GOOGLE_CLIENT_ID: e.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: e.GOOGLE_CLIENT_SECRET,
    GOOGLE_OAUTH_REDIRECT_URL: e.GOOGLE_OAUTH_REDIRECT_URL,
    TLS_ASK_TOKEN: e.TLS_ASK_TOKEN,
    WHATSAPP_GRAPH_VERSION: e.WHATSAPP_GRAPH_VERSION ?? 'v25.0',
    WHATSAPP_GRAPH_BASE_URL: (e.WHATSAPP_GRAPH_BASE_URL ?? 'https://graph.facebook.com').replace(/\/+$/, ''),
    WHATSAPP_FAKE_GATEWAY: e.WHATSAPP_FAKE_GATEWAY ?? false,
    LOG_LEVEL: e.LOG_LEVEL,
  });
}

/**
 * Env for tests: development defaults, DATABASE_URL pointing to DATABASE_URL_TEST, quiet logs.
 * `overrides` lets a test tweak single values (e.g. `{ SMTP_URL: 'smtp://x' }`).
 */
export function loadTestEnv(overrides: Record<string, string | undefined> = {}): Env {
  const base = loadEnv({ ...process.env, NODE_ENV: 'test', ...overrides });
  return Object.freeze({
    ...base,
    DATABASE_URL: overrides.DATABASE_URL ?? base.DATABASE_URL_TEST,
    LOG_LEVEL: (overrides.LOG_LEVEL as Env['LOG_LEVEL'] | undefined) ?? 'silent',
    DEFAULT_TENANT_SLUG: overrides.DEFAULT_TENANT_SLUG,
    PLATFORM_HOST: overrides.PLATFORM_HOST,
  });
}
