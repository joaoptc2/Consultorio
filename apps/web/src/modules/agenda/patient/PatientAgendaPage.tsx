/**
 * `/agenda` — "Minha agenda" of the patient (prototype 4): upcoming appointments soonest first
 * (confirm in one tap, ask to reschedule, add to the phone calendar) and the recent ones.
 * `?appointment=<id>` (notification links) highlights and scrolls to that card.
 */
import type { AgendaPatientAppointmentDto } from '@jornada/shared';
import { CalendarDays } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { useTenant } from '@/core/tenant';
import { EmptyState, ErrorState, PageHeader, SectionLabel, useToast } from '@/core/ui';
import { AGENDA_PARAMS } from '../api';
import { useConfirmAppointment, usePatientAppointments } from '../hooks/queries';
import { useAgendaPatientRealtime } from '../hooks/realtime';
import { AppointmentCard, AppointmentCardSkeleton } from './AppointmentCard';
import { AppointmentDetailSheet } from './AppointmentDetailSheet';
import { RescheduleSheet } from './RescheduleSheet';

export default function PatientAgendaPage() {
  useAgendaPatientRealtime();
  const t = useT();
  const tenant = useTenant();
  const toast = useToast();
  const query = usePatientAppointments();
  const confirm = useConfirmAppointment();
  const [params] = useSearchParams();
  const highlightId = params.get(AGENDA_PARAMS.appointment);
  const [rescheduleId, setRescheduleId] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);

  const all = query.data ? [...query.data.upcoming, ...query.data.recent] : [];
  const byId = (id: string | null) => (id ? (all.find((a) => a.id === id) ?? null) : null);
  const rescheduling = byId(rescheduleId);
  const detail = byId(detailId);

  useEffect(() => {
    if (!highlightId || !query.data) return;
    const node = document.querySelector(`[data-appointment-id="${CSS.escape(highlightId)}"]`);
    node?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [highlightId, query.data]);

  const onConfirm = (appointment: AgendaPatientAppointmentDto) => {
    confirm.mutate(appointment.id, {
      onSuccess: () => toast.success(t('agenda.patient.confirmed')),
      onError: (error) => toast.error(t('agenda.patient.confirmError'), errorMessage(error)),
    });
  };
  const onReschedule = (appointment: AgendaPatientAppointmentDto) => {
    setDetailId(null);
    setRescheduleId(appointment.id);
  };
  const confirmingId = confirm.isPending ? confirm.variables : null;

  return (
    <div className="pb-6">
      <PageHeader eyebrow={t('agenda.patient.eyebrow')} title={t('agenda.patient.title')} />

      {query.isPending ? (
        <div className="mt-6 flex flex-col gap-[1.125rem]" aria-busy="true">
          <AppointmentCardSkeleton />
          <AppointmentCardSkeleton />
          <AppointmentCardSkeleton />
        </div>
      ) : query.isError ? (
        <ErrorState className="mt-6" error={query.error} onRetry={() => void query.refetch()} />
      ) : query.data.upcoming.length === 0 && query.data.recent.length === 0 ? (
        <EmptyState
          className="mt-6"
          icon={CalendarDays}
          title={t('agenda.patient.empty.title')}
          description={t('agenda.patient.empty.description', { clinic: tenant.name })}
        />
      ) : (
        <>
          {query.data.upcoming.length > 0 ? (
            <ul className="mt-6 flex flex-col gap-[1.125rem]">
              {query.data.upcoming.map((appointment) => (
                <li key={appointment.id}>
                  <AppointmentCard
                    appointment={appointment}
                    highlighted={appointment.id === highlightId}
                    confirming={confirmingId === appointment.id}
                    onConfirm={onConfirm}
                    onReschedule={onReschedule}
                    onOpen={(a) => setDetailId(a.id)}
                  />
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState className="mt-6" compact icon={CalendarDays} title={t('agenda.patient.empty.title')} />
          )}
          {query.data.recent.length > 0 ? (
            <section className="mt-9" aria-labelledby="agenda-recent">
              <SectionLabel as="h2" className="mb-3">
                <span id="agenda-recent">{t('agenda.patient.recent')}</span>
              </SectionLabel>
              <ul className="flex flex-col gap-3">
                {query.data.recent.map((appointment) => (
                  <li key={appointment.id}>
                    <AppointmentCard appointment={appointment} past onOpen={(a) => setDetailId(a.id)} highlighted={appointment.id === highlightId} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </>
      )}

      <AppointmentDetailSheet
        appointment={detail}
        open={Boolean(detail)}
        onOpenChange={(open) => !open && setDetailId(null)}
        confirming={Boolean(detail && confirmingId === detail.id)}
        onConfirm={onConfirm}
        onReschedule={onReschedule}
      />
      <RescheduleSheet appointment={rescheduling} open={Boolean(rescheduling)} onOpenChange={(open) => !open && setRescheduleId(null)} />
    </div>
  );
}
