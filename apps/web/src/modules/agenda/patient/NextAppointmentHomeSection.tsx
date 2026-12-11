/**
 * Patient Home block of the agenda. With the journey module on (its hero already shows the
 * surgery), it appears only while an appointment waits for the patient's confirmation
 * ("Confirme sua presença" + Confirmar). Without the journey it always shows the next appointment.
 */
import type { AgendaPatientAppointmentDto } from '@jornada/shared';
import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { useModuleEnabled } from '@/core/modules';
import { useTimezone } from '@/core/tenant';
import { Button, DateBlock, useToast } from '@/core/ui';
import { AGENDA_PARAMS, PATIENT_AGENDA_PATH } from '../api';
import { StatusBadge } from '../components/parts';
import { useConfirmAppointment, usePatientAppointments } from '../hooks/queries';
import { patientWhenLine } from '../lib/format';

/** Appointment featured on the Home (null = render nothing). */
export function homeAppointment(upcoming: readonly AgendaPatientAppointmentDto[], journeyEnabled: boolean): AgendaPatientAppointmentDto | null {
  const pending = upcoming.find((a) => a.canConfirm);
  if (pending) return pending;
  if (journeyEnabled) return null;
  return upcoming[0] ?? null;
}

export function NextAppointmentHomeSection() {
  const t = useT();
  const timeZone = useTimezone();
  const toast = useToast();
  const journeyEnabled = useModuleEnabled('journey');
  const query = usePatientAppointments();
  const confirm = useConfirmAppointment();

  const appointment = query.data ? homeAppointment(query.data.upcoming, journeyEnabled) : null;
  if (!appointment) return null;

  const titleId = 'agenda-home-title';
  const detailHref = `${PATIENT_AGENDA_PATH}?${AGENDA_PARAMS.appointment}=${encodeURIComponent(appointment.id)}`;

  return (
    <section aria-labelledby={titleId} className="mt-8">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h2 id={titleId} className="text-[1.0625rem] font-bold leading-tight text-text">
          {appointment.canConfirm ? t('agenda.home.confirmTitle') : t('agenda.home.nextTitle')}
        </h2>
        <Link to={PATIENT_AGENDA_PATH} className="inline-flex h-11 items-center text-[0.875rem] font-semibold text-text-muted underline-offset-4 hover:text-text hover:underline">
          {t('agenda.home.open')}
        </Link>
      </div>
      <div className="rounded-card border border-border bg-surface p-4">
        <Link to={detailHref} className="flex items-center gap-3.5 rounded-input outline-none focus-visible:ring-2 focus-visible:ring-accent">
          <DateBlock date={appointment.startsAt} variant={appointment.kind === 'surgery' ? 'dark' : 'default'} />
          <span className="min-w-0 flex-1">
            <span className="block text-[0.9375rem] font-bold leading-snug text-text">{appointment.label}</span>
            <span className="mt-0.5 block text-sm text-text-muted">{patientWhenLine(t, appointment, timeZone)}</span>
            {appointment.location ? <span className="block truncate text-sm text-text-muted">{appointment.location.name}</span> : null}
          </span>
          <ChevronRight className="size-5 shrink-0 text-text-muted" aria-hidden="true" />
        </Link>
        <div className="mt-3.5 flex items-center justify-between gap-3">
          <StatusBadge status={appointment.status} />
          {appointment.canConfirm ? (
            <Button
              className="px-5 text-[0.9375rem] font-bold"
              loading={confirm.isPending}
              onClick={() =>
                confirm.mutate(appointment.id, {
                  onSuccess: () => toast.success(t('agenda.patient.confirmed')),
                  onError: (error) => toast.error(t('agenda.patient.confirmError'), errorMessage(error)),
                })
              }
            >
              {t('agenda.patient.confirm')}
            </Button>
          ) : null}
        </div>
      </div>
    </section>
  );
}
