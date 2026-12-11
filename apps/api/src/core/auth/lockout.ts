import { and, count, eq, gt, isNull, min, or, sql } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import type { Db } from '../db/client.js';
import { auditLogs } from '../db/schema.js';
import { AppError } from '../http/errors.js';
import { normalizeHost } from '../tenancy/resolver.js';

/**
 * Per-account login lockout (independent of IP and Host): after `maxFailures` wrong passwords in
 * `windowMs` (counted since the last successful login), further attempts — even with the right
 * password — get 429 until the window passes. Failures are the `*.login_failed` audit rows, so no
 * extra table is needed and every lockout is auditable.
 */
export const LOGIN_LOCKOUT = { maxFailures: 10, windowMs: 15 * 60_000 } as const;

export interface FailureScope {
  /** Null for platform admins. */
  tenantId: string | null;
  /** `auth.login_failed` | `platform.login_failed` */
  action: string;
  /** Known account (entity id of the audit rows)… */
  accountId?: string | null;
  /** …or the normalized e-mail tried for an unknown account (audit metadata). */
  email: string;
  /** Last successful login (failures before it are forgiven). */
  lastLoginAt?: Date | null;
}

export async function recentLoginFailures(db: Db, scope: FailureScope, now = new Date()): Promise<{ count: number; oldest: Date | null }> {
  const windowStart = new Date(now.getTime() - LOGIN_LOCKOUT.windowMs);
  const since = scope.lastLoginAt && scope.lastLoginAt > windowStart ? scope.lastLoginAt : windowStart;
  const who = scope.accountId
    ? or(eq(auditLogs.entityId, scope.accountId), sql`${auditLogs.metadata}->>'email' = ${scope.email}`)!
    : sql`${auditLogs.metadata}->>'email' = ${scope.email}`;
  const [row] = await db
    .select({ n: count(), oldest: min(auditLogs.createdAt) })
    .from(auditLogs)
    .where(
      and(
        scope.tenantId ? eq(auditLogs.tenantId, scope.tenantId) : isNull(auditLogs.tenantId),
        eq(auditLogs.action, scope.action),
        gt(auditLogs.createdAt, since),
        who,
      ),
    );
  return { count: Number(row?.n ?? 0), oldest: row?.oldest ?? null };
}

/** Throws 429 ACCOUNT_LOCKED when the account reached the failure limit. */
export async function assertNotLockedOut(db: Db, scope: FailureScope, now = new Date()): Promise<void> {
  const { count: failures, oldest } = await recentLoginFailures(db, scope, now);
  if (failures < LOGIN_LOCKOUT.maxFailures) return;
  const retryAfterSeconds = oldest ? Math.max(1, Math.ceil((oldest.getTime() + LOGIN_LOCKOUT.windowMs - now.getTime()) / 1000)) : 60;
  throw new AppError(429, 'ACCOUNT_LOCKED', 'Muitas tentativas incorretas. Aguarde alguns minutos e tente novamente.', { retryAfterSeconds });
}

/** Normalized e-mail of a login/recovery body (lowercase, trimmed, bounded). */
export function bodyEmail(request: FastifyRequest): string {
  const body = request.body as { email?: unknown } | undefined;
  return typeof body?.email === 'string' ? body.email.trim().toLowerCase().slice(0, 254) : '';
}

/**
 * Rate-limit key for tenant login/recovery: resolved tenant (never the raw Host header — port,
 * case or trailing-dot variants would get fresh buckets) + normalized e-mail. No IP: behind a proxy
 * with `trustProxy` the client controls X-Forwarded-For.
 */
export function tenantAccountKey(request: FastifyRequest): string {
  const tenant = request.tenantOrNull?.id ?? normalizeHost(request.host) ?? '-';
  return `acct|${tenant}|${bodyEmail(request)}`;
}

/** Rate-limit key for platform login: the normalized e-mail only (any Host reaches /api/platform without PLATFORM_HOST). */
export function platformAccountKey(request: FastifyRequest): string {
  return `platform|${bodyEmail(request)}`;
}
