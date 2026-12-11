/**
 * Small shared pieces of the agenda UI: status badge, kind colors (theme `event*` tokens only) and
 * the grid legend.
 */
import type { AgendaAppointmentKind, AgendaAppointmentStatus } from '@jornada/shared';
import type { ReactNode } from 'react';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { Badge } from '@/core/ui';
import { type KindFamily, kindFamily, statusLabel, statusTone } from '../lib/format';

/**
 * Item colors per kind family. Consultations/returns use the soft `event*` backgrounds with their
 * border token; their text is the theme text tinted with info/accent (no literal colors).
 */
export const KIND_ITEM_CLASSES: Record<KindFamily, { box: string; detail: string }> = {
  surgery: {
    box: 'border border-event-surgery bg-event-surgery text-event-surgery-fg',
    detail: 'text-event-surgery-fg/85',
  },
  consult: {
    box: 'border border-event-consult-border bg-event-consult text-[color:color-mix(in_oklab,var(--jr-info)_45%,var(--jr-text))]',
    detail: 'text-[color:color-mix(in_oklab,var(--jr-info)_70%,var(--jr-text-muted))]',
  },
  return: {
    box: 'border border-event-return-border bg-event-return text-[color:color-mix(in_oklab,var(--jr-accent)_32%,var(--jr-text))]',
    detail: 'text-[color:color-mix(in_oklab,var(--jr-accent)_45%,var(--jr-text-muted))]',
  },
  neutral: {
    box: 'border border-border bg-surface-muted text-text',
    detail: 'text-text-muted',
  },
};

export function kindItemClasses(kind: AgendaAppointmentKind) {
  return KIND_ITEM_CLASSES[kindFamily(kind)];
}

/** Legend square of a kind family (prototype: 9px rounded square, light ones with a border). */
export const KIND_SWATCH_CLASSES: Record<Exclude<KindFamily, 'neutral'>, string> = {
  surgery: 'bg-event-surgery',
  consult: 'border border-event-consult-border bg-event-consult',
  return: 'border border-event-return-border bg-event-return',
};

export function StatusBadge({ status, className, size = 'md' }: { status: AgendaAppointmentStatus; className?: string; size?: 'sm' | 'md' | 'lg' }) {
  const t = useT();
  if (size === 'lg') {
    // Patient cards (prototype 4): taller pill with a 14px label.
    return (
      <Badge tone={statusTone(status)} className={cn('h-7 px-3 text-[0.8125rem] leading-none', className)}>
        {statusLabel(t, status)}
      </Badge>
    );
  }
  return (
    <Badge tone={statusTone(status)} size={size} className={className}>
      {statusLabel(t, status)}
    </Badge>
  );
}

export function KindLegend({ className }: { className?: string }) {
  const t = useT();
  const items: { family: keyof typeof KIND_SWATCH_CLASSES; label: string }[] = [
    { family: 'surgery', label: t('agenda.legend.surgery') },
    { family: 'consult', label: t('agenda.legend.consult') },
    { family: 'return', label: t('agenda.legend.return') },
  ];
  return (
    <ul aria-label={t('agenda.legend.label')} className={cn('flex flex-wrap items-center gap-x-4 gap-y-1', className)}>
      {items.map((item) => (
        <li key={item.family} className="inline-flex items-center gap-1.5 text-[0.875rem] text-text-muted">
          <span className={cn('size-[0.625rem] shrink-0 rounded-[0.1875rem]', KIND_SWATCH_CLASSES[item.family])} aria-hidden="true" />
          {item.label}
        </li>
      ))}
    </ul>
  );
}

/** Label / value row of the detail panels ("Quando · Ter 15/12 · 07:00–11:30"). */
export function InfoRow({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn('flex items-start justify-between gap-4', className)}>
      <dt className="shrink-0 text-[0.9375rem] leading-snug text-text-muted">{label}</dt>
      <dd className="min-w-0 text-right text-[0.9375rem] font-semibold leading-snug text-text">{children}</dd>
    </div>
  );
}

/** Outlined pill of the side panels (prototype 6: thin light border, semibold label). */
export const panelButtonClasses =
  'inline-flex h-11 w-full items-center justify-center gap-2 rounded-control border-[1.5px] border-border bg-surface px-4 text-[0.9375rem] font-semibold text-text ' +
  'transition-colors hover:border-text/30 hover:bg-surface-muted disabled:pointer-events-none disabled:opacity-50';
