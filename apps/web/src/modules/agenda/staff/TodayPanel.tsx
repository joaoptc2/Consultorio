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
    <Card as="section" padding="none" className="px-5 pb-5 pt-6 sm:pt-[1.625rem]" aria-labelledby="agenda-today-title">
      <div className="mb-3.5 flex items-baseline justify-between gap-3">
        <h2 id="agenda-today-title" className="font-heading text-[1.125rem] font-bold leading-tight text-text">
          {t('agenda.today.title')}
        </h2>
        {/* 13px link (prototype 5); the invisible ::after keeps a 44px target without growing the row. */}
        <Link
          to={STAFF_AGENDA_PATH}
          className="relative rounded-sm text-[0.8125rem] font-semibold text-text underline decoration-1 underline-offset-4 outline-none after:absolute after:-inset-x-2 after:-inset-y-3.5 after:content-[''] hover:decoration-2 focus-visible:ring-2 focus-visible:ring-primary"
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
                  className="grid min-h-14 grid-cols-[3.75rem_minmax(0,1fr)] items-start rounded-[calc(var(--jr-radius-card)*0.75)] bg-surface-muted px-3 py-[0.6875rem] outline-none transition-colors hover:bg-border/60 focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <span className="text-[0.8125rem] font-bold leading-[1.125rem] text-text">{formatTime(appointment.startsAt, timeZone)}</span>
                  <span className="min-w-0">
                    <span className="block text-[0.8125rem] font-bold leading-[1.125rem] text-text">{lines.title}</span>
                    {lines.subtitle ? <span className="block text-[0.75rem] leading-4 text-text-muted">{lines.subtitle}</span> : null}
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
