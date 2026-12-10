import { Workbox } from 'workbox-window';
import { SW_MESSAGE } from './messages';

let workbox: Workbox | null = null;

export interface RegisterOptions {
  /** Called when a new version is waiting; call `update()` to activate it and reload. */
  onNeedRefresh: (update: () => void) => void;
}

/**
 * Registers `/sw.js` (production builds only — the dev server has no SW). Checks for updates
 * every hour and when the app returns to the foreground.
 */
export function registerServiceWorker({ onNeedRefresh }: RegisterOptions): void {
  if (!import.meta.env.PROD || typeof navigator === 'undefined' || !('serviceWorker' in navigator) || workbox) return;
  const wb = new Workbox('/sw.js', { scope: '/', type: 'classic' });
  workbox = wb;

  const promptUpdate = () =>
    onNeedRefresh(() => {
      wb.addEventListener('controlling', () => window.location.reload());
      wb.messageSkipWaiting();
    });

  wb.addEventListener('waiting', promptUpdate);

  void wb.register().then((registration) => {
    if (!registration) return;
    const check = () => {
      if (document.visibilityState === 'visible' && navigator.onLine) void registration.update().catch(() => undefined);
    };
    setInterval(check, 60 * 60 * 1000);
    document.addEventListener('visibilitychange', check);
  });
}

/** Sends a message to the active service worker (no-op without one). */
export function postToServiceWorker(message: { type: (typeof SW_MESSAGE)[keyof typeof SW_MESSAGE] }): void {
  navigator.serviceWorker?.controller?.postMessage(message);
}
