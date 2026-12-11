/**
 * Slot contributions of the agenda:
 * - `staff.dashboard.primaryAction`: "+ Novo agendamento" (opens the dialog in place);
 * - `patient.actions`: "Ver na agenda" (next appointment) or "Novo agendamento" for the patient.
 * The dialog code is loaded only when opened.
 */
import type { AgendaAppointmentDto } from '@jornada/shared';
import { CalendarDays, CalendarPlus, Plus } from 'lucide-react';
import { Suspense, lazy, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { Skeleton, useToast } from '@/core/ui';
import { STAFF_AGENDA_PATH, staffAppointmentPath } from '../api';
import { panelButtonClasses, primaryActionClasses } from '../components/parts';
import { usePatientNextAppointment } from '../hooks/queries';

const AppointmentDialog = lazy(() => import('./AppointmentDialog').then((m) => ({ default: m.AppointmentDialog })));

/** Dialog + success toast with "Ver na agenda" (outside the agenda page). */
function LazyNewAppointmentDialog({ open, onOpenChange, patientId }: { open: boolean; onOpenChange: (open: boolean) => void; patientId?: string }) {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const [loaded, setLoaded] = useState(open);
  if (open && !loaded) setLoaded(true);
  if (!loaded) return null;
  return (
    <Suspense fallback={null}>
      <AppointmentDialog
        open={open}
        onOpenChange={onOpenChange}
        defaults={{ patientId: patientId ?? null }}
        onSaved={(saved: AgendaAppointmentDto) =>
          toast.toast({
            title: t('agenda.form.created'),
            description: saved.label,
            tone: 'success',
            action: { label: t('agenda.form.view'), onClick: () => navigate(staffAppointmentPath(saved.id)) },
          })
        }
      />
    </Suspense>
  );
}

export function PrimaryActionSlot() {
  const t = useT();
  const { can } = useAuth();
  const [open, setOpen] = useState(false);
  if (!can('agenda.write')) return null;
  return (
    <>
      <button type="button" className={primaryActionClasses} onClick={() => setOpen(true)}>
        <Plus className="size-[1.125rem]" strokeWidth={2.25} aria-hidden="true" />
        {t('agenda.staff.new')}
      </button>
      <LazyNewAppointmentDialog open={open} onOpenChange={setOpen} />
    </>
  );
}

export function PatientActionsSlot({ patientId }: { patientId: string }) {
  const { can } = useAuth();
  const { pathname } = useLocation();
  // The agenda's own detail panel renders this slot for chat's "Abrir conversa" only.
  if (!patientId || !can('agenda.read') || pathname.startsWith(STAFF_AGENDA_PATH)) return null;
  return <PatientActions patientId={patientId} />;
}

function PatientActions({ patientId }: { patientId: string }) {
  const t = useT();
  const { can } = useAuth();
  const next = usePatientNextAppointment(patientId);
  const [open, setOpen] = useState(false);

  if (next.isPending) return <Skeleton className="h-11 w-full rounded-control" />;
  if (next.data) {
    return (
      <Link to={staffAppointmentPath(next.data.id)} className={panelButtonClasses}>
        <CalendarDays className="size-[1.125rem]" strokeWidth={1.75} aria-hidden="true" />
        {t('agenda.action.view')}
      </Link>
    );
  }
  if (!can('agenda.write')) return null;
  return (
    <>
      <button type="button" className={panelButtonClasses} onClick={() => setOpen(true)}>
        <CalendarPlus className="size-[1.125rem]" strokeWidth={1.75} aria-hidden="true" />
        {t('agenda.action.new')}
      </button>
      <LazyNewAppointmentDialog open={open} onOpenChange={setOpen} patientId={patientId} />
    </>
  );
}
