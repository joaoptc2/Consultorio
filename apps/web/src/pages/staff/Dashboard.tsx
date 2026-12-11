import { LayoutGrid, Search, UserPlus, Users } from 'lucide-react';
import { type FormEvent, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { useAuth, useCurrentUser } from '@/core/auth';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { firstName, formatLongDate, greetingPeriod } from '@/core/lib/format';
import { Slot, collectDashboardPanels, collectDashboardStats, useEnabledModules } from '@/core/modules';
import { useTimezone } from '@/core/tenant';
import { Card, EmptyState, Input, PageHeader, buttonClasses } from '@/core/ui';

/** Current time, refreshed every minute (date line and greeting stay right on a long-open tab). */
function useNow(intervalMs = 60_000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

/**
 * `/painel` — staff dashboard (prototype 5): long date + greeting in the tenant timezone, patient
 * search (→ `/painel/pacientes?q=`), the `staff.dashboard.primaryAction` slot, KPI cards
 * (modules' `dashboardStats`, 4 columns on wide screens) and panels (`dashboardPanels`: main ≈ 2/3,
 * side ≈ 1/3; side panels fill the width when no module contributes a main panel). On phones the
 * search keeps a usable width (min 12rem) and the primary action wraps below it. Without module
 * contributions it shows a friendly empty state.
 */
export default function DashboardPage() {
  const t = useT();
  const tz = useTimezone();
  const user = useCurrentUser();
  const { can } = useAuth();
  const navigate = useNavigate();
  const modules = useEnabledModules();
  const stats = useMemo(() => collectDashboardStats(modules), [modules]);
  const mainPanels = useMemo(() => collectDashboardPanels(modules, 'main'), [modules]);
  const sidePanels = useMemo(() => collectDashboardPanels(modules, 'side'), [modules]);
  const [q, setQ] = useState('');
  const now = useNow();

  const onSearch = (event: FormEvent) => {
    event.preventDefault();
    navigate(q.trim() ? `/painel/pacientes?q=${encodeURIComponent(q.trim())}` : '/painel/pacientes');
  };

  const hasPanels = mainPanels.length > 0 || sidePanels.length > 0;
  const empty = stats.length === 0 && !hasPanels;

  return (
    <div className="flex flex-col gap-7">
      <PageHeader
        size="lg"
        eyebrow={<span>{formatLongDate(now, tz)}</span>}
        title={t(`staff.greeting.${greetingPeriod(now, tz)}`, { firstName: firstName(user.name) })}
        actions={
          <>
            {can('patients.read') ? (
              <form onSubmit={onSearch} role="search" className="min-w-[12rem] flex-1 sm:w-[18.5rem] sm:flex-none">
                <Input
                  pill
                  leftIcon={Search}
                  type="search"
                  name="q"
                  placeholder={t('staff.searchPatient')}
                  aria-label={t('staff.searchPatient')}
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </form>
            ) : null}
            <Slot name="staff.dashboard.primaryAction" />
          </>
        }
      />

      {stats.length > 0 ? (
        <section aria-label={t('staff.dashboard.kpis')} className="grid grid-cols-1 gap-4 xs:grid-cols-2 xl:grid-cols-4 xl:gap-[1.125rem]">
          {stats.map(({ id, Component }) => (
            <Component key={id} />
          ))}
        </section>
      ) : null}

      {hasPanels ? (
        <div
          className={cn(
            'grid grid-cols-1 gap-6',
            mainPanels.length > 0 && sidePanels.length > 0 && 'xl:grid-cols-[minmax(0,1fr)_minmax(18rem,30%)]',
          )}
        >
          {mainPanels.length > 0 ? (
            <div className="flex min-w-0 flex-col gap-6">
              {mainPanels.map(({ id, Component }) => (
                <Component key={id} />
              ))}
            </div>
          ) : null}
          {sidePanels.length > 0 ? (
            <div
              className={cn(
                'grid min-w-0 gap-6',
                // Without main panels the side panels take the whole width (one panel = full row).
                mainPanels.length === 0 ? 'grid-cols-[repeat(auto-fit,minmax(min(100%,22rem),1fr))]' : 'content-start',
              )}
            >
              {sidePanels.map(({ id, Component }) => (
                <Component key={id} />
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {empty ? (
        <Card padding="none">
          <EmptyState
            icon={LayoutGrid}
            title={t('staff.dashboard.empty.title')}
            description={t('staff.dashboard.empty.description')}
            action={
              <div className="flex flex-wrap justify-center gap-3">
                {can('patients.read') ? (
                  <Link to="/painel/pacientes" className={buttonClasses({ variant: 'secondary' })}>
                    <Users className="size-[1.125rem]" aria-hidden="true" />
                    {t('staff.dashboard.empty.patients')}
                  </Link>
                ) : null}
                {can('staff.write') ? (
                  <Link to="/painel/equipe" className={buttonClasses({ variant: 'secondary' })}>
                    <UserPlus className="size-[1.125rem]" aria-hidden="true" />
                    {t('staff.dashboard.empty.team')}
                  </Link>
                ) : null}
              </div>
            }
          />
        </Card>
      ) : null}
    </div>
  );
}
