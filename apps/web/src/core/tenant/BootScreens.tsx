import { CircleAlert, SearchX, WifiOff } from 'lucide-react';
import { useEffect } from 'react';
import { coreT } from '../i18n/translator';
import type { BootFailureReason } from './bootstrap';

/**
 * Screens shown before the tenant is known. They only use the neutral default tokens (applied at
 * startup) and the core dictionary — never tenant branding.
 */
export function BootLoading() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg" role="status" aria-live="polite">
      <span
        className="size-8 animate-spin rounded-full border-[3px] border-border border-t-text-muted"
        aria-hidden="true"
      />
      <span className="sr-only">{coreT('boot.loading')}</span>
    </div>
  );
}

/** Retryable failure (network / server): also retried automatically when the connection comes back. */
export function BootError({ reason, onRetry }: { reason: BootFailureReason; onRetry?: () => void }) {
  const retryable = reason !== 'tenant-not-found' && reason !== 'tenant-suspended';
  useEffect(() => {
    if (!retryable || !onRetry) return;
    window.addEventListener('online', onRetry);
    return () => window.removeEventListener('online', onRetry);
  }, [retryable, onRetry]);
  const content =
    reason === 'tenant-not-found'
      ? { Icon: SearchX, title: coreT('boot.tenantNotFound.title'), description: coreT('boot.tenantNotFound.description'), retry: false }
      : reason === 'tenant-suspended'
        ? { Icon: CircleAlert, title: coreT('boot.tenantSuspended.title'), description: coreT('boot.tenantSuspended.description'), retry: false }
        : { Icon: reason === 'network' ? WifiOff : CircleAlert, title: coreT('boot.error.title'), description: coreT('boot.error.description'), retry: true };
  const { Icon } = content;
  return (
    <main className="flex min-h-dvh items-center justify-center bg-bg px-6 text-text">
      <div className="flex max-w-sm flex-col items-center text-center">
        <span className="mb-5 flex size-14 items-center justify-center rounded-full bg-surface-muted text-text-muted">
          <Icon className="size-6" aria-hidden="true" />
        </span>
        <h1 className="text-xl font-bold">{content.title}</h1>
        <p className="mt-2 text-sm leading-relaxed text-text-muted">{content.description}</p>
        {content.retry && onRetry ? (
          <button
            type="button"
            onClick={onRetry}
            className="mt-6 inline-flex h-11 items-center rounded-control bg-primary px-6 text-sm font-semibold text-primary-fg"
          >
            {coreT('common.retry')}
          </button>
        ) : null}
      </div>
    </main>
  );
}
