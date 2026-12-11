/**
 * Small-screen view of the staff agenda (< md): a strip with the days of the week and the list of
 * the chosen day (appointments + Google busy blocks), each row opening the detail sheet.
 */
import type { AgendaProfessionalRef } from '@jornada/shared';
import { CalendarDays, ChevronRight } from 'lucide-react';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { EmptyState, Skeleton } from '@/core/ui';
import { KIND_SWATCH_CLASSES, StatusBadge } from '../components/parts';
import { itemDetail, itemName, kindFamily } from '../lib/format';
import { dayMonthLong, dayNumber, formatTimeRange, weekdayLong, weekdayShort } from '../lib/time';
import { type WeekLayout, dayEntries } from '../lib/week';
import { busyPattern } from './WeekGrid';

export function DayStrip({ days, day, today, onChange }: { days: string[]; day: string; today: string; onChange: (day: string) => void }) {
  const t = useT();
  return (
    <div role="group" aria-label={t('agenda.staff.days')} className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
      {days.map((key) => {
        const selected = key === day;
        return (
          <button
            key={key}
            type="button"
            aria-pressed={selected}
            aria-label={`${weekdayLong(key)}, ${dayMonthLong(key)}${key === today ? ` (${t('agenda.grid.todayLabel')})` : ''}`}
            onClick={() => onChange(key)}
            className={cn(
              'relative flex h-[3.75rem] min-w-[3.25rem] flex-1 flex-col items-center justify-center rounded-input border transition-colors',
              selected ? 'border-primary bg-primary text-primary-fg' : 'border-border bg-surface text-text hover:bg-surface-muted',
            )}
          >
            <span className={cn('text-[0.6875rem] font-semibold uppercase tracking-[0.1em]', selected ? 'opacity-80' : 'text-text-muted')}>{weekdayShort(key)}</span>
            <span className="text-[1.0625rem] font-bold leading-tight">{dayNumber(key)}</span>
            {key === today ? <span className={cn('absolute bottom-1.5 size-1 rounded-full', selected ? 'bg-primary-fg' : 'bg-accent')} aria-hidden="true" /> : null}
          </button>
        );
      })}
    </div>
  );
}

export function DayList({
  layout,
  day,
  timeZone,
  selectedId,
  onSelect,
  professionals,
  loading,
}: {
  layout: WeekLayout;
  day: string;
  timeZone: string;
  selectedId: string | null;
  onSelect: (appointmentId: string) => void;
  professionals: ReadonlyMap<string, Pick<AgendaProfessionalRef, 'shortName'>>;
  loading?: boolean;
}) {
  const t = useT();
  const entries = dayEntries(layout, day);
  const allDay = layout.allDay[day] ?? [];

  if (loading && entries.length === 0) {
    return (
      <div className="flex flex-col gap-2.5" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-[4.5rem] w-full rounded-card" />
        ))}
      </div>
    );
  }

  if (entries.length === 0 && allDay.length === 0) {
    return <EmptyState compact icon={CalendarDays} title={t('agenda.staff.emptyDay.title')} description={t('agenda.staff.emptyDay.description')} className="rounded-card border border-border bg-surface" />;
  }

  return (
    <ul className="flex flex-col gap-2.5" aria-label={`${weekdayLong(day)}, ${dayMonthLong(day)}`}>
      {allDay.map((event) => (
        <li key={event.id} className="rounded-card border border-border px-4 py-3 text-sm font-semibold text-text-muted" style={busyPattern}>
          {[event.title || t('agenda.grid.busyAllDay'), professionals.get(event.professionalId)?.shortName].filter(Boolean).join(' · ')}
        </li>
      ))}
      {entries.map(({ item }) => {
        const time = formatTimeRange(item.startsAt, item.endsAt, timeZone);
        if (item.type === 'external') {
          return (
            <li key={`ext-${item.id}`} className="rounded-card border border-border px-4 py-3 text-text-muted" style={busyPattern}>
              <p className="text-sm font-bold tabular-nums">{time}</p>
              <p className="text-sm">{[t('agenda.grid.busy'), item.event.title, professionals.get(item.event.professionalId)?.shortName].filter(Boolean).join(' · ')}</p>
            </li>
          );
        }
        const appointment = item.appointment;
        const family = kindFamily(appointment.kind);
        const selected = appointment.id === selectedId;
        return (
          <li key={appointment.id}>
            <button
              type="button"
              onClick={() => onSelect(appointment.id)}
              aria-pressed={selected}
              className={cn(
                'flex w-full items-stretch gap-3 rounded-card border border-border bg-surface p-3.5 pr-2 text-left outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-primary',
                selected && 'ring-[3px] ring-accent',
              )}
            >
              <span className={cn('w-1.5 shrink-0 rounded-full', family === 'neutral' ? 'bg-border' : KIND_SWATCH_CLASSES[family])} aria-hidden="true" />
              <span className="min-w-0 flex-1">
                <span className="block text-[0.8125rem] font-bold tabular-nums text-text-muted">{time}</span>
                <span className="block truncate text-[0.9375rem] font-bold text-text">{itemName(appointment)}</span>
                <span className="block truncate text-[0.8125rem] text-text-muted">
                  {[itemDetail(appointment), appointment.professional?.shortName].filter(Boolean).join(' · ')}
                </span>
                <StatusBadge status={appointment.status} size="sm" className="mt-1.5" />
              </span>
              <ChevronRight className="size-5 shrink-0 self-center text-text-muted" aria-hidden="true" />
            </button>
          </li>
        );
      })}
    </ul>
  );
}
