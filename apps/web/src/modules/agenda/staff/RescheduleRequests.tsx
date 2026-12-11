/**
 * Open reschedule requests (patients who asked for another time in the app): patient, appointment,
 * message and preferred periods; "Ver agendamento" selects it in the grid.
 */
import type { AgendaRescheduleRequestDto } from '@jornada/shared';
import { CalendarClock } from 'lucide-react';
import { useT } from '@/core/i18n';
import { formatRelative } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import { EmptyState, ErrorState, Skeleton } from '@/core/ui';
import { useRescheduleRequests } from '../hooks/queries';
import { whenLabel } from './AppointmentDetailPanel';

export function RescheduleRequestsList({ onOpen, compact }: { onOpen: (request: AgendaRescheduleRequestDto) => void; compact?: boolean }) {
  const t = useT();
  const timeZone = useTimezone();
  const query = useRescheduleRequests('open');

  if (query.isPending) {
    return (
      <div className="flex flex-col gap-2.5" aria-busy="true">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }
  if (query.isError) return <ErrorState compact title={t('agenda.requests.loadError')} error={query.error} onRetry={() => void query.refetch()} />;
  if (query.data.items.length === 0) {
    return compact ? <p className="text-sm text-text-muted">{t('agenda.requests.empty')}</p> : <EmptyState compact icon={CalendarClock} title={t('agenda.requests.empty')} />;
  }

  return (
    <ul className="flex flex-col gap-2.5">
      {query.data.items.map((request) => (
        <li key={request.id}>
          <button
            type="button"
            onClick={() => onOpen(request)}
            className="flex w-full flex-col items-start gap-1 rounded-input border border-border bg-surface px-4 py-3 text-left outline-none transition-colors hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-primary"
          >
            <span className="flex w-full items-baseline justify-between gap-3">
              <span className="truncate text-[0.9375rem] font-bold text-text">{request.patient.name}</span>
              <span className="shrink-0 text-[0.75rem] text-text-muted">{t('agenda.requests.requestedAt', { when: formatRelative(request.createdAt, timeZone) })}</span>
            </span>
            <span className="text-[0.8125rem] text-text-muted">
              {request.appointment.label} · {whenLabel(request.appointment, timeZone)}
              {request.appointment.professional ? ` · ${request.appointment.professional.shortName}` : ''}
            </span>
            <span className="line-clamp-2 text-sm text-text">“{request.message}”</span>
            {request.preferredPeriods ? (
              <span className="text-[0.8125rem] text-warning-ink">{t('agenda.detail.request.periods', { periods: request.preferredPeriods })}</span>
            ) : null}
          </button>
        </li>
      ))}
    </ul>
  );
}
