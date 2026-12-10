import { z } from 'zod';
import { IsoDateTime } from './common.js';

export const NotificationDtoSchema = z.object({
  id: z.uuid(),
  type: z.string(),
  title: z.string(),
  body: z.string(),
  url: z.string().nullable(),
  data: z.record(z.string(), z.unknown()),
  readAt: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
});
export type NotificationDto = z.infer<typeof NotificationDtoSchema>;

/** Socket.IO event emitted to `t:<tenant>:u:<user>` when a notification is created. */
export const NOTIFICATION_SOCKET_EVENT = 'notification:new' as const;
/**
 * Socket.IO event emitted to the user's room when notifications are marked as read (other tabs
 * and devices update the bell badge). Payload: `NotificationReadEvent`.
 */
export const NOTIFICATION_READ_SOCKET_EVENT = 'notification:read' as const;
export interface NotificationReadEvent {
  /** Ids marked as read, or `'all'`. */
  ids: string[] | 'all';
  unreadCount: number;
}

/**
 * `GET /api/notifications?unread=true&cursor=&limit=` — newest first. `cursor` (alias `before`)
 * is the `nextCursor` of the previous page.
 */
export const NotificationListQuerySchema = z.object({
  cursor: z.string().max(200).optional(),
  before: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
  unread: z.enum(['true', 'false', '1', '0']).optional(),
});
export type NotificationListQuery = z.input<typeof NotificationListQuerySchema>;

export const NotificationListResponseSchema = z.object({
  items: z.array(NotificationDtoSchema),
  unreadCount: z.number().int(),
  nextCursor: z.string().nullable(),
});
export type NotificationListResponse = z.infer<typeof NotificationListResponseSchema>;

/** `GET /api/notifications/unread-count` */
export const UnreadCountResponseSchema = z.object({ count: z.number().int() });
export type UnreadCountResponse = z.infer<typeof UnreadCountResponseSchema>;

/** `POST /api/notifications/:id/read` and `POST /api/notifications/read-all` */
export const NotificationReadResponseSchema = z.object({ ok: z.literal(true), unreadCount: z.number().int() });
export type NotificationReadResponse = z.infer<typeof NotificationReadResponseSchema>;

/** `GET /api/push/public-key` (null when Web Push is not configured on the server). */
export const PushPublicKeyResponseSchema = z.object({ publicKey: z.string().nullable() });
export type PushPublicKeyResponse = z.infer<typeof PushPublicKeyResponseSchema>;

/**
 * `POST /api/push/subscriptions` — `PushSubscription.toJSON()` from the browser. The endpoint must
 * be an https URL of a known push service (FCM, Mozilla, Apple, Microsoft).
 */
export const PushSubscriptionBodySchema = z.object({
  endpoint: z.url().max(2000),
  expirationTime: z.number().nullable().optional(),
  keys: z.object({ p256dh: z.string().min(1).max(500), auth: z.string().min(1).max(500) }),
});
export type PushSubscriptionBody = z.infer<typeof PushSubscriptionBodySchema>;

/** `DELETE /api/push/subscriptions` */
export const PushUnsubscribeBodySchema = z.object({ endpoint: z.url().max(2000) });
export type PushUnsubscribeBody = z.infer<typeof PushUnsubscribeBodySchema>;

/** Payload delivered to the service worker `push` handler. */
export const PushMessageSchema = z.object({
  title: z.string(),
  body: z.string(),
  url: z.string().optional(),
  tag: z.string().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
});
export type PushMessage = z.infer<typeof PushMessageSchema>;
