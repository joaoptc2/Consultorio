import { and, eq, gt, inArray, isNull } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { sendNotification } from 'web-push';
import type { PushMessage } from '@jornada/shared';
import type { Db } from '../db/client.js';
import { pushSubscriptions, sessions } from '../db/schema.js';
import type { PushSender } from './push.js';

/** Subscription as stored (`push_subscriptions`). */
export interface StoredSubscription {
  id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

/** Result of one delivery attempt (status code of the push service; 201 = accepted). */
export interface PushTransportResult {
  statusCode: number;
}

/**
 * Low-level delivery (encrypt + POST to the push service). The default uses `web-push`; tests
 * inject a fake. Must reject with an error carrying `statusCode` for HTTP failures.
 */
export type PushTransport = (
  subscription: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  options: { vapidDetails: { subject: string; publicKey: string; privateKey: string }; TTL: number; urgency: 'normal' | 'high'; topic?: string; timeout: number },
) => Promise<PushTransportResult>;

export const webPushTransport: PushTransport = async (subscription, payload, options) => {
  const result = await sendNotification(subscription, payload, options);
  return { statusCode: result.statusCode };
};

export interface WebPushConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/** Max encrypted payload is ~4 KB; keep the JSON well below it. */
const MAX_PAYLOAD_BYTES = 3000;
const SEND_CONCURRENCY = 20;
const TOPIC_RE = /^[A-Za-z0-9_-]{1,32}$/;

function statusOf(err: unknown): number | undefined {
  const code = (err as { statusCode?: unknown } | null)?.statusCode;
  return typeof code === 'number' ? code : undefined;
}

/** Serializes the message for the service worker, trimming the body/data to fit the size limit. */
export function encodePushPayload(message: PushMessage): string {
  let payload = JSON.stringify(message);
  if (Buffer.byteLength(payload) <= MAX_PAYLOAD_BYTES) return payload;
  const trimmed: PushMessage = { ...message, body: message.body.slice(0, 500), data: message.data ? { type: message.data.type } : undefined };
  payload = JSON.stringify(trimmed);
  if (Buffer.byteLength(payload) <= MAX_PAYLOAD_BYTES) return payload;
  return JSON.stringify({ title: message.title.slice(0, 120), body: message.body.slice(0, 200), url: message.url });
}

/**
 * Web Push with VAPID (`web-push`). Sends to every subscription of the users (same tenant),
 * removes subscriptions the push service reports as gone (404/410) and records successes.
 * Never throws for delivery failures.
 */
export class WebPushSender implements PushSender {
  readonly publicKey: string;

  constructor(
    private readonly db: Db,
    private readonly config: WebPushConfig,
    private readonly logger: FastifyBaseLogger,
    private readonly transport: PushTransport = webPushTransport,
  ) {
    this.publicKey = config.publicKey;
  }

  async sendToUsers(tenantId: string, userIds: string[], message: PushMessage): Promise<void> {
    if (userIds.length === 0) return;
    // Only subscriptions registered by a session that is still active (defence in depth: a
    // logged-out or expired device never receives health notifications; legacy rows without a
    // session are skipped until the app re-registers them).
    const subs = await this.db
      .select({ id: pushSubscriptions.id, endpoint: pushSubscriptions.endpoint, p256dh: pushSubscriptions.p256dh, auth: pushSubscriptions.auth })
      .from(pushSubscriptions)
      .innerJoin(sessions, eq(sessions.id, pushSubscriptions.sessionId))
      .where(
        and(
          eq(pushSubscriptions.tenantId, tenantId),
          inArray(pushSubscriptions.userId, [...new Set(userIds)]),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, new Date()),
        ),
      );
    if (subs.length === 0) return;
    await this.deliver(subs, message);
  }

  /** Delivers to the given subscriptions (exposed for tests and a future "send test push" button). */
  async deliver(subs: StoredSubscription[], message: PushMessage): Promise<{ sent: number; removed: number; failed: number }> {
    const payload = encodePushPayload(message);
    const options = {
      vapidDetails: { subject: this.config.subject, publicKey: this.config.publicKey, privateKey: this.config.privateKey },
      TTL: 24 * 60 * 60,
      urgency: 'high' as const,
      timeout: 10_000,
      ...(message.tag && TOPIC_RE.test(message.tag) ? { topic: message.tag } : {}),
    };
    const gone: string[] = [];
    const ok: string[] = [];
    let failed = 0;
    for (let i = 0; i < subs.length; i += SEND_CONCURRENCY) {
      const batch = subs.slice(i, i + SEND_CONCURRENCY);
      const results = await Promise.allSettled(
        batch.map((s) => this.transport({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, options)),
      );
      results.forEach((r, idx) => {
        const sub = batch[idx]!;
        if (r.status === 'fulfilled') {
          ok.push(sub.id);
          return;
        }
        const status = statusOf(r.reason);
        if (status === 404 || status === 410) {
          gone.push(sub.id);
        } else {
          failed += 1;
          this.logger.warn({ status, err: status ? undefined : r.reason, host: safeHost(sub.endpoint) }, 'web push delivery failed');
        }
      });
    }
    try {
      if (gone.length > 0) await this.db.delete(pushSubscriptions).where(inArray(pushSubscriptions.id, gone));
      if (ok.length > 0) await this.db.update(pushSubscriptions).set({ lastSuccessAt: new Date() }).where(inArray(pushSubscriptions.id, ok));
    } catch (err) {
      this.logger.error({ err }, 'failed to update push subscriptions after delivery');
    }
    return { sent: ok.length, removed: gone.length, failed };
  }
}

function safeHost(endpoint: string): string | null {
  try {
    return new URL(endpoint).host;
  } catch {
    return null;
  }
}

/**
 * Push sender for the environment: WebPushSender when VAPID keys are configured, otherwise
 * `null` (the caller uses NoopPushSender). Without VAPID_SUBJECT a mailto derived from
 * MAIL_FROM / PLATFORM_HOST is used (Apple requires a mailto: or https: subject).
 */
export function vapidConfigFromEnv(env: {
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
  MAIL_FROM?: string;
  PLATFORM_HOST?: string;
}): WebPushConfig | null {
  if (!env.VAPID_PUBLIC_KEY || !env.VAPID_PRIVATE_KEY) return null;
  let subject = env.VAPID_SUBJECT;
  if (!subject || !/^(mailto:|https:\/\/)/.test(subject)) {
    const address = env.MAIL_FROM ? /<([^>]+)>/.exec(env.MAIL_FROM)?.[1] ?? env.MAIL_FROM.trim() : null;
    subject = address && address.includes('@') ? `mailto:${address}` : `mailto:no-reply@${env.PLATFORM_HOST ?? 'localhost'}`;
  }
  return { publicKey: env.VAPID_PUBLIC_KEY, privateKey: env.VAPID_PRIVATE_KEY, subject };
}

/**
 * Push endpoints must be https URLs of a known browser push service (prevents the server from
 * being used to POST to arbitrary hosts — SSRF).
 */
const PUSH_SERVICE_SUFFIXES = [
  'fcm.googleapis.com',
  'android.googleapis.com',
  'push.services.mozilla.com',
  'push.apple.com',
  'notify.windows.com',
  'push.microsoft.com',
];

export function isAllowedPushEndpoint(endpoint: string): boolean {
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443')) return false;
  const host = url.hostname.toLowerCase();
  return PUSH_SERVICE_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}
