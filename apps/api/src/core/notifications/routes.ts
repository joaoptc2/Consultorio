import { and, count, desc, eq, inArray, isNull, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import {
  IdParamsSchema,
  NOTIFICATION_READ_SOCKET_EVENT,
  NotificationListQuerySchema,
  NotificationListResponseSchema,
  NotificationReadResponseSchema,
  type NotificationReadEvent,
  OkResponseSchema,
  PushPublicKeyResponseSchema,
  PushSubscriptionBodySchema,
  PushUnsubscribeBodySchema,
  UnreadCountResponseSchema,
} from '@jornada/shared';
import type { Db } from '../db/client.js';
import { notifications, pushSubscriptions } from '../db/schema.js';
import { AppError, Errors } from '../http/errors.js';
import { requireAuth } from '../http/guards.js';
import type { ZodFastifyInstance } from '../modules/types.js';
import { notificationToDto } from './notifier.js';
import { isAllowedPushEndpoint } from './web-push.js';
import { perUserRateLimit } from '../http/rate-limit.js';

/** Keyset cursor: exact (microsecond) creation timestamp + id of the last item of a page. */
interface Cursor {
  ts: string;
  id: string;
}

const CURSOR_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;
/** created_at rendered with microseconds (JS Dates only keep milliseconds). */
const createdAtText = sql<string>`to_char(${notifications.createdAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

function encodeCursor(c: Cursor): string {
  return Buffer.from(`${c.ts}|${c.id}`).toString('base64url');
}

function decodeCursor(raw: string | undefined): Cursor | null {
  if (!raw) return null;
  try {
    const [ts, id] = Buffer.from(raw, 'base64url').toString('utf8').split('|');
    if (!ts || !CURSOR_TS_RE.test(ts) || !id || !z.uuid().safeParse(id).success) return null;
    return { ts, id };
  } catch {
    return null;
  }
}

export async function unreadCount(db: Db, tenantId: string, userId: string): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(notifications)
    .where(and(eq(notifications.tenantId, tenantId), eq(notifications.userId, userId), isNull(notifications.readAt)));
  return Number(row?.value ?? 0);
}

/**
 * In-app notifications (`/api/notifications/*`) and Web Push subscriptions (`/api/push/*`) of the
 * logged user. Marking as read emits `notification:read` to the user's other tabs/devices.
 */
export async function notificationRoutes(app: ZodFastifyInstance): Promise<void> {
  const core = app.core;

  app.get(
    '/api/notifications',
    { onRequest: requireAuth, schema: { querystring: NotificationListQuerySchema, response: { 200: NotificationListResponseSchema } } },
    async (request) => {
      const user = request.user;
      const { limit, unread } = request.query;
      const rawCursor = request.query.cursor ?? request.query.before;
      const cursor = decodeCursor(rawCursor);
      if (rawCursor && !cursor) throw Errors.validation('Cursor inválido.');
      const conditions: SQL[] = [eq(notifications.tenantId, user.tenantId), eq(notifications.userId, user.id)];
      if (unread === 'true' || unread === '1') conditions.push(isNull(notifications.readAt));
      if (cursor) {
        conditions.push(sql`(${notifications.createdAt}, ${notifications.id}) < (${cursor.ts}::timestamptz, ${cursor.id}::uuid)`);
      }
      const rows = await core.db
        .select({ row: notifications, ts: createdAtText })
        .from(notifications)
        .where(and(...conditions))
        .orderBy(desc(notifications.createdAt), desc(notifications.id))
        .limit(limit + 1);
      const page = rows.slice(0, limit);
      const last = page[page.length - 1];
      return {
        items: page.map((r) => notificationToDto(r.row)),
        unreadCount: await unreadCount(core.db, user.tenantId, user.id),
        nextCursor: rows.length > limit && last ? encodeCursor({ ts: last.ts, id: last.row.id }) : null,
      };
    },
  );

  app.get(
    '/api/notifications/unread-count',
    { onRequest: requireAuth, schema: { response: { 200: UnreadCountResponseSchema } } },
    async (request, reply) => {
      reply.header('cache-control', 'no-store');
      return { count: await unreadCount(core.db, request.user.tenantId, request.user.id) };
    },
  );

  app.post(
    '/api/notifications/:id/read',
    { onRequest: requireAuth, schema: { params: IdParamsSchema, response: { 200: NotificationReadResponseSchema } } },
    async (request) => {
      const user = request.user;
      const [row] = await core.db
        .select({ id: notifications.id, readAt: notifications.readAt })
        .from(notifications)
        .where(and(eq(notifications.tenantId, user.tenantId), eq(notifications.userId, user.id), eq(notifications.id, request.params.id)))
        .limit(1);
      if (!row) throw Errors.notFound('Notificação não encontrada.');
      if (!row.readAt) {
        await core.db
          .update(notifications)
          .set({ readAt: new Date() })
          .where(and(eq(notifications.tenantId, user.tenantId), eq(notifications.userId, user.id), eq(notifications.id, row.id)));
      }
      const count = await unreadCount(core.db, user.tenantId, user.id);
      const event: NotificationReadEvent = { ids: [row.id], unreadCount: count };
      core.realtime.toUser(user.tenantId, user.id, NOTIFICATION_READ_SOCKET_EVENT, event);
      return { ok: true as const, unreadCount: count };
    },
  );

  app.post(
    '/api/notifications/read-all',
    { onRequest: requireAuth, schema: { response: { 200: NotificationReadResponseSchema } } },
    async (request) => {
      const user = request.user;
      await core.db
        .update(notifications)
        .set({ readAt: new Date() })
        .where(and(eq(notifications.tenantId, user.tenantId), eq(notifications.userId, user.id), isNull(notifications.readAt)));
      const event: NotificationReadEvent = { ids: 'all', unreadCount: 0 };
      core.realtime.toUser(user.tenantId, user.id, NOTIFICATION_READ_SOCKET_EVENT, event);
      return { ok: true as const, unreadCount: 0 };
    },
  );

  // ------------------------------------------------------------------ push

  app.get('/api/push/public-key', { schema: { response: { 200: PushPublicKeyResponseSchema } } }, async () => ({
    publicKey: core.push.publicKey ?? null,
  }));

  app.post(
    '/api/push/subscriptions',
    {
      onRequest: requireAuth,
      config: { rateLimit: perUserRateLimit('push-subscribe', 30, '1 minute') },
      schema: { body: PushSubscriptionBodySchema, response: { 201: OkResponseSchema } },
    },
    async (request, reply) => {
      if (!core.push.publicKey) {
        throw new AppError(503, 'SERVICE_UNAVAILABLE', 'As notificações push não estão configuradas neste servidor.');
      }
      const user = request.user;
      const { endpoint, keys } = request.body;
      if (!isAllowedPushEndpoint(endpoint)) {
        throw new AppError(400, 'INVALID_PUSH_ENDPOINT', 'Este navegador não é compatível com as notificações do app.');
      }
      const userAgent = request.headers['user-agent']?.slice(0, 300) ?? null;
      // The endpoint identifies the browser: re-assign it when another account logs in on it. It is
      // bound to the current session, so logging out (or any session revocation) removes it.
      const sessionId = user.sessionId;
      await core.db
        .insert(pushSubscriptions)
        .values({ tenantId: user.tenantId, userId: user.id, sessionId, endpoint, p256dh: keys.p256dh, auth: keys.auth, userAgent })
        .onConflictDoUpdate({
          target: pushSubscriptions.endpoint,
          set: { tenantId: user.tenantId, userId: user.id, sessionId, p256dh: keys.p256dh, auth: keys.auth, userAgent },
        });
      return reply.code(201).send({ ok: true as const });
    },
  );

  app.delete(
    '/api/push/subscriptions',
    { onRequest: requireAuth, schema: { body: PushUnsubscribeBodySchema, response: { 200: OkResponseSchema } } },
    async (request) => {
      const user = request.user;
      await core.db
        .delete(pushSubscriptions)
        .where(
          and(
            eq(pushSubscriptions.tenantId, user.tenantId),
            eq(pushSubscriptions.userId, user.id),
            inArray(pushSubscriptions.endpoint, [request.body.endpoint]),
          ),
        );
      return { ok: true as const };
    },
  );
}
