import type { FastifyBaseLogger, FastifyServerOptions } from 'fastify';
import type { Env } from '../../config/env.js';
import { pathOf } from '../tenancy/plugin.js';

/** Paths removed from every log line (pino `redact`). */
export const REDACT_PATHS = [
  'req.headers.cookie',
  'req.headers.authorization',
  'req.headers["x-goog-channel-token"]',
  'req.headers["x-hub-signature-256"]',
  'res.headers["set-cookie"]',
  'password',
  'newPassword',
  'currentPassword',
  'passwordHash',
  'token',
  'refreshToken',
  'accessToken',
  '*.password',
  '*.newPassword',
  '*.currentPassword',
  '*.passwordHash',
  '*.token',
  '*.refreshToken',
  '*.accessToken',
  '*.refresh_token',
  '*.access_token',
  'appSecret',
  '*.appSecret',
  'verifyToken',
  '*.verifyToken',
];

/**
 * Query parameters masked in logged URLs: opaque secrets (tokens, OAuth code/state) and personal
 * data typed in searches (patient names, e-mail, CPF, phone — LGPD data minimization).
 */
// `hub.verify_token` / `hub.challenge`: WhatsApp webhook handshake (Meta).
const REDACTED_QUERY_PARAMS = ['token', 'code', 'state', 'q', 'search', 'query', 'email', 'cpf', 'phone', 'name', 'hub.verify_token', 'hub.challenge'];
const escapeRe = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const REDACTED_QUERY_RE = new RegExp(`([?&](?:${REDACTED_QUERY_PARAMS.map(escapeRe).join('|')})=)[^&#]+`, 'gi');

/** Masks opaque tokens (invite/reset paths, OAuth params) and personal data in query strings before logging. */
export function redactUrl(url: string | undefined): string | undefined {
  if (!url) return url;
  // Decode the path first (as the router does) so `/%63onvite/<token>` is masked too.
  const q = url.indexOf('?');
  const normalized = pathOf(url) + (q === -1 ? '' : url.slice(q));
  return normalized
    .replace(/(\/(?:invite|convite|reset-password|redefinir-senha)\/)[^/?#]+/g, '$1[REDACTED]')
    .replace(REDACTED_QUERY_RE, '$1[REDACTED]');
}

export function buildLoggerOptions(env: Env, override?: boolean | object): FastifyServerOptions['logger'] {
  if (override === false) return false;
  const base = {
    level: env.LOG_LEVEL,
    redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
    serializers: {
      req(req: { method: string; url: string; hostname?: string; host?: string; ip?: string; id?: string }) {
        return { id: req.id, method: req.method, url: redactUrl(req.url), host: req.host ?? req.hostname, ip: req.ip };
      },
    },
    ...(typeof override === 'object' ? override : {}),
  };
  if (env.NODE_ENV === 'development' && process.stdout.isTTY) {
    return { ...base, transport: { target: 'pino-pretty', options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } } };
  }
  return base;
}

type LogFn = FastifyBaseLogger['info'];
const LEVELS = ['trace', 'debug', 'info', 'warn', 'error', 'fatal'] as const;

/**
 * Minimal FastifyBaseLogger for CLI scripts (migrate/seed) that do not create a Fastify instance.
 */
export function createConsoleLogger(level: string = 'info', bindings: Record<string, unknown> = {}): FastifyBaseLogger {
  const threshold = level === 'silent' ? Infinity : Math.max(0, LEVELS.indexOf(level as (typeof LEVELS)[number]));
  const make =
    (lvl: (typeof LEVELS)[number]): LogFn =>
    ((objOrMsg: unknown, ...rest: unknown[]) => {
      if (LEVELS.indexOf(lvl) < threshold) return;
      const out = lvl === 'error' || lvl === 'fatal' ? console.error : lvl === 'warn' ? console.warn : console.log;
      const prefix = Object.keys(bindings).length ? `${JSON.stringify(bindings)} ` : '';
      if (typeof objOrMsg === 'string') out(`[${lvl}] ${prefix}${objOrMsg}`, ...rest);
      else out(`[${lvl}] ${prefix}${rest.map(String).join(' ')}`, objOrMsg instanceof Error ? objOrMsg : JSON.stringify(objOrMsg));
    }) as LogFn;
  const logger = {
    level,
    trace: make('trace'),
    debug: make('debug'),
    info: make('info'),
    warn: make('warn'),
    error: make('error'),
    fatal: make('fatal'),
    silent: (() => {}) as LogFn,
    child: (b: Record<string, unknown>) => createConsoleLogger(level, { ...bindings, ...b }),
  };
  return logger as unknown as FastifyBaseLogger;
}
