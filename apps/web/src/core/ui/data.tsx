import { Check, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '../i18n/I18nProvider';
import { cn } from '../lib/cn';
import { type DateInput, formatDay, formatMonthShort } from '../lib/format';
import { useTimezone } from '../tenant/TenantProvider';
import { Card } from './Card';
import { Skeleton } from './feedback';

// ---------------------------------------------------------------- StatCard

export interface StatCardProps {
  label: ReactNode;
  value: ReactNode;
  hint?: ReactNode;
  /** `accent` colors the value (prototype “Exames pendentes”). */
  tone?: 'default' | 'accent' | 'success' | 'danger';
  icon?: LucideIcon;
  loading?: boolean;
  className?: string;
}

const valueTones = { default: 'text-text', accent: 'text-accent-ink', success: 'text-success-ink', danger: 'text-danger-ink' } as const;

/**
 * KPI card of the staff dashboard (“Cirurgias na próxima semana / 4 / 2 com Dr. Samir…”).
 * Type scale from prototype 5 (label 13px, hint 12px): at 1440px the four cards keep the label and
 * the hint on one line each; a longer hint wraps to at most two lines (full text in `title`).
 */
export function StatCard({ label, value, hint, tone = 'default', icon: Icon, loading, className }: StatCardProps) {
  return (
    <Card padding="md" className={cn('flex flex-col', className)}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-[0.8125rem] leading-snug text-text-muted">{label}</p>
        {Icon ? <Icon className="size-5 shrink-0 text-text-muted" aria-hidden="true" /> : null}
      </div>
      {loading ? (
        <>
          <Skeleton className="mt-2 h-8 w-14" />
          <Skeleton className="mt-3 h-4 w-40" />
        </>
      ) : (
        <>
          <p className={cn('mt-2 text-[2rem] font-bold leading-none tracking-tight', valueTones[tone])}>{value}</p>
          {hint ? (
            <p
              className="mt-auto line-clamp-2 pt-3 text-[0.75rem] leading-snug text-text-muted"
              title={typeof hint === 'string' ? hint : undefined}
            >
              {hint}
            </p>
          ) : null}
        </>
      )}
    </Card>
  );
}

// ---------------------------------------------------------------- DateBlock

export interface DateBlockProps {
  date: DateInput;
  /** `dark` = surgery (prototype “17 DEZ” dark block). */
  variant?: 'default' | 'dark' | 'accent';
  size?: 'md' | 'lg';
  timeZone?: string;
  className?: string;
}

const dateVariants = {
  default: 'bg-surface-muted text-text',
  dark: 'bg-primary text-primary-fg',
  accent: 'bg-accent-soft text-accent-ink',
} as const;

/** Day + month block (“12 / DEZ”), in the tenant timezone. */
export function DateBlock({ date, variant = 'default', size = 'md', timeZone, className }: DateBlockProps) {
  const tenantTz = useTimezone();
  const tz = timeZone ?? tenantTz;
  return (
    <div
      className={cn(
        'flex shrink-0 flex-col items-center justify-center rounded-[calc(var(--jr-radius-card)*0.75)]',
        size === 'lg' ? 'size-16' : 'size-14',
        dateVariants[variant],
        className,
      )}
    >
      <span className={cn('font-bold leading-none', size === 'lg' ? 'text-[1.625rem]' : 'text-[1.375rem]')}>{formatDay(date, tz)}</span>
      <span className="mt-1 text-[0.6875rem] font-semibold uppercase leading-none tracking-[0.14em]">{formatMonthShort(date, tz)}</span>
    </div>
  );
}

// ---------------------------------------------------------------- ProgressBar

export interface ProgressBarProps {
  value: number;
  max?: number;
  /** Accessible label (“Preparação”). */
  label: string;
  tone?: 'primary' | 'accent' | 'success';
  className?: string;
  size?: 'sm' | 'md';
}

const barTones = { primary: 'bg-primary', accent: 'bg-accent', success: 'bg-success' } as const;

/** Horizontal progress (“Preparação 3 de 6”). */
export function ProgressBar({ value, max = 100, label, tone = 'primary', className, size = 'md' }: ProgressBarProps) {
  const t = useT();
  const safeMax = max > 0 ? max : 1;
  const pct = Math.max(0, Math.min(100, (value / safeMax) * 100));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={value}
      aria-valuetext={t('ui.progress', { value, max })}
      className={cn('w-full overflow-hidden rounded-full bg-surface-muted', size === 'sm' ? 'h-1.5' : 'h-2.5', className)}
    >
      <div className={cn('h-full rounded-full transition-[width] duration-500 ease-out', barTones[tone])} style={{ width: `${pct}%` }} />
    </div>
  );
}

// ---------------------------------------------------------------- Timeline

export type TimelineStatus = 'done' | 'current' | 'upcoming';

/** Vertical timeline (“Sua jornada”). Children: `<TimelineItem>`. */
export function Timeline({ children, className, 'aria-label': ariaLabel }: { children: ReactNode; className?: string; 'aria-label'?: string }) {
  return (
    <ol className={cn('flex flex-col', className)} aria-label={ariaLabel}>
      {children}
    </ol>
  );
}

export interface TimelineItemProps {
  status: TimelineStatus;
  title: ReactNode;
  description?: ReactNode;
  /** Right-aligned meta (“14 nov”, “até 11 dez”). */
  meta?: ReactNode;
  /** Last item: no connector below. */
  last?: boolean;
  /** Extra content under the description (buttons…). */
  children?: ReactNode;
  /** Accessible status text (e.g. “concluída”, “etapa atual”). */
  statusLabel?: string;
}

/** Done = filled check, current = accent ring, upcoming = small dot; connector line between items. */
export function TimelineItem({ status, title, description, meta, last, children, statusLabel }: TimelineItemProps) {
  return (
    <li className="relative flex gap-3.5" aria-current={status === 'current' ? 'step' : undefined}>
      <div className="relative flex w-6 shrink-0 flex-col items-center">
        {status === 'done' ? (
          <span className="z-10 flex size-6 items-center justify-center rounded-full bg-primary text-primary-fg">
            <Check className="size-3" strokeWidth={3.25} aria-hidden="true" />
          </span>
        ) : status === 'current' ? (
          <span className="z-10 size-6 rounded-full border-[6px] border-accent bg-surface" aria-hidden="true" />
        ) : (
          <span className="z-10 mt-1.5 size-3 rounded-full bg-border" aria-hidden="true" />
        )}
        {!last ? (
          <span
            className={cn('absolute bottom-0 top-6 w-0.5', status === 'done' ? 'bg-primary' : 'bg-border')}
            aria-hidden="true"
          />
        ) : null}
      </div>
      <div className={cn('min-w-0 flex-1', last ? 'pb-1' : 'pb-4')}>
        <div className="flex items-start justify-between gap-3">
          <p
            className={cn(
              'text-[0.9375rem] leading-snug',
              status === 'current' ? 'font-bold text-text' : status === 'done' ? 'font-semibold text-text-muted' : 'font-semibold text-text',
            )}
          >
            {title}
            {statusLabel ? <span className="sr-only"> — {statusLabel}</span> : null}
          </p>
          {meta ? <span className="shrink-0 pt-px text-[0.8125rem] font-semibold text-text-muted">{meta}</span> : null}
        </div>
        {description ? <p className="text-[0.8125rem] leading-normal text-text-muted">{description}</p> : null}
        {children ? <div className="mt-3">{children}</div> : null}
      </div>
    </li>
  );
}
