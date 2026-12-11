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
 * border token; their text is the theme text tinted with info/accent (no literal colors). The
 * `color-mix` recipes must match `EVENT_TEXT_COLORS` (@jornada/shared), which the appearance
 * editor uses to warn about unreadable event text (checked by parts.test.ts).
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
    detail: 'text-[color:color-mix(in_oklab,var(--jr-accent)_60%,var(--jr-text))]',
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
    // Patient cards (prototype 4): 27px pill with an 11px semibold label.
    return (
      <Badge tone={statusTone(status)} className={cn('h-[1.6875rem] px-3 py-0 text-[0.6875rem] leading-none', className)}>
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
    <ul aria-label={t('agenda.legend.label')} className={cn('flex flex-wrap items-center gap-x-[1.125rem] gap-y-1', className)}>
      {items.map((item) => (
        <li key={item.family} className="inline-flex items-center gap-1.5 text-[0.75rem] text-text-muted">
          <span className={cn('size-[0.6875rem] shrink-0 rounded-[min(0.1875rem,var(--jr-radius-input))]', KIND_SWATCH_CLASSES[item.family])} aria-hidden="true" />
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
      <dt className="shrink-0 text-[0.8125rem] leading-[1.2] text-text-muted">{label}</dt>
      <dd className="min-w-0 text-right text-[0.8125rem] font-semibold leading-[1.2] text-text">{children}</dd>
    </div>
  );
}

/**
 * Note on class overrides: `cn` is plain clsx (no tailwind-merge), so a utility passed to a core
 * `<Button className>` that conflicts with one of its own (height, font weight, color) does not
 * reliably win. The agenda therefore styles its prototype-specific pills with these strings.
 */

/** Outlined pill of the side panels (prototype 6: 44px, thin light border, 13px semibold label). */
export const panelButtonClasses =
  'inline-flex h-11 w-full items-center justify-center gap-2 rounded-control border-[1.5px] border-border bg-surface px-4 text-[0.8125rem] font-semibold text-text ' +
  'outline-none transition-colors hover:border-text/30 hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface ' +
  'disabled:pointer-events-none disabled:opacity-50';

/** Filled pill of the side panels ("Enviar lembrete no WhatsApp": 44px, 13px bold). */
export const panelPrimaryButtonClasses =
  'inline-flex h-11 w-full items-center justify-center gap-2 rounded-control bg-primary px-4 text-[0.8125rem] font-bold text-primary-fg ' +
  'outline-none transition-opacity hover:opacity-90 focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface ' +
  'aria-disabled:pointer-events-none aria-disabled:opacity-50 disabled:pointer-events-none disabled:opacity-50';

/** "+ Novo agendamento" (prototypes 5 and 6: 44px dark pill, 14px bold label). */
export const primaryActionClasses =
  'relative inline-flex h-11 shrink-0 select-none items-center justify-center gap-2 whitespace-nowrap rounded-control bg-primary px-5 text-[0.875rem] font-bold text-primary-fg ' +
  'outline-none transition-[opacity,transform] duration-150 hover:opacity-90 active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg ' +
  'disabled:pointer-events-none disabled:opacity-50';

/** Filter chip of the agenda (prototype 6: 40px visual, 44px hit area, 13px semibold). */
export function chipClasses(active: boolean) {
  return cn(
    "relative inline-flex h-10 shrink-0 items-center justify-center whitespace-nowrap rounded-control px-4 text-[0.8125rem] font-semibold outline-none transition-colors after:absolute after:-inset-y-0.5 after:inset-x-0 after:content-['']",
    'focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg',
    active ? 'bg-primary text-primary-fg' : 'border-[1.5px] border-border bg-surface text-text hover:bg-surface-muted',
  );
}
