import { useCallback, useEffect, useState } from 'react';
import { ApiError, api } from '../api/client';
import { endpoints } from '../api/endpoints';
import { useBootstrap } from '../tenant/TenantProvider';
import { iosVersion, isIos, isStandalone, pushSupported } from './platform';

/**
 * - `unsupported`: browser has no Push API
 * - `ios-needs-install`: iOS Safari outside the installed app (push only works installed, iOS 16.4+)
 * - `ios-too-old`: iOS < 16.4
 * - `unavailable`: no active service worker (dev server)
 * - `not-configured`: server has no VAPID key
 * - `default` | `granted` | `denied`: Notification permission
 */
export type PushState =
  | 'loading'
  | 'unsupported'
  | 'ios-needs-install'
  | 'ios-too-old'
  | 'unavailable'
  | 'not-configured'
  | 'default'
  | 'granted'
  | 'denied';

export interface PushApi {
  state: PushState;
  /** This device has an active push subscription registered for the user. */
  subscribed: boolean;
  busy: boolean;
  /** True when `subscribe()` can be offered (permission default/granted and not subscribed). */
  canSubscribe: boolean;
  /** Must be called from a user gesture (click) — iOS requirement. Throws on failure. */
  subscribe: () => Promise<void>;
  unsubscribe: () => Promise<void>;
}

function urlBase64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4);
  const normalized = (base64 + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(normalized);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function activeRegistration(): Promise<ServiceWorkerRegistration | null> {
  if (!('serviceWorker' in navigator)) return null;
  const registration = await navigator.serviceWorker.getRegistration('/');
  return registration?.active ? registration : null;
}

/** Push notifications for the current device (permission, subscribe/unsubscribe), iOS-aware. */
export function usePush(): PushApi {
  const bootstrap = useBootstrap();
  const [state, setState] = useState<PushState>('loading');
  const [subscribed, setSubscribed] = useState(false);
  const [busy, setBusy] = useState(false);

  const evaluate = useCallback(async () => {
    const ios = isIos();
    const version = iosVersion();
    if (ios && version !== null && version < 16.4) return setState('ios-too-old');
    if (ios && !isStandalone()) return setState('ios-needs-install');
    if (!pushSupported()) return setState('unsupported');
    const registration = await activeRegistration();
    if (!registration) return setState('unavailable');
    const subscription = await registration.pushManager.getSubscription().catch(() => null);
    setSubscribed(Boolean(subscription) && Notification.permission === 'granted');
    setState(Notification.permission);
  }, []);

  useEffect(() => {
    void evaluate();
  }, [evaluate]);

  const getPublicKey = useCallback(async (): Promise<string | null> => {
    if (bootstrap.push.publicKey) return bootstrap.push.publicKey;
    try {
      const res = await api.get<{ publicKey: string | null }>(endpoints.push.publicKey);
      return res.publicKey ?? null;
    } catch (error) {
      if (error instanceof ApiError && (error.status === 404 || error.status === 503)) return null;
      throw error;
    }
  }, [bootstrap.push.publicKey]);

  const subscribe = useCallback(async () => {
    setBusy(true);
    try {
      // Ask permission first, directly in the click handler (user gesture).
      const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
      if (permission !== 'granted') {
        setState(permission);
        return;
      }
      const publicKey = await getPublicKey();
      if (!publicKey) {
        setState('not-configured');
        return;
      }
      const registration = await activeRegistration();
      if (!registration) {
        setState('unavailable');
        return;
      }
      const existing = await registration.pushManager.getSubscription();
      const subscription =
        existing ??
        (await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) }));
      const json = subscription.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } };
      await api.post(endpoints.push.subscriptions, {
        endpoint: json.endpoint ?? subscription.endpoint,
        keys: { p256dh: json.keys?.p256dh ?? '', auth: json.keys?.auth ?? '' },
      });
      setSubscribed(true);
      setState('granted');
    } finally {
      setBusy(false);
    }
  }, [getPublicKey]);

  const unsubscribe = useCallback(async () => {
    setBusy(true);
    try {
      const registration = await activeRegistration();
      const subscription = await registration?.pushManager.getSubscription();
      if (subscription) {
        try {
          await api.del(endpoints.push.subscriptions, { endpoint: subscription.endpoint });
        } catch {
          // The server prunes dead endpoints anyway.
        }
        await subscription.unsubscribe();
      }
      setSubscribed(false);
    } finally {
      setBusy(false);
    }
  }, []);

  return {
    state,
    subscribed,
    busy,
    canSubscribe: (state === 'default' || state === 'granted') && !subscribed,
    subscribe,
    unsubscribe,
  };
}
