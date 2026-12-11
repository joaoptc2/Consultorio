/**
 * Patient appointment card (prototype 4): date block (dark for surgeries), label, "when" line,
 * location, status badge and the actions Confirmar / Remarcar / Adicionar ao calendário.
 */
import type { AgendaPatientAppointmentDto } from '@jornada/shared';
import { CalendarPlus } from 'lucide-react';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { useTimezone } from '@/core/tenant';
import { Card, DateBlock, Spinner } from '@/core/ui';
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

/**
 * Action pills of the patient cards (prototype 4: 40px tall, 13px label). The invisible `::after`
 * grows the hit area to 44px without changing the visual rhythm.
 */
const pillBase =
  "relative h-10 min-w-[5.625rem] px-3.5 text-[0.8125rem] after:absolute after:-inset-y-0.5 after:inset-x-0 after:content-['']";
const outlinedPill = cn(
  'inline-flex items-center justify-center gap-2 rounded-control border-[1.5px] border-border bg-surface font-semibold text-text',
  'transition-colors hover:border-text/40 hover:bg-surface-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent',
  pillBase,
);
const confirmPill = cn(
  'inline-flex select-none items-center justify-center rounded-control bg-primary font-bold text-primary-fg transition-[opacity,transform] duration-150 hover:opacity-90 active:scale-[0.98]',
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:pointer-events-none disabled:opacity-70',
  pillBase,
);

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
      className="-mr-1.5 inline-flex size-11 shrink-0 items-center justify-center rounded-control text-text-muted transition-colors hover:bg-surface-muted hover:text-text focus-visible:outline-2 focus-visible:outline-accent"
      aria-label={t('agenda.patient.addToCalendar')}
      title={t('agenda.patient.addToCalendar')}
    >
      <CalendarPlus className="size-[1.1875rem]" strokeWidth={1.75} aria-hidden="true" />
    </a>
  );
  const rescheduleButton = showReschedule ? (
    <button type="button" className={outlinedPill} onClick={() => onReschedule?.(appointment)}>
      {t('agenda.patient.reschedule')}
    </button>
  ) : null;

  return (
    <Card
      as="article"
      padding="none"
      aria-labelledby={titleId}
      className={cn('p-4 transition-shadow', past && 'bg-surface/70', highlighted && 'ring-[3px] ring-accent/35')}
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
          className={cn('h-[3.6875rem] w-[3.4375rem]', past && !isSurgery && 'opacity-80')}
        />
        <div className="min-w-0 flex-1 pt-[0.1875rem]">
          <h2 id={titleId} className="font-heading text-[0.9375rem] font-bold leading-5 text-text">
            {appointment.label}
          </h2>
          <p className="mt-0.5 text-[0.8125rem] leading-[1.1875rem] text-text-muted">{patientWhenLine(t, appointment, timeZone)}</p>
          {appointment.location ? <p className="text-[0.8125rem] leading-[1.1875rem] text-text-muted">{appointment.location.name}</p> : null}
        </div>
      </button>

      {appointment.rescheduleRequest && appointment.status === 'reschedule_requested' ? (
        <p className="mt-3 rounded-input bg-warning-soft px-3 py-2 text-[0.8125rem] leading-relaxed text-warning-ink">{t('agenda.patient.requestPending')}</p>
      ) : null}

      {showConfirm ? (
        <>
          <div className="mt-3.5 flex">
            <StatusBadge status={appointment.status} size="lg" />
          </div>
          <div className="mt-[0.5625rem] flex flex-wrap items-center gap-[0.5625rem]">
            <button
              type="button"
              className={confirmPill}
              disabled={confirming}
              aria-busy={confirming || undefined}
              onClick={() => onConfirm?.(appointment)}
            >
              {confirming ? (
                <span className="absolute inset-0 flex items-center justify-center">
                  <Spinner size="sm" className="text-current" />
                </span>
              ) : null}
              <span className={cn(confirming && 'invisible')}>{t('agenda.patient.confirm')}</span>
            </button>
            {rescheduleButton}
            {calendarLink ? <span className="ml-auto">{calendarLink}</span> : null}
          </div>
        </>
      ) : (
        <div className="mt-3.5 flex items-center justify-between gap-3">
          <StatusBadge status={appointment.status} size="lg" />
          <div className="flex items-center gap-1.5">
            {calendarLink}
            {rescheduleButton}
          </div>
        </div>
      )}
    </Card>
  );
}

export function AppointmentCardSkeleton() {
  return (
    <Card padding="none" className="p-4" aria-hidden="true">
      <div className="flex items-start gap-3.5">
        <div className="h-[3.6875rem] w-[3.4375rem] shrink-0 animate-[jr-shimmer_1.4s_ease-in-out_infinite] rounded-[calc(var(--jr-radius-card)*0.75)] bg-surface-muted" />
        <div className="flex-1 space-y-2 pt-1">
          <div className="h-5 w-3/4 animate-[jr-shimmer_1.4s_ease-in-out_infinite] rounded-input bg-surface-muted" />
          <div className="h-4 w-1/2 animate-[jr-shimmer_1.4s_ease-in-out_infinite] rounded-input bg-surface-muted" />
          <div className="h-4 w-1/3 animate-[jr-shimmer_1.4s_ease-in-out_infinite] rounded-input bg-surface-muted" />
        </div>
      </div>
      <div className="mt-4 flex items-center justify-between">
        <div className="h-7 w-28 animate-[jr-shimmer_1.4s_ease-in-out_infinite] rounded-full bg-surface-muted" />
        <div className="h-10 w-24 animate-[jr-shimmer_1.4s_ease-in-out_infinite] rounded-full bg-surface-muted" />
      </div>
    </Card>
  );
}
