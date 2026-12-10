/// <reference lib="webworker" />
/**
 * Service worker (vite-plugin-pwa injectManifest → dist/sw.js).
 * - Precache of the app shell assets (index.html is NOT precached: it is dynamic per tenant).
 * - Navigations: NetworkFirst with a cached fallback (offline opens the last app shell).
 * - `/api/*` is never cached (health data), nor socket.io / internal endpoints.
 * - Web Push: shows the notification; click focuses an open window or opens the URL.
 * - Messages: SKIP_WAITING (update prompt), CLEAR_CACHES (logout).
 */
import { clientsClaim } from 'workbox-core';
import { type PrecacheEntry, cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';
import { NetworkFirst } from 'workbox-strategies';
import { APP_SHELL_KEY, PAGES_CACHE, SW_MESSAGE, type SwMessage, isPrecacheName, sanitizeNotificationUrl } from './core/pwa/messages';

declare const self: ServiceWorkerGlobalScope & { __WB_MANIFEST: (PrecacheEntry | string)[] };

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);
clientsClaim();

// ------------------------------------------------------------------ navigations

const NEVER_CACHE = [/^\/api(?:\/|$)/, /^\/socket\.io(?:\/|$)/, /^\/internal(?:\/|$)/, /^\/manifest\.webmanifest$/, /^\/icons\//];

const pages = new NetworkFirst({
  cacheName: PAGES_CACHE,
  networkTimeoutSeconds: 5,
  plugins: [
    {
      // Only cache successful HTML documents.
      cacheWillUpdate: async ({ response }) =>
        response.ok && (response.headers.get('content-type') ?? '').includes('text/html') ? response : null,
    },
  ],
});

registerRoute(
  new NavigationRoute(
    async (options) => {
      try {
        const response = await pages.handle(options);
        if (response.ok && (response.headers.get('content-type') ?? '').includes('text/html')) {
          // Every SPA route serves the same tenant index.html: keep the latest as offline shell.
          const cache = await caches.open(PAGES_CACHE);
          await cache.put(APP_SHELL_KEY, response.clone());
        }
        return response;
      } catch {
        const cache = await caches.open(PAGES_CACHE);
        const shell = (await cache.match(APP_SHELL_KEY)) ?? (await cache.match('/'));
        return shell ?? Response.error();
      }
    },
    { denylist: NEVER_CACHE },
  ),
);

// ------------------------------------------------------------------ messages

self.addEventListener('message', (event: ExtendableMessageEvent) => {
  const data = event.data as SwMessage | undefined;
  if (!data || typeof data !== 'object') return;
  if (data.type === SW_MESSAGE.SKIP_WAITING) {
    void self.skipWaiting();
    return;
  }
  if (data.type === SW_MESSAGE.CLEAR_CACHES) {
    event.waitUntil(
      caches.keys().then((names) => Promise.all(names.filter((n) => !isPrecacheName(n)).map((n) => caches.delete(n)))),
    );
  }
});

// ------------------------------------------------------------------ push

interface PushPayload {
  title?: string;
  body?: string;
  url?: string;
  tag?: string;
  data?: Record<string, unknown>;
}

self.addEventListener('push', (event: PushEvent) => {
  let payload: PushPayload = {};
  try {
    payload = (event.data?.json() as PushPayload | undefined) ?? {};
  } catch {
    payload = { body: event.data?.text() };
  }
  const title = payload.title || self.registration.scope.replace(/^https?:\/\//, '').replace(/\/$/, '');
  const options: NotificationOptions & { renotify?: boolean } = {
    body: payload.body ?? '',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    data: { ...(payload.data ?? {}), url: sanitizeNotificationUrl(payload.url) },
    ...(payload.tag ? { tag: payload.tag, renotify: true } : {}),
  };
  // iOS/Safari require a visible notification for every push.
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener('notificationclick', (event: NotificationEvent) => {
  event.notification.close();
  const url = sanitizeNotificationUrl((event.notification.data as { url?: unknown } | null)?.url);
  event.waitUntil(
    (async () => {
      const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
      const sameOrigin = windows.filter((c) => new URL(c.url).origin === self.location.origin);
      const target = sameOrigin.find((c) => c.focused) ?? sameOrigin[0];
      if (target) {
        await target.focus();
        target.postMessage({ type: SW_MESSAGE.NAVIGATE, url } satisfies SwMessage);
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
