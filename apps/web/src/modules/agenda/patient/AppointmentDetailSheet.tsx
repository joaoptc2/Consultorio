/**
 * Patient appointment details (tap on a card): full date and time, admission, duration,
 * professional, location (with map link), team guidance and the actions.
 */
import type { AgendaPatientAppointmentDto } from '@jornada/shared';
import { CalendarPlus, MapPin } from 'lucide-react';
import { useT } from '@/core/i18n';
import { formatTime } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import { Button, Sheet, buttonClasses } from '@/core/ui';
import { agendaPaths } from '../api';
import { InfoRow, StatusBadge } from '../components/parts';
import { dayKeyOf, dayMonthLong, formatDuration, formatTimeRange, weekdayLong } from '../lib/time';

function mapsUrl(location: NonNullable<AgendaPatientAppointmentDto['location']>): string {
  const query = [location.name, location.address].filter(Boolean).join(', ');
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

export function AppointmentDetailSheet({
  appointment,
  open,
  onOpenChange,
  confirming,
  onConfirm,
  onReschedule,
}: {
  appointment: AgendaPatientAppointmentDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  confirming?: boolean;
  onConfirm: (appointment: AgendaPatientAppointmentDto) => void;
  onReschedule: (appointment: AgendaPatientAppointmentDto) => void;
}) {
  const t = useT();
  const timeZone = useTimezone();
  const day = appointment ? dayKeyOf(appointment.startsAt, timeZone) : null;
  const upcoming = appointment ? new Date(appointment.endsAt).getTime() > Date.now() && appointment.status !== 'cancelled' : false;

  return (
    <Sheet
      open={open && Boolean(appointment)}
      onOpenChange={onOpenChange}
      side="bottom"
      title={appointment?.label ?? t('agenda.patient.details')}
      footer={
        appointment && upcoming ? (
          <div className="flex w-full flex-col gap-2.5">
            {appointment.canConfirm ? (
              <Button fullWidth size="lg" loading={confirming} onClick={() => onConfirm(appointment)}>
                {t('agenda.patient.confirm')}
              </Button>
            ) : null}
            <a href={agendaPaths.meIcs(appointment.id)} download className={buttonClasses({ variant: 'secondary', size: 'lg', fullWidth: true })}>
              <CalendarPlus className="size-5" aria-hidden="true" />
              {t('agenda.patient.addToCalendar')}
            </a>
            {appointment.canReschedule ? (
              <Button variant="ghost" fullWidth size="lg" onClick={() => onReschedule(appointment)}>
                {t('agenda.patient.reschedule')}
              </Button>
            ) : null}
          </div>
        ) : undefined
      }
    >
      {appointment && day ? (
        <div className="flex flex-col gap-5 pt-1">
          <StatusBadge status={appointment.status} size="lg" className="self-start" />
          <dl className="flex flex-col gap-3">
            <InfoRow label={t('agenda.patient.detail.when')}>
              {weekdayLong(day)}, {dayMonthLong(day)}
              <br />
              {formatTimeRange(appointment.startsAt, appointment.endsAt, timeZone)}
            </InfoRow>
            {appointment.admissionAt ? (
              <InfoRow label={t('agenda.patient.detail.admission')}>{formatTime(appointment.admissionAt, timeZone)}</InfoRow>
            ) : null}
            <InfoRow label={t('agenda.patient.detail.duration')}>{formatDuration(appointment.durationMin)}</InfoRow>
            {appointment.professional ? (
              <InfoRow label={t('agenda.patient.detail.professional')}>{appointment.professional.name}</InfoRow>
            ) : null}
            {appointment.location ? (
              <InfoRow label={t('agenda.patient.detail.location')}>
                {appointment.location.name}
                {appointment.location.address ? (
                  <span className="block text-sm font-normal text-text-muted">{appointment.location.address}</span>
                ) : null}
              </InfoRow>
            ) : null}
          </dl>
          {appointment.location?.address ? (
            <a
              href={mapsUrl(appointment.location)}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-11 items-center gap-2 self-start text-[0.9375rem] font-semibold text-text underline decoration-border underline-offset-4 hover:decoration-text"
            >
              <MapPin className="size-[1.125rem]" aria-hidden="true" />
              {t('agenda.patient.detail.maps')}
            </a>
          ) : null}
          {appointment.patientNotes ? (
            <section className="rounded-input bg-surface-muted px-4 py-3">
              <h3 className="font-heading text-sm font-bold text-text">{t('agenda.patient.detail.notes')}</h3>
              <p className="mt-1 whitespace-pre-line text-[0.9375rem] leading-relaxed text-text">{appointment.patientNotes}</p>
            </section>
          ) : null}
          {appointment.rescheduleRequest && appointment.status === 'reschedule_requested' ? (
            <section className="rounded-input bg-warning-soft px-4 py-3 text-warning-ink">
              <p className="text-sm font-semibold">{t('agenda.patient.requestPending')}</p>
              <p className="mt-1 text-sm">{t('agenda.patient.requestMessage', { message: appointment.rescheduleRequest.message })}</p>
            </section>
          ) : null}
        </div>
      ) : null}
    </Sheet>
  );
}
