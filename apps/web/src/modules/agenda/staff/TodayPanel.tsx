/**
 * Dashboard panel "Hoje" (prototype 5, side column): today's appointments of the clinic — time,
 * "Cirurgia · Paula Antunes", "Prótese de mama · Dr. Samuel" — each opening it in the agenda.
 */
import { CalendarDays } from 'lucide-react';
import { Link } from 'react-router';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { formatTime } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import { Card, EmptyState, ErrorState, Skeleton } from '@/core/ui';
import { STAFF_AGENDA_PATH, staffAppointmentPath } from '../api';
import { useToday } from '../hooks/queries';
import { useAgendaStaffRealtime } from '../hooks/realtime';
import { todayLines } from '../lib/format';

export function TodayPanel() {
  const { can } = useAuth();
  if (!can('agenda.read')) return null;
  return <TodayPanelContent />;
}

function TodayPanelContent() {
  useAgendaStaffRealtime();
  const t = useT();
  const timeZone = useTimezone();
  const query = useToday();
  const items = query.data?.items.filter((a) => a.status !== 'cancelled') ?? [];

  return (
    <Card as="section" padding="none" className="px-5 pb-5 pt-[1.375rem] sm:px-5" aria-labelledby="agenda-today-title">
      <div className="mb-3.5 flex items-baseline justify-between gap-3">
        <h2 id="agenda-today-title" className="text-[1.125rem] font-bold leading-tight text-text">
          {t('agenda.today.title')}
        </h2>
        <Link
          to={STAFF_AGENDA_PATH}
          className="inline-flex min-h-11 items-center text-[0.9375rem] font-semibold text-text underline decoration-1 underline-offset-4 hover:decoration-2"
        >
          {t('agenda.today.viewAgenda')}
        </Link>
      </div>
      {query.isPending ? (
        <div className="flex flex-col gap-2.5" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-14 w-full rounded-[calc(var(--jr-radius-card)*0.75)]" />
          ))}
        </div>
      ) : query.isError ? (
        <ErrorState compact title={t('agenda.today.loadError')} error={query.error} onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState compact icon={CalendarDays} title={t('agenda.today.empty')} />
      ) : (
        <ul className="flex flex-col gap-2.5">
          {items.map((appointment) => {
            const lines = todayLines(t, appointment);
            return (
              <li key={appointment.id}>
                <Link
                  to={staffAppointmentPath(appointment.id)}
                  className="grid grid-cols-[3.75rem_minmax(0,1fr)] items-start rounded-[calc(var(--jr-radius-card)*0.75)] bg-surface-muted px-3 py-2.5 outline-none transition-colors hover:bg-border/60 focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <span className="text-[0.9375rem] font-bold leading-[1.35] tabular-nums text-text">{formatTime(appointment.startsAt, timeZone)}</span>
                  <span className="min-w-0">
                    <span className="block text-[0.9375rem] font-bold leading-[1.35] text-text">{lines.title}</span>
                    {lines.subtitle ? <span className="block text-[0.875rem] leading-[1.35] text-text-muted">{lines.subtitle}</span> : null}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}
