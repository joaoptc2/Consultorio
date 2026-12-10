/**
 * Messages exchanged between the app and the service worker (shared by src/sw.ts — keep this
 * file free of DOM/Worker specific APIs).
 */
export const SW_MESSAGE = {
  /** app → SW: delete runtime caches (logout). */
  CLEAR_CACHES: 'CLEAR_CACHES',
  /** app → SW: activate the waiting worker now (update prompt "Atualizar"). */
  SKIP_WAITING: 'SKIP_WAITING',
  /** SW → app: navigate to a URL (notification click on an open window). */
  NAVIGATE: 'NAVIGATE',
} as const;

export type SwMessage =
  | { type: typeof SW_MESSAGE.CLEAR_CACHES }
  | { type: typeof SW_MESSAGE.SKIP_WAITING }
  | { type: typeof SW_MESSAGE.NAVIGATE; url: string };

/** Runtime cache names (the precache is managed by workbox and only holds build assets). */
export const PAGES_CACHE = 'jr-pages-v1';
export const APP_SHELL_KEY = '/__jr-app-shell';

/** Caches that hold no user data and survive logout (workbox precache = build assets). */
export function isPrecacheName(name: string): boolean {
  return name.startsWith('workbox-precache');
}

/** Only same-origin relative paths are allowed as notification targets. */
export function sanitizeNotificationUrl(url: unknown): string {
  if (typeof url !== 'string' || !url.startsWith('/') || url.startsWith('//') || url.startsWith('/\\')) return '/';
  return url;
}
