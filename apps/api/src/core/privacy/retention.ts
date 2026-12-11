import { and, isNotNull, lt, or } from 'drizzle-orm';
import { type CoreContext, createModuleContext } from '../context.js';
import { notifications, sessions, userTokens } from '../db/schema.js';

/**
 * Retention periods of operational data (LGPD art. 15/16: keep only while needed). Clinical
 * records and the audit log are NOT purged here: the medical record follows the CFM 20-year rule
 * and the audit log is the clinic's accountability trail (its archiving period is a per-clinic
 * legal decision — docs/DECISIONS.md).
 */
export const RETENTION = {
  /** Revoked or expired sessions (IP + user agent) after this many days. */
  sessionDays: 30,
  /** Used or expired invite/reset tokens. */
  userTokenDays: 30,
  /** Notifications already read. */
  readNotificationDays: 180,
} as const;

export const RETENTION_JOB = 'core.retention';
/** Daily at 03:17 (server time), outside clinic hours. */
export const RETENTION_CRON = '17 3 * * *';

const daysAgo = (now: Date, days: number) => new Date(now.getTime() - days * 86_400_000);

/** Runs every purge (core tables + each module's `purgeExpiredData`) and returns the counts. */
export async function runRetention(core: CoreContext, now = new Date()): Promise<Record<string, number>> {
  const db = core.db;
  const sessionCut = daysAgo(now, RETENTION.sessionDays);
  const tokenCut = daysAgo(now, RETENTION.userTokenDays);
  const notificationCut = daysAgo(now, RETENTION.readNotificationDays);

  const deletedSessions = await db
    .delete(sessions)
    .where(or(and(isNotNull(sessions.revokedAt), lt(sessions.revokedAt, sessionCut)), lt(sessions.expiresAt, sessionCut)))
    .returning({ id: sessions.id });
  const deletedTokens = await db
    .delete(userTokens)
    .where(or(and(isNotNull(userTokens.usedAt), lt(userTokens.usedAt, tokenCut)), lt(userTokens.expiresAt, tokenCut)))
    .returning({ id: userTokens.id });
  const deletedNotifications = await db
    .delete(notifications)
    .where(and(isNotNull(notifications.readAt), lt(notifications.readAt, notificationCut)))
    .returning({ id: notifications.id });

  const counts: Record<string, number> = {
    sessions: deletedSessions.length,
    userTokens: deletedTokens.length,
    notifications: deletedNotifications.length,
  };
  for (const def of core.registry.ordered) {
    if (!def.purgeExpiredData) continue;
    const moduleCounts = await def.purgeExpiredData(createModuleContext(core, def.key), now);
    for (const [k, v] of Object.entries(moduleCounts)) counts[`${def.key}.${k}`] = v;
  }
  return counts;
}

/** Registers and schedules the daily retention job (server only). */
export async function registerRetentionJob(core: CoreContext): Promise<void> {
  await core.jobs.register(
    RETENTION_JOB,
    async () => {
      const counts = await runRetention(core);
      core.logger.info({ counts }, 'retention purge finished');
    },
    { retryLimit: 1, retryDelay: 600, expireInSeconds: 1800 },
  );
  await core.jobs.schedule(RETENTION_JOB, RETENTION_CRON);
}
