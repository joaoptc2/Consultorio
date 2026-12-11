/**
 * Dashboard KPIs of the agenda (prototype 5): "Cirurgias na próxima semana" (split per
 * professional) and "Consultas hoje" (awaiting confirmation). Both open the agenda.
 */
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { useTimezone } from '@/core/tenant';
import { StatCard } from '@/core/ui';
import { STAFF_AGENDA_PATH, staffWeekPath } from '../api';
import { useAgendaStats } from '../hooks/queries';
import { useAgendaStaffRealtime } from '../hooks/realtime';
import { consultationsHint, surgeriesByProfessionalHint } from '../lib/format';
import { dayKeyOf } from '../lib/time';

function StatLink({ to, title, children }: { to: string; title: string; children: ReactNode }) {
  return (
    <Link
      to={to}
      title={title}
      className="block rounded-card outline-none transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg [&>div]:h-full"
    >
      {children}
    </Link>
  );
}

export function SurgeriesNextWeekStat() {
  const { can } = useAuth();
  if (!can('agenda.read')) return null;
  return <SurgeriesNextWeekContent />;
}

function SurgeriesNextWeekContent() {
  useAgendaStaffRealtime();
  const t = useT();
  const timeZone = useTimezone();
  const query = useAgendaStats();
  const data = query.data?.surgeriesNextWeek;
  return (
    <StatLink to={data ? staffWeekPath(dayKeyOf(data.from, timeZone)) : STAFF_AGENDA_PATH} title={t('agenda.stats.open')}>
      <StatCard
        label={t('agenda.stats.surgeries.label')}
        value={data ? data.total : '—'}
        hint={data ? surgeriesByProfessionalHint(t, data) : query.isError ? t('agenda.stats.error') : undefined}
        loading={query.isPending}
      />
    </StatLink>
  );
}

export function ConsultationsTodayStat() {
  const { can } = useAuth();
  if (!can('agenda.read')) return null;
  return <ConsultationsTodayContent />;
}

function ConsultationsTodayContent() {
  const t = useT();
  const query = useAgendaStats();
  const data = query.data?.consultationsToday;
  return (
    <StatLink to={STAFF_AGENDA_PATH} title={t('agenda.stats.open')}>
      <StatCard
        label={t('agenda.stats.consultations.label')}
        value={data ? data.total : '—'}
        hint={data ? consultationsHint(t, data) : query.isError ? t('agenda.stats.error') : undefined}
        loading={query.isPending}
      />
    </StatLink>
  );
}
