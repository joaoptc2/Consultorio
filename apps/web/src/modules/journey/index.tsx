/**
 * Module "journey" — STUB. Replaced by the journey module agent (see docs/MODULES.md).
 * Shows how a module plugs into the core: patient tab + route, a Home section, a dashboard KPI
 * and a staff patient tab.
 */
import { SquareCheck } from 'lucide-react';
import { useCurrentUser } from '@/core/auth';
import { useT } from '@/core/i18n';
import { firstName } from '@/core/lib/format';
import { ModulePlaceholder, defineWebModule } from '@/core/modules';
import { StatCard } from '@/core/ui';

function HomeGreetingStub() {
  const t = useT();
  const user = useCurrentUser();
  return (
    <div>
      <p className="text-[0.9375rem] text-text-muted">{t('journey.home.greeting', { firstName: firstName(user.name) })}</p>
      <h1 className="mt-1 font-heading text-[1.625rem] font-normal leading-[1.15] tracking-[-0.01em]">
        {t('journey.home.titleStart')} <strong className="font-bold">{t('journey.home.titleEmphasis')}</strong>
      </h1>
    </div>
  );
}

function PendingExamsStatStub() {
  const t = useT();
  return <StatCard label={t('journey.stats.pendingExams')} value="—" hint={t('journey.stub.hint')} tone="accent" />;
}

function PatientJourneyTabStub() {
  const t = useT();
  return <p className="text-sm text-text-muted">{t('journey.stub.hint')}</p>;
}

export const journeyWebModule = defineWebModule({
  key: 'journey',
  patient: {
    tabs: [{ id: 'journey.guidance', to: '/orientacoes', label: 'journey.nav.patient', icon: SquareCheck, order: 10 }],
    routes: [{ path: 'orientacoes', element: <ModulePlaceholder eyebrow="journey.stub.eyebrow" title="journey.nav.patient" /> }],
    homeSections: [{ id: 'journey.greeting', order: 10, Component: HomeGreetingStub }],
  },
  staff: {
    dashboardStats: [{ id: 'journey.pendingExams', order: 30, Component: PendingExamsStatStub }],
    patientTabs: [{ id: 'journey.case', label: 'journey.patientTab', order: 10, Component: PatientJourneyTabStub }],
  },
  i18n: {
    'journey.nav.patient': 'Orientações',
    'journey.patientTab': 'Jornada',
    'journey.home.greeting': 'Olá, {firstName}',
    'journey.home.titleStart': 'Sua jornada',
    'journey.home.titleEmphasis': 'começa aqui.',
    'journey.stats.pendingExams': 'Exames pendentes',
    'journey.stub.eyebrow': 'Módulo Jornada',
    'journey.stub.hint': 'Módulo em desenvolvimento.',
  },
});

export default journeyWebModule;
