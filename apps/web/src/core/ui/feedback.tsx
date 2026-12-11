import { CircleAlert, CircleCheck, Info, type LucideIcon, TriangleAlert } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { errorMessage } from '../api/client';
import { useT } from '../i18n/I18nProvider';
import { cn } from '../lib/cn';

// ---------------------------------------------------------------- Spinner

const spinnerSizes = { sm: 'size-4 border-2', md: 'size-6 border-[2.5px]', lg: 'size-9 border-[3px]' } as const;

/** Circular spinner in `currentColor`. Pass `label` to announce it (role=status). */
export function Spinner({ size = 'md', label, className }: { size?: keyof typeof spinnerSizes; label?: string; className?: string }) {
  return (
    <span role={label ? 'status' : undefined} className={cn('inline-flex', className)}>
      <span
        className={cn('animate-spin rounded-full border-current border-r-transparent opacity-80', spinnerSizes[size])}
        aria-hidden="true"
      />
      {label ? <span className="sr-only">{label}</span> : null}
    </span>
  );
}

/** Centered spinner for a whole page/section. */
export function PageSpinner({ className }: { className?: string }) {
  const t = useT();
  return (
    <div className={cn('flex min-h-[40vh] items-center justify-center text-text-muted', className)}>
      <Spinner size="lg" label={t('ui.loading')} />
    </div>
  );
}

// ---------------------------------------------------------------- Skeleton

/** Loading placeholder block. Size it with classes: `<Skeleton className="h-5 w-40" />`. */
export function Skeleton({ className, ...props }: ComponentProps<'div'>) {
  return (
    <div
      aria-hidden="true"
      className={cn('animate-[jr-shimmer_1.4s_ease-in-out_infinite] rounded-input bg-surface-muted', className)}
      {...props}
    />
  );
}

// ---------------------------------------------------------------- EmptyState

export interface EmptyStateProps {
  icon?: LucideIcon;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  className?: string;
  /** Compact version for inside cards. */
  compact?: boolean;
}

export function EmptyState({ icon: Icon, title, description, action, className, compact }: EmptyStateProps) {
  return (
    <div className={cn('flex flex-col items-center text-center', compact ? 'px-4 py-6' : 'px-6 py-12', className)}>
      {Icon ? (
        <span className="mb-4 flex size-14 items-center justify-center rounded-full bg-surface-muted text-text-muted">
          <Icon className="size-6" strokeWidth={1.75} aria-hidden="true" />
        </span>
      ) : null}
      <p className="text-base font-bold text-text">{title}</p>
      {description ? <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-text-muted">{description}</p> : null}
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}

// ---------------------------------------------------------------- ErrorState

export interface ErrorStateProps {
  title?: ReactNode;
  /** Shown instead of the error message. */
  description?: ReactNode;
  /** Error to extract a message from (ApiError → its pt-BR message). */
  error?: unknown;
  onRetry?: () => void;
  className?: string;
  compact?: boolean;
  /** Replaces the default alert icon (e.g. `WifiOff` while offline). */
  icon?: LucideIcon;
}

export function ErrorState({ title, description, error, onRetry, className, compact, icon: Icon = CircleAlert }: ErrorStateProps) {
  const t = useT();
  const message = description ?? (error ? errorMessage(error, t('ui.error.description')) : t('ui.error.description'));
  return (
    <div role="alert" className={cn('flex flex-col items-center text-center', compact ? 'px-4 py-6' : 'px-6 py-12', className)}>
      <span className="mb-4 flex size-14 items-center justify-center rounded-full bg-danger-soft text-danger-ink">
        <Icon className="size-6" strokeWidth={1.75} aria-hidden="true" />
      </span>
      <p className="text-base font-bold text-text">{title ?? t('ui.error.title')}</p>
      <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-text-muted">{message}</p>
      {onRetry ? (
        <button
          type="button"
          onClick={onRetry}
          className="mt-5 inline-flex h-10 items-center rounded-control border-[1.5px] border-text/75 bg-surface px-5 text-sm font-semibold text-text hover:bg-surface-muted"
        >
          {t('common.retry')}
        </button>
      ) : null}
    </div>
  );
}

// ---------------------------------------------------------------- Notice (inline message)

export type NoticeTone = 'info' | 'success' | 'warning' | 'danger' | 'neutral' | 'accent';

const noticeTones: Record<NoticeTone, { box: string; icon: LucideIcon }> = {
  info: { box: 'bg-info-soft text-info-ink', icon: Info },
  success: { box: 'bg-success-soft text-success-ink', icon: CircleCheck },
  warning: { box: 'bg-warning-soft text-warning-ink', icon: TriangleAlert },
  danger: { box: 'bg-danger-soft text-danger-ink', icon: CircleAlert },
  neutral: { box: 'bg-surface-muted text-text', icon: Info },
  accent: { box: 'bg-accent-soft text-accent-ink', icon: Info },
};

/** Inline banner (“Os avisos também chegam no seu WhatsApp.”). */
export function Notice({
  tone = 'info',
  icon,
  title,
  children,
  action,
  className,
  role,
}: {
  tone?: NoticeTone;
  icon?: LucideIcon | null;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
  /** Live-region role. Defaults to `alert` for danger (announced immediately) and `status` otherwise; `null` = none. */
  role?: 'alert' | 'status' | null;
}) {
  const Icon = icon === null ? null : (icon ?? noticeTones[tone].icon);
  const liveRole = role === null ? undefined : (role ?? (tone === 'danger' ? 'alert' : 'status'));
  return (
    <div role={liveRole} className={cn('flex items-start gap-3 rounded-input px-4 py-3 text-sm leading-relaxed', noticeTones[tone].box, className)}>
      {Icon ? <Icon className="mt-0.5 size-[1.125rem] shrink-0" strokeWidth={1.75} aria-hidden="true" /> : null}
      <div className="min-w-0 flex-1">
        {title ? <p className="font-semibold">{title}</p> : null}
        {children ? <div className={cn(title ? 'mt-0.5' : '')}>{children}</div> : null}
        {action ? <div className="mt-2">{action}</div> : null}
      </div>
    </div>
  );
}
