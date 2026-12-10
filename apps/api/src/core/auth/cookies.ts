import type { FastifyReply } from 'fastify';
import { PLATFORM_SESSION_HINT_COOKIE, SESSION_HINT_COOKIE } from '@jornada/shared';
import type { Env } from '../../config/env.js';
import { ACCESS_TOKEN_TTL_SECONDS, PLATFORM_REFRESH_TTL_SECONDS, REFRESH_TOKEN_TTL_SECONDS } from './jwt.js';

/** Tenant user access token (JWT, 15 min). */
export const ACCESS_COOKIE = 'jr_at';
/** Tenant user refresh token (opaque, rotating, 30 days). */
export const REFRESH_COOKIE = 'jr_rt';
/** Platform admin access token. */
export const PLATFORM_ACCESS_COOKIE = 'jr_pat';
/** Platform admin refresh token. */
export const PLATFORM_REFRESH_COOKIE = 'jr_prt';

/** JS-readable "a session may exist" flags (value `1`, no secret) — see @jornada/shared. */
export { PLATFORM_SESSION_HINT_COOKIE, SESSION_HINT_COOKIE };

export const REFRESH_COOKIE_PATH = '/api/auth';
export const PLATFORM_REFRESH_COOKIE_PATH = '/api/platform/auth';

function base(env: Env) {
  return { httpOnly: true, sameSite: 'lax' as const, secure: env.COOKIE_SECURE };
}

function hint(env: Env) {
  return { httpOnly: false, sameSite: 'lax' as const, secure: env.COOKIE_SECURE, path: '/' };
}

export function setAuthCookies(reply: FastifyReply, env: Env, accessToken: string, refreshToken?: string): void {
  reply.setCookie(ACCESS_COOKIE, accessToken, { ...base(env), path: '/', maxAge: ACCESS_TOKEN_TTL_SECONDS });
  if (refreshToken) {
    reply.setCookie(REFRESH_COOKIE, refreshToken, { ...base(env), path: REFRESH_COOKIE_PATH, maxAge: REFRESH_TOKEN_TTL_SECONDS });
  }
  reply.setCookie(SESSION_HINT_COOKIE, '1', { ...hint(env), maxAge: REFRESH_TOKEN_TTL_SECONDS });
}

export function clearAuthCookies(reply: FastifyReply, env: Env): void {
  reply.clearCookie(ACCESS_COOKIE, { ...base(env), path: '/' });
  reply.clearCookie(REFRESH_COOKIE, { ...base(env), path: REFRESH_COOKIE_PATH });
  reply.clearCookie(SESSION_HINT_COOKIE, hint(env));
}

export function setPlatformCookies(reply: FastifyReply, env: Env, accessToken: string, refreshToken?: string): void {
  reply.setCookie(PLATFORM_ACCESS_COOKIE, accessToken, { ...base(env), path: '/', maxAge: ACCESS_TOKEN_TTL_SECONDS });
  if (refreshToken) {
    reply.setCookie(PLATFORM_REFRESH_COOKIE, refreshToken, {
      ...base(env),
      path: PLATFORM_REFRESH_COOKIE_PATH,
      maxAge: PLATFORM_REFRESH_TTL_SECONDS,
    });
  }
  reply.setCookie(PLATFORM_SESSION_HINT_COOKIE, '1', { ...hint(env), maxAge: PLATFORM_REFRESH_TTL_SECONDS });
}

export function clearPlatformCookies(reply: FastifyReply, env: Env): void {
  reply.clearCookie(PLATFORM_ACCESS_COOKIE, { ...base(env), path: '/' });
  reply.clearCookie(PLATFORM_REFRESH_COOKIE, { ...base(env), path: PLATFORM_REFRESH_COOKIE_PATH });
  reply.clearCookie(PLATFORM_SESSION_HINT_COOKIE, hint(env));
}
