/**
 * Week grid of the staff agenda (prototype 6): day columns (clinic working days), hour rows,
 * appointments absolutely positioned with kind colors, Google busy blocks hatched ("Ocupado"),
 * today highlighted, a "now" line and the selected item with the accent ring.
 */
import type { AgendaExternalEventDto, AgendaProfessionalRef } from '@jornada/shared';
import { type CSSProperties, type MouseEvent, memo } from 'react';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { Skeleton } from '@/core/ui';
import { kindItemClasses } from '../components/parts';
import { itemDetail, itemName, statusLabel } from '../lib/format';
import { HOUR_PX, type GridWindow, gridHeight, hourMarks, itemBox, laneStyle, nowOffset } from '../lib/grid';
import { dayNumber, formatTimeOfDay, formatTimeRange, weekdayShort } from '../lib/time';
import type { PlacedEntry, WeekLayout } from '../lib/week';

export const TIME_COLUMN = '3.5rem';

/** Hatched background of Google busy blocks (theme tokens only). */
export const busyPattern: CSSProperties = {
  backgroundImage:
    'repeating-linear-gradient(135deg, color-mix(in oklab, var(--jr-border) 90%, transparent) 0 1.5px, transparent 1.5px 7px)',
  backgroundColor: 'var(--jr-surface-muted)',
};

export interface WeekGridProps {
  layout: WeekLayout;
  today: string;
  timeZone: string;
  selectedId: string | null;
  onSelect: (appointmentId: string) => void;
  /** Click on an empty area: new appointment at that day/time (minutes since midnight). */
  onCreateAt?: (day: string, minutes: number) => void;
  slotMinutes: number;
  professionals: ReadonlyMap<string, Pick<AgendaProfessionalRef, 'shortName'>>;
  /** Minutes since midnight now (clinic time zone) — the "now" line on today's column. */
  nowMinutes: number;
  label: string;
  loading?: boolean;
  className?: string;
}

export function WeekGrid({
  layout,
  today,
  timeZone,
  selectedId,
  onSelect,
  onCreateAt,
  slotMinutes,
  professionals,
  nowMinutes,
  label,
  loading,
  className,
}: WeekGridProps) {
  const t = useT();
  const { days, window } = layout;
  const columns = `${TIME_COLUMN} repeat(${days.length}, minmax(0, 1fr))`;
  const height = gridHeight(window);
  const marks = hourMarks(window);
  const hasAllDay = days.some((day) => (layout.allDay[day]?.length ?? 0) > 0);
  const nowTop = days.includes(today) ? nowOffset(nowMinutes, window) : null;

  const handleBackgroundClick = (day: string) => (event: MouseEvent<HTMLDivElement>) => {
    if (!onCreateAt || event.target !== event.currentTarget) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const minutes = window.startMin + ((event.clientY - rect.top) / HOUR_PX) * 60;
    const step = Math.max(5, slotMinutes);
    onCreateAt(day, Math.min(window.endMin - step, Math.max(window.startMin, Math.floor(minutes / step) * step)));
  };

  return (
    <div role="region" aria-label={label} aria-busy={loading || undefined} className={cn('overflow-hidden rounded-card border border-border bg-surface', className)}>
      {/* Header: weekday + day number */}
      <div className="grid border-b border-border" style={{ gridTemplateColumns: columns }}>
        <div aria-hidden="true" />
        {days.map((day) => {
          const isToday = day === today;
          return (
            <div key={day} className={cn('min-w-0 border-l border-border px-2.5 pb-2.5 pt-[0.8125rem]', isToday && 'bg-bg')}>
              <p className="text-[0.75rem] font-semibold uppercase leading-none tracking-[0.12em] text-text-muted">{weekdayShort(day)}</p>
              <p className="mt-1.5 text-[1.0625rem] font-bold leading-none text-text">
                {dayNumber(day)}
                {isToday ? <span className="sr-only"> ({t('agenda.grid.todayLabel')})</span> : null}
              </p>
            </div>
          );
        })}
      </div>

      {hasAllDay ? (
        <div className="grid border-b border-border" style={{ gridTemplateColumns: columns }}>
          <div className="flex items-center justify-end pr-2 text-[0.6875rem] font-semibold uppercase tracking-wide text-text-muted">{t('agenda.grid.allDay')}</div>
          {days.map((day) => (
            <div key={day} className="flex min-w-0 flex-col gap-1 border-l border-border p-1">
              {(layout.allDay[day] ?? []).map((event) => (
                <AllDayChip key={event.id} event={event} professional={professionals.get(event.professionalId)?.shortName} />
              ))}
            </div>
          ))}
        </div>
      ) : null}

      {/* Body */}
      <div className="relative grid" style={{ gridTemplateColumns: columns, height }}>
        {/* Time labels */}
        <div className="relative" aria-hidden="true">
          {marks.map((minute, index) => (
            <span
              key={minute}
              className="absolute right-2 text-[0.8125rem] leading-none tabular-nums text-text-muted"
              style={{ top: index * HOUR_PX + 9 }}
            >
              {formatTimeOfDay(minute)}
            </span>
          ))}
        </div>

        {/* Hour lines across the day columns */}
        <div className="pointer-events-none absolute inset-y-0 right-0" style={{ left: TIME_COLUMN }} aria-hidden="true">
          {marks.slice(1).map((minute, index) => (
            <div key={minute} className="absolute inset-x-0 border-t border-border/70" style={{ top: (index + 1) * HOUR_PX }} />
          ))}
        </div>

        {days.map((day) => (
          <div key={day} className="relative min-w-0 border-l border-border" onClick={handleBackgroundClick(day)}>
            {loading && (layout.byDay[day]?.length ?? 0) === 0 ? <ColumnSkeleton window={window} seed={day} /> : null}
            <ul className="contents">
              {(layout.byDay[day] ?? []).map((placed) => (
                <li key={`${placed.item.type}-${placed.item.id}`} className="contents">
                  <GridItem
                    placed={placed}
                    window={window}
                    timeZone={timeZone}
                    selected={placed.item.type === 'appointment' && placed.item.id === selectedId}
                    onSelect={onSelect}
                    professional={placed.item.type === 'external' ? professionals.get(placed.item.event.professionalId)?.shortName : undefined}
                  />
                </li>
              ))}
            </ul>
            {day === today && nowTop !== null ? (
              <div className="pointer-events-none absolute inset-x-0 z-20 flex items-center" style={{ top: nowTop - 1 }} aria-hidden="true">
                <span className="-ml-1 size-2 rounded-full bg-accent" />
                <span className="h-0.5 flex-1 bg-accent" />
              </div>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}

const GridItem = memo(function GridItem({
  placed,
  window,
  timeZone,
  selected,
  onSelect,
  professional,
}: {
  placed: PlacedEntry;
  window: GridWindow;
  timeZone: string;
  selected: boolean;
  onSelect: (id: string) => void;
  professional?: string;
}) {
  const t = useT();
  const { top, height } = itemBox({ startMin: placed.startMin, endMin: placed.endMin }, window);
  const lane = laneStyle(placed.lane, placed.lanes);
  const gutter = placed.lanes > 1 ? 2 : 5;
  const style: CSSProperties = {
    top,
    height,
    left: `calc(${lane.left} + ${placed.lane === 0 ? 5 : gutter}px)`,
    width: `calc(${lane.width} - ${(placed.lane === 0 ? 5 : gutter) + (placed.lane === placed.lanes - 1 ? 5 : gutter)}px)`,
  };
  const time = formatTimeRange(placed.item.startsAt, placed.item.endsAt, timeZone);
  const compact = height < 44;

  if (placed.item.type === 'external') {
    const title = placed.item.event.title;
    return (
      <div
        className="absolute z-0 overflow-hidden rounded-[0.625rem] border border-border px-2 py-1.5 text-text-muted"
        style={{ ...style, ...busyPattern }}
        title={[t('agenda.grid.busy'), time, title, professional].filter(Boolean).join(' · ')}
      >
        <p className={cn('text-[0.75rem] font-bold leading-tight', compact && 'truncate')}>
          {t('agenda.grid.busy')}
          {compact ? ` · ${time}` : null}
        </p>
        {!compact ? <p className="text-[0.75rem] leading-tight tabular-nums">{time}</p> : null}
        {!compact && (title || professional) ? <p className="mt-0.5 truncate text-[0.75rem] leading-tight">{[title, professional].filter(Boolean).join(' · ')}</p> : null}
      </div>
    );
  }

  const appointment = placed.item.appointment;
  const colors = kindItemClasses(appointment.kind);
  const name = itemName(appointment);
  const detail = itemDetail(appointment);
  const dimmed = appointment.status === 'completed' || appointment.status === 'no_show';
  const flagged = appointment.status === 'pending_confirmation' || appointment.status === 'reschedule_requested';

  return (
    <button
      type="button"
      onClick={() => onSelect(appointment.id)}
      aria-pressed={selected}
      aria-label={t('agenda.grid.itemLabel', { time, name, detail, status: statusLabel(t, appointment.status) })}
      className={cn(
        'absolute z-10 overflow-hidden rounded-[0.625rem] px-2 text-left outline-none transition-shadow',
        compact ? 'py-1' : 'pb-1.5 pt-[0.4375rem]',
        colors.box,
        selected ? 'z-[15] ring-[3px] ring-accent' : 'hover:shadow-md focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-1',
        dimmed && 'opacity-60',
      )}
      style={style}
    >
      {flagged ? (
        <span
          className={cn(
            'absolute right-1.5 top-1.5 size-2 rounded-full ring-2',
            appointment.status === 'reschedule_requested' ? 'bg-warning' : 'bg-accent',
            appointment.kind === 'surgery' ? 'ring-event-surgery' : 'ring-transparent',
          )}
          aria-hidden="true"
        />
      ) : null}
      {compact ? (
        <span className="block truncate text-[0.8125rem] leading-tight">
          <span className="font-bold tabular-nums">{time.split('–')[0]}</span> <span className="font-bold">{name}</span>
        </span>
      ) : (
        <>
          <span className="block text-[0.8125rem] font-bold leading-[1.2] tabular-nums">{time}</span>
          <span className="block text-[0.9375rem] font-bold leading-[1.2]">{name}</span>
          <span className={cn('mt-px block text-[0.8125rem] leading-[1.2]', colors.detail)}>{detail}</span>
        </>
      )}
    </button>
  );
});

function AllDayChip({ event, professional }: { event: AgendaExternalEventDto; professional?: string }) {
  const t = useT();
  const text = [event.title || t('agenda.grid.busyAllDay'), professional].filter(Boolean).join(' · ');
  return (
    <span className="block truncate rounded-[0.5rem] border border-border px-2 py-1 text-[0.75rem] font-semibold text-text-muted" style={busyPattern} title={text}>
      {text}
    </span>
  );
}

/** Placeholder blocks while the week loads (deterministic per day). */
function ColumnSkeleton({ window, seed }: { window: GridWindow; seed: string }) {
  const n = Number(seed.slice(-2)) || 1;
  const blocks = [((n * 37) % 5) + 1, ((n * 53) % 4) + 6].map((hour) => ({ startMin: window.startMin + hour * 60, endMin: window.startMin + hour * 60 + 60 + (n % 2) * 60 }));
  return (
    <>
      {blocks
        .filter((b) => b.endMin <= window.endMin)
        .map((b) => {
          const box = itemBox(b, window);
          return <Skeleton key={b.startMin} className="absolute inset-x-[5px] rounded-[0.625rem]" style={{ top: box.top, height: box.height }} />;
        })}
    </>
  );
}
