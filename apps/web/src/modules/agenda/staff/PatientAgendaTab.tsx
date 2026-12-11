/**
 * Patient record → tab "Agenda": the patient's upcoming and past appointments (audited read),
 * each opening the agenda on it, plus "Novo agendamento" for this patient.
 */
import type { AgendaAppointmentDto } from '@jornada/shared';
import { CalendarDays, ChevronRight, Plus } from 'lucide-react';
import { Suspense, lazy, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { useTimezone } from '@/core/tenant';
import { Button, Card, DateBlock, EmptyState, ErrorState, SegmentedControl, Skeleton, useToast } from '@/core/ui';
import { staffAppointmentPath } from '../api';
import { StatusBadge } from '../components/parts';
import { usePatientRecordAppointments } from '../hooks/queries';
import { useAgendaStaffRealtime } from '../hooks/realtime';
import { whenLabel } from './AppointmentDetailPanel';

const AppointmentDialog = lazy(() => import('./AppointmentDialog').then((m) => ({ default: m.AppointmentDialog })));

export function PatientAgendaTab({ patientId }: { patientId: string }) {
  useAgendaStaffRealtime();
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const { can } = useAuth();
  const query = usePatientRecordAppointments(patientId);
  const [view, setView] = useState<'upcoming' | 'past'>('upcoming');
  const [dialogOpen, setDialogOpen] = useState(false);

  const list = query.data ? (view === 'upcoming' ? query.data.upcoming : query.data.past) : [];

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SegmentedControl
          size="md"
          aria-label={t('agenda.patientTab')}
          value={view}
          onChange={setView}
          options={[
            { value: 'upcoming', label: t('agenda.tab.upcoming'), count: query.data?.upcoming.length },
            { value: 'past', label: t('agenda.tab.past'), count: query.data?.past.length },
          ]}
        />
        {can('agenda.write') ? (
          <Button leftIcon={Plus} onClick={() => setDialogOpen(true)}>
            {t('agenda.action.new')}
          </Button>
        ) : null}
      </div>

      {query.isPending ? (
        <div className="flex flex-col gap-2.5" aria-busy="true">
          <Skeleton className="h-20 w-full rounded-card" />
          <Skeleton className="h-20 w-full rounded-card" />
        </div>
      ) : query.isError ? (
        <Card padding="none">
          <ErrorState compact title={t('agenda.tab.loadError')} error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : list.length === 0 ? (
        <Card padding="none">
          <EmptyState compact icon={CalendarDays} title={view === 'upcoming' ? t('agenda.tab.emptyUpcoming') : t('agenda.tab.emptyPast')} />
        </Card>
      ) : (
        <ul className="flex flex-col gap-2.5">
          {list.map((appointment) => (
            <li key={appointment.id}>
              <AppointmentRow appointment={appointment} />
            </li>
          ))}
        </ul>
      )}

      {dialogOpen ? (
        <Suspense fallback={null}>
          <AppointmentDialog
            open={dialogOpen}
            onOpenChange={setDialogOpen}
            defaults={{ patientId }}
            onSaved={(saved) =>
              toast.toast({
                title: t('agenda.form.created'),
                description: saved.label,
                tone: 'success',
                action: { label: t('agenda.form.view'), onClick: () => navigate(staffAppointmentPath(saved.id)) },
              })
            }
          />
        </Suspense>
      ) : null}
    </div>
  );
}

function AppointmentRow({ appointment }: { appointment: AgendaAppointmentDto }) {
  const timeZone = useTimezone();
  return (
    <Link
      to={staffAppointmentPath(appointment.id)}
      className="flex items-center gap-3.5 rounded-card border border-border bg-surface p-3.5 outline-none transition-colors hover:bg-surface-muted/60 focus-visible:ring-2 focus-visible:ring-primary"
    >
      <DateBlock date={appointment.startsAt} variant={appointment.kind === 'surgery' ? 'dark' : 'default'} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[0.9375rem] font-bold text-text">{appointment.label}</span>
        <span className="block text-sm text-text-muted">
          {[whenLabel(appointment, timeZone), appointment.professional?.shortName, appointment.location?.name].filter(Boolean).join(' · ')}
        </span>
        <StatusBadge status={appointment.status} size="sm" className="mt-1.5" />
      </span>
      <ChevronRight className="size-5 shrink-0 text-text-muted" aria-hidden="true" />
    </Link>
  );
}
