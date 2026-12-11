/**
 * Patient appointment card (prototype 4): date block (dark for surgeries), label, "when" line,
 * location, status badge and the actions Confirmar / Remarcar / Adicionar ao calendário.
 */
import type { AgendaPatientAppointmentDto } from '@jornada/shared';
import { CalendarPlus } from 'lucide-react';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { useTimezone } from '@/core/tenant';
import { Button, Card, DateBlock } from '@/core/ui';
import { agendaPaths } from '../api';
import { StatusBadge } from '../components/parts';
import { patientWhenLine } from '../lib/format';

export interface AppointmentCardProps {
  appointment: AgendaPatientAppointmentDto;
  /** Past appointments ("Recentes"): no actions. */
  past?: boolean;
  highlighted?: boolean;
  confirming?: boolean;
  onConfirm?: (appointment: AgendaPatientAppointmentDto) => void;
  onReschedule?: (appointment: AgendaPatientAppointmentDto) => void;
  onOpen?: (appointment: AgendaPatientAppointmentDto) => void;
}

/** Outlined pill of the patient cards (prototype: thin border, 40px, semibold). */
const outlinedPill =
  'inline-flex h-11 items-center justify-center gap-2 rounded-control border-[1.5px] border-border bg-surface px-[1.375rem] text-[0.9375rem] font-semibold text-text ' +
  'transition-colors hover:border-text/40 hover:bg-surface-muted';

export function AppointmentCard({ appointment, past, highlighted, confirming, onConfirm, onReschedule, onOpen }: AppointmentCardProps) {
  const t = useT();
  const timeZone = useTimezone();
  const isSurgery = appointment.kind === 'surgery';
  const titleId = `agenda-appt-${appointment.id}`;
  const showConfirm = !past && appointment.canConfirm && Boolean(onConfirm);
  const showReschedule = !past && appointment.canReschedule && Boolean(onReschedule);
  const calendarLink = past ? null : (
    <a
      href={agendaPaths.meIcs(appointment.id)}
      download
      className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-text-muted transition-colors hover:bg-surface-muted hover:text-text"
      aria-label={t('agenda.patient.addToCalendar')}
      title={t('agenda.patient.addToCalendar')}
    >
      <CalendarPlus className="size-5" strokeWidth={1.75} aria-hidden="true" />
    </a>
  );

  return (
    <Card
      as="article"
      padding="none"
      aria-labelledby={titleId}
      className={cn(
        'p-[1.0625rem] transition-shadow',
        past && 'bg-surface/70',
        highlighted && 'ring-[3px] ring-accent/35',
      )}
      data-appointment-id={appointment.id}
    >
      <button
        type="button"
        onClick={() => onOpen?.(appointment)}
        className="-m-1 flex w-[calc(100%+0.5rem)] items-start gap-3.5 rounded-[calc(var(--jr-radius-card)*0.75)] p-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent"
        aria-label={`${appointment.label} · ${t('agenda.patient.details')}`}
      >
        <DateBlock
          date={appointment.startsAt}
          variant={isSurgery ? 'dark' : 'default'}
          className={cn('h-[3.75rem] w-14', past && !isSurgery && 'opacity-80')}
        />
        <div className="min-w-0 flex-1 pt-0.5">
          <h2 id={titleId} className="text-[1.0625rem] font-bold leading-[1.22] text-text">
            {appointment.label}
          </h2>
          <p className="mt-1 text-[0.9375rem] leading-[1.3] text-text-muted">{patientWhenLine(t, appointment, timeZone)}</p>
          {appointment.location ? <p className="mt-0.5 text-[0.9375rem] leading-[1.3] text-text-muted">{appointment.location.name}</p> : null}
        </div>
      </button>

      {appointment.rescheduleRequest && appointment.status === 'reschedule_requested' ? (
        <p className="mt-3 rounded-input bg-warning-soft px-3 py-2 text-[0.8125rem] leading-relaxed text-warning">{t('agenda.patient.requestPending')}</p>
      ) : null}

      {showConfirm ? (
        <>
          <div className="mt-4 flex items-center justify-between gap-3">
            <StatusBadge status={appointment.status} size="lg" />
            {calendarLink}
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
            <Button
              size="md"
              className="h-11 px-[1.375rem] text-[0.9375rem] font-bold"
              loading={confirming}
              onClick={() => onConfirm?.(appointment)}
            >
              {t('agenda.patient.confirm')}
            </Button>
            {showReschedule ? (
              <button type="button" className={outlinedPill} onClick={() => onReschedule?.(appointment)}>
                {t('agenda.patient.reschedule')}
              </button>
            ) : null}
          </div>
        </>
      ) : (
        <div className="mt-4 flex items-center justify-between gap-3">
          <StatusBadge status={appointment.status} size="lg" />
          <div className="flex items-center gap-1.5">
            {calendarLink}
            {showReschedule ? (
              <button type="button" className={outlinedPill} onClick={() => onReschedule?.(appointment)}>
                {t('agenda.patient.reschedule')}
              </button>
            ) : null}
          </div>
        </div>
      )}
    </Card>
  );
}

export function AppointmentCardSkeleton() {
  return (
    <Card padding="none" className="p-[1.0625rem]" aria-hidden="true">
      <div className="flex items-start gap-3.5">
        <div className="h-[3.75rem] w-14 shrink-0 animate-[jr-shimmer_1.4s_ease-in-out_infinite] rounded-[calc(var(--jr-radius-card)*0.75)] bg-surface-muted" />
        <div className="flex-1 space-y-2 pt-1">
          <div className="h-5 w-3/4 animate-[jr-shimmer_1.4s_ease-in-out_infinite] rounded-input bg-surface-muted" />
          <div className="h-4 w-1/2 animate-[jr-shimmer_1.4s_ease-in-out_infinite] rounded-input bg-surface-muted" />
          <div className="h-4 w-1/3 animate-[jr-shimmer_1.4s_ease-in-out_infinite] rounded-input bg-surface-muted" />
        </div>
      </div>
      <div className="mt-4 flex items-center justify-between">
        <div className="h-7 w-28 animate-[jr-shimmer_1.4s_ease-in-out_infinite] rounded-full bg-surface-muted" />
        <div className="h-11 w-28 animate-[jr-shimmer_1.4s_ease-in-out_infinite] rounded-full bg-surface-muted" />
      </div>
    </Card>
  );
}
