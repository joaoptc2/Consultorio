import { onlineManager, useQueryClient } from '@tanstack/react-query';
import { WifiOff } from 'lucide-react';
import { useCallback, useSyncExternalStore } from 'react';
import { useT } from '../i18n/I18nProvider';
import { cn } from '../lib/cn';

function subscribeOnline(onChange: () => void): () => void {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  const unsubscribe = onlineManager.subscribe(onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
    unsubscribe();
  };
}

/**
 * Whether the device is online, as seen by the browser and by TanStack Query (whose
 * `onlineManager` pauses fetches while offline and resumes them on reconnect).
 */
export function useIsOnline(): boolean {
  return useSyncExternalStore(
    subscribeOnline,
    () => navigator.onLine !== false && onlineManager.isOnline(),
    () => true,
  );
}

/**
 * True while some query on screen is paused by the offline state and has nothing cached to show:
 * that part of the screen will only load once the connection is back.
 */
export function useOfflinePendingQueries(): boolean {
  const client = useQueryClient();
  const cache = client.getQueryCache();
  const subscribe = useCallback((onChange: () => void) => cache.subscribe(onChange), [cache]);
  return useSyncExternalStore(
    subscribe,
    () => cache.getAll().some((q) => q.state.fetchStatus === 'paused' && q.state.data === undefined && q.getObserversCount() > 0),
    () => false,
  );
}

/**
 * Slim status bar shown by the patient and staff layouts while the device is offline. It says
 * that cached information may be outdated, or — when something on screen has never been loaded
 * (paused query without data, which would otherwise look like an endless skeleton) — that the
 * screen will load when the connection returns. Paused queries resume automatically on reconnect.
 */
export function OfflineBanner({ className }: { className?: string }) {
  const t = useT();
  const online = useIsOnline();
  const pending = useOfflinePendingQueries();
  if (online) return null;
  return (
    <div
      role="status"
      data-testid="offline-banner"
      className={cn('z-40 flex items-start justify-center gap-2 bg-warning-soft px-4 py-2.5 text-[0.8125rem] font-semibold leading-snug text-warning-ink', className)}
    >
      <WifiOff className="mt-px size-4 shrink-0" aria-hidden="true" />
      <span>{t(pending ? 'pwa.offlinePending' : 'pwa.offline')}</span>
    </div>
  );
}
