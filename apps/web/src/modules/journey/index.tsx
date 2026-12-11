/**
 * Web module “journey” (Jornada do paciente) — docs/MODULES.md §journey.
 *
 * Patient: tab “Orientações” (/orientacoes, /orientacoes/exames) and the Home block (greeting,
 * procedure hero, “Para fazer agora”, “Sua jornada”).
 * Team: KPI “Exames pendentes”, panel “Pacientes em acompanhamento”, full list /painel/jornada,
 * patient tab “Jornada”, settings /painel/configuracoes/jornada (procedures + templates) and the
 * slots `patient.summary` / `patient.header.badges` (also used by chat and agenda).
 */
import { SquareCheck } from 'lucide-react';
import { Suspense, lazy } from 'react';
import { defineWebModule } from '@/core/modules';
import { PageSpinner } from '@/core/ui';
import { PATIENT_TAB_ID } from './api';
import { journeyMessages } from './i18n';
import { JourneyHomeSection } from './patient/HomeJourney';
import { CasesPanel } from './staff/CasesPanel';
import { PendingExamsStat, SurgeriesWeekStat } from './staff/DashboardStats';
import { PatientPhaseBadgeSlot, PatientSummarySlot } from './staff/PatientSummary';

const GuidancePage = lazy(() => import('./patient/GuidancePage'));
const ExamsPage = lazy(() => import('./patient/ExamsPage'));
const CasesPage = lazy(() => import('./staff/CasesPage'));
const JourneySettingsPage = lazy(() => import('./staff/settings/JourneySettingsPage'));
const LazyPatientJourneyTab = lazy(() => import('./staff/tab/PatientJourneyTab').then((m) => ({ default: m.PatientJourneyTab })));

/** The patient tab lives inside the core Tabs (no route Suspense boundary around it). */
function PatientJourneyTab({ patientId }: { patientId: string }) {
  return (
    <Suspense fallback={<PageSpinner />}>
      <LazyPatientJourneyTab patientId={patientId} />
    </Suspense>
  );
}

export const journeyWebModule = defineWebModule({
  key: 'journey',
  patient: {
    tabs: [{ id: 'journey.guidance', to: '/orientacoes', label: 'journey.nav.patient', icon: SquareCheck, order: 10 }],
    routes: [
      { path: 'orientacoes', element: <GuidancePage /> },
      { path: 'orientacoes/exames', element: <ExamsPage /> },
    ],
    // The section renders the greeting + phase headline (h1) in every state.
    homeSections: [{ id: 'journey.home', order: 10, Component: JourneyHomeSection, greeting: true }],
  },
  staff: {
    routes: [{ path: 'jornada', element: <CasesPage /> }],
    dashboardStats: [
      { id: 'journey.surgeriesWeek', order: 10, Component: SurgeriesWeekStat },
      { id: 'journey.pendingExams', order: 30, Component: PendingExamsStat },
    ],
    dashboardPanels: [{ id: 'journey.cases', order: 10, area: 'main', Component: CasesPanel }],
    patientTabs: [{ id: PATIENT_TAB_ID, label: 'journey.patientTab', order: 10, Component: PatientJourneyTab }],
    settings: [{ id: 'journey.settings', label: 'journey.config.nav', order: 10, path: 'jornada', Component: JourneySettingsPage }],
  },
  slots: {
    'patient.summary': PatientSummarySlot,
    'patient.header.badges': PatientPhaseBadgeSlot,
  },
  i18n: journeyMessages,
});

export default journeyWebModule;
