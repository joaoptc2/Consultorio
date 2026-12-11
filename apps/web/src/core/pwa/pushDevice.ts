import { api } from '../api/client';
import { endpoints } from '../api/endpoints';
import { pushSupported } from './platform';

/** Push subscription of this browser for the app scope (null without SW / Push API / subscription). */
export async function currentPushSubscription(): Promise<PushSubscription | null> {
  try {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !pushSupported()) return null;
    const registration = await navigator.serviceWorker.getRegistration('/');
    return (await registration?.pushManager?.getSubscription()) ?? null;
  } catch {
    return null;
  }
}

/** Resolves `fallback` if `promise` takes longer than `ms` (logout must never hang on the push service). */
function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return Promise.race([promise.catch(() => fallback), new Promise<T>((resolve) => setTimeout(() => resolve(fallback), ms))]);
}

/**
 * Logout: detaches this device from the account (DELETE on the server, while the session is still
 * valid) and unsubscribes the browser, so a shared/reception device stops showing patient names and
 * message previews on the lock screen. The server also drops the session's subscriptions when the
 * session is revoked. Best effort: never throws, bounded by a timeout.
 */
export async function releaseDevicePush(timeoutMs = 3000): Promise<void> {
  const subscription = await withTimeout(currentPushSubscription(), timeoutMs, null);
  if (!subscription) return;
  await withTimeout(
    api.del(endpoints.push.subscriptions, { endpoint: subscription.endpoint }, { skipRefresh: true }).then(() => true),
    timeoutMs,
    false,
  );
  await withTimeout(subscription.unsubscribe(), timeoutMs, false);
}

const synced = new Set<string>();

/**
 * App start with a session: re-sends this browser's existing subscription so the server binds it to
 * the current user and session (subscriptions are session-bound; rows from before that, or from a
 * previous login on this device, are re-attached). Once per user + endpoint per page load; only
 * when notifications are already granted (no prompt, no new subscription).
 */
export async function syncDevicePush(userId: string): Promise<void> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  const subscription = await currentPushSubscription();
  if (!subscription) return;
  const key = `${userId}|${subscription.endpoint}`;
  if (synced.has(key)) return;
  synced.add(key);
  const json = subscription.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
  if (!json.keys?.p256dh || !json.keys.auth) return;
  try {
    await api.post(endpoints.push.subscriptions, { endpoint: json.endpoint ?? subscription.endpoint, keys: { p256dh: json.keys.p256dh, auth: json.keys.auth } });
  } catch {
    // Push not configured on the server / endpoint refused: nothing to bind.
    synced.delete(key);
  }
}

/** Test helper: forgets which subscriptions were synced in this page. */
export function resetDevicePushSync(): void {
  synced.clear();
}
