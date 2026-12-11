import type { FastifyBaseLogger } from 'fastify';
import type { Db } from '../db/client.js';

/** Postgres channel announcing that tenants, domains or module flags changed (cache invalidation). */
export const TENANCY_CHANNEL = 'jornada_tenancy';

/**
 * Announces a tenancy change to every API process listening on the database (the server caches
 * Host → tenant and module flags in memory). Used by the platform routes (through
 * `TenantResolver.invalidate()`) and by CLI scripts that write tenants directly (seed), so a
 * recreated tenant is picked up at once instead of after the cache TTL. Never throws.
 */
export async function broadcastTenancyChange(db: Db, logger?: Pick<FastifyBaseLogger, 'warn'>): Promise<void> {
  try {
    await db.$client.notify(TENANCY_CHANNEL, String(process.pid));
  } catch (err) {
    logger?.warn({ err }, 'could not broadcast tenancy change');
  }
}

/**
 * Listens to tenancy changes announced by other processes (`LISTEN jornada_tenancy` on a dedicated
 * connection, re-established by the driver). Returns the function that stops listening. When LISTEN
 * is unavailable (e.g. a transaction-mode pooler) it logs a warning and the caches fall back to
 * their TTL.
 */
export async function listenTenancyChanges(db: Db, onChange: () => void, logger: FastifyBaseLogger): Promise<() => Promise<void>> {
  try {
    const sub = await db.$client.listen(TENANCY_CHANNEL, () => onChange());
    return async () => {
      await sub.unlisten().catch(() => undefined);
    };
  } catch (err) {
    logger.warn({ err }, 'LISTEN for tenancy changes unavailable; caches rely on their TTL');
    return async () => {};
  }
}
