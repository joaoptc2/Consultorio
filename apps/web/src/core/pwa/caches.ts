import { SW_MESSAGE, isPrecacheName } from './messages';

/**
 * Logout cleanup: asks the service worker to clear its runtime caches and also deletes them from
 * the page (works without a controlling SW). The workbox precache (build assets only) is kept.
 */
export async function clearAppCaches(): Promise<void> {
  try {
    navigator.serviceWorker?.controller?.postMessage({ type: SW_MESSAGE.CLEAR_CACHES });
  } catch {
    // ignore
  }
  try {
    if (typeof caches === 'undefined') return;
    const names = await caches.keys();
    await Promise.all(names.filter((n) => !isPrecacheName(n)).map((n) => caches.delete(n)));
  } catch {
    // CacheStorage unavailable (private mode / insecure context)
  }
}
