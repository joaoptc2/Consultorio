/**
 * Web module “agenda” (Agenda) — docs/MODULES.md §agenda, docs/modules/agenda.md.
 *
 * Patient: tab “Agenda” → `/agenda` (“Minha agenda”: confirm, ask to reschedule, add to the phone
 * calendar) and a Home block while an appointment waits for confirmation.
 * Team: `/painel/agenda` (week grid with professional filter, Google busy blocks, detail panel,
 * new/edit/cancel dialogs, reminders by WhatsApp link or app, reschedule requests), dashboard KPIs
 * “Cirurgias na próxima semana” / “Consultas hoje”, panel “Hoje”, the slot
 * `staff.dashboard.primaryAction` (“+ Novo agendamento”), the slot `patient.actions` (“Ver na
 * agenda” / “Novo agendamento”), patient tab “Agenda” and `/painel/configuracoes/agenda` (types,
 * locations, hours, reminders, Google privacy and the Google Calendar connection).
 * Platform: the module settings inside Plataforma → Clínica → Módulos.
 */
import { Calendar } from 'lucide-react';
import { Suspense, lazy } from 'react';
import { defineWebModule } from '@/core/modules';
import { PageSpinner, Skeleton } from '@/core/ui';
import { AGENDA_SETTINGS_PATH, PATIENT_AGENDA_PATH, PATIENT_TAB_ID, STAFF_AGENDA_PATH } from './api';
import { agendaMessages } from './i18n';
import { NextAppointmentHomeSection } from './patient/NextAppointmentHomeSection';
import { ConsultationsTodayStat, SurgeriesNextWeekStat } from './staff/DashboardStats';
import { PatientActionsSlot, PrimaryActionSlot } from './staff/slots';
import { TodayPanel } from './staff/TodayPanel';

const PatientAgendaPage = lazy(() => import('./patient/PatientAgendaPage'));
const AgendaPage = lazy(() => import('./staff/AgendaPage'));
const AgendaSettingsPage = lazy(() => import('./settings/AgendaSettingsPage'));
const LazyPatientAgendaTab = lazy(() => import('./staff/PatientAgendaTab').then((m) => ({ default: m.PatientAgendaTab })));
const LazyPlatformSettingsPanel = lazy(() => import('./settings/PlatformSettingsPanel').then((m) => ({ default: m.AgendaPlatformSettingsPanel })));

/** The patient tab renders inside the core Tabs (no route Suspense boundary around it). */
function PatientAgendaTab({ patientId }: { patientId: string }) {
  return (
    <Suspense fallback={<PageSpinner />}>
      <LazyPatientAgendaTab patientId={patientId} />
    </Suspense>
  );
}

function PlatformSettingsPanel(props: { tenantId: string; settings: unknown; onChange(v: unknown): void }) {
  return (
    <Suspense fallback={<Skeleton className="h-64 w-full" />}>
      <LazyPlatformSettingsPanel {...props} />
    </Suspense>
  );
}

export const agendaWebModule = defineWebModule({
  key: 'agenda',
  patient: {
    tabs: [{ id: 'agenda.appointments', to: PATIENT_AGENDA_PATH, label: 'agenda.nav', icon: Calendar, order: 30 }],
    routes: [{ path: PATIENT_AGENDA_PATH.slice(1), element: <PatientAgendaPage /> }],
    homeSections: [{ id: 'agenda.next', order: 30, Component: NextAppointmentHomeSection }],
  },
  staff: {
    nav: [{ id: 'agenda.calendar', to: STAFF_AGENDA_PATH, label: 'agenda.nav', icon: Calendar, order: 10, permission: 'agenda.read' }],
    routes: [{ path: STAFF_AGENDA_PATH.replace('/painel/', ''), element: <AgendaPage /> }],
    dashboardStats: [
      { id: 'agenda.surgeriesNextWeek', order: 10, Component: SurgeriesNextWeekStat },
      { id: 'agenda.consultationsToday', order: 20, Component: ConsultationsTodayStat },
    ],
    dashboardPanels: [{ id: 'agenda.today', order: 10, area: 'side', Component: TodayPanel }],
    patientTabs: [{ id: PATIENT_TAB_ID, label: 'agenda.patientTab', order: 30, Component: PatientAgendaTab }],
    settings: [
      {
        id: 'agenda.settings',
        label: 'agenda.settings.nav',
        order: 30,
        path: AGENDA_SETTINGS_PATH.replace('/painel/configuracoes/', ''),
        Component: AgendaSettingsPage,
        editsModuleSettings: true,
      },
    ],
  },
  platform: { settingsPanel: PlatformSettingsPanel },
  slots: {
    'patient.actions': PatientActionsSlot,
    'staff.dashboard.primaryAction': PrimaryActionSlot,
  },
  i18n: agendaMessages,
});

export default agendaWebModule;
