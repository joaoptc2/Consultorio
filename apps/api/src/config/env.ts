import { z } from 'zod';
import { fromApiRoot } from '../core/paths.js';

/** Development-only secrets. Rejected in production. */
const DEV_JWT_SECRET = 'dev-only-jwt-secret-change-me-0123456789abcdef';
const DEV_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');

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

export class EnvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'EnvError';
  }
}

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
 * Reads and validates the environment. Fails fast (throws EnvError) on invalid values and, in
 * production, when JWT_SECRET / APP_ENCRYPTION_KEY are missing, weak or equal to the dev defaults.
 */
export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const parsed = EnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new EnvError(`Invalid environment: ${issues}`);
  }
  const e = parsed.data;
  const isProduction = e.NODE_ENV === 'production';
  const problems: string[] = [];

  let jwtSecret = e.JWT_SECRET;
  if (!jwtSecret) {
    if (isProduction) problems.push('JWT_SECRET is required in production');
    jwtSecret = DEV_JWT_SECRET;
  } else if (jwtSecret.length < 32) {
    problems.push('JWT_SECRET must have at least 32 characters');
  } else if (isProduction && jwtSecret === DEV_JWT_SECRET) {
    problems.push('JWT_SECRET must not use the development default in production');
  }

  let encryptionKey: Buffer;
  if (!e.APP_ENCRYPTION_KEY) {
    if (isProduction) problems.push('APP_ENCRYPTION_KEY is required in production (32 bytes, base64)');
    encryptionKey = Buffer.from(DEV_ENCRYPTION_KEY, 'base64');
  } else {
    const key = decodeKey(e.APP_ENCRYPTION_KEY);
    if (!key) {
      problems.push('APP_ENCRYPTION_KEY must be 32 bytes encoded as base64 (openssl rand -base64 32)');
      encryptionKey = Buffer.alloc(32);
    } else {
      if (isProduction && e.APP_ENCRYPTION_KEY === DEV_ENCRYPTION_KEY) {
        problems.push('APP_ENCRYPTION_KEY must not use the development default in production');
      }
      encryptionKey = key;
    }
  }

  if (e.VAPID_PUBLIC_KEY && !e.VAPID_PRIVATE_KEY) problems.push('VAPID_PRIVATE_KEY is required when VAPID_PUBLIC_KEY is set');
  if (isProduction && e.WHATSAPP_FAKE_GATEWAY) {
    problems.push('WHATSAPP_FAKE_GATEWAY must not be enabled in production (it fakes every WhatsApp delivery)');
  }
  // The clinics' access tokens travel in the Authorization header: plain http only to a local mock.
  if (isProduction && e.WHATSAPP_GRAPH_BASE_URL && !isHttpsOrLoopback(e.WHATSAPP_GRAPH_BASE_URL)) {
    problems.push('WHATSAPP_GRAPH_BASE_URL must use https in production (plain http is accepted only for a loopback mock)');
  }

  if (problems.length > 0) throw new EnvError(`Invalid environment: ${problems.join('; ')}`);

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
