/**
 * Dashboard KPI cards of the journey module (prototype 5): “Exames pendentes” (accent value) and,
 * only when the agenda module is off, “Cirurgias nos próximos 7 dias” computed from the cases (a
 * rolling window; the agenda card counts the next calendar week, Monday to Sunday — MV-5).
 */
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { useModuleEnabled } from '@/core/modules';
import { StatCard } from '@/core/ui';
import { useJourneyStats } from '../hooks/staff';

export function PendingExamsStat() {
  const t = useT();
  const { can } = useAuth();
  const allowed = can('journey.cases.read');
  const query = useJourneyStats(allowed);
  if (!allowed) return null;
  const stats = query.data;
  return (
    <StatCard
      label={t('journey.stats.pendingExams.label')}
      value={query.isError ? '—' : (stats?.pendingExams.count ?? 0)}
      hint={query.isError ? t('journey.stats.error') : t('journey.stats.pendingExams.hint', { days: stats?.pendingExams.windowDays ?? 10 })}
      tone="accent"
      loading={query.isPending}
    />
  );
}

export function SurgeriesWeekStat() {
  const t = useT();
  const { can } = useAuth();
  const agendaOn = useModuleEnabled('agenda');
  const allowed = can('journey.cases.read') && !agendaOn;
  const query = useJourneyStats(allowed);
  if (!allowed) return null;
  const stats = query.data;
  return (
    <StatCard
      label={t('journey.stats.surgeries.label')}
      value={query.isError ? '—' : (stats?.surgeriesNext7Days ?? 0)}
      hint={query.isError ? t('journey.stats.error') : t.plural('journey.stats.surgeries.today', stats?.surgeriesToday ?? 0)}
      loading={query.isPending}
    />
  );
}
