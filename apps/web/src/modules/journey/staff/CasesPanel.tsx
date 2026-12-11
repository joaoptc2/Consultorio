/**
 * Dashboard panel “Pacientes em acompanhamento” (main area): active cases by surgery date.
 * Shows the first rows; “Ver todos” opens `/painel/jornada` with search and filters.
 */
import { ArrowRight, Users } from 'lucide-react';
import { Link } from 'react-router';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { Card, EmptyState, ErrorState, buttonClasses } from '@/core/ui';
import { STAFF_CASES_PATH } from '../api';
import { useCases } from '../hooks/staff';
import { useJourneyRealtime } from '../hooks/realtime';
import { CasesTable } from './CasesTable';

const PANEL_ROWS = 8;

export function CasesPanel() {
  const { can } = useAuth();
  if (!can('journey.cases.read')) return null;
  return <CasesPanelContent />;
}

function CasesPanelContent() {
  useJourneyRealtime();
  const t = useT();
  const { can } = useAuth();
  const query = useCases({ status: 'active', sort: 'surgery_at', page: 1, pageSize: PANEL_ROWS });
  const data = query.data;
  const title = t('journey.cases.title');

  return (
    <Card as="section" padding="none" className="px-5 pb-3 pt-6 sm:px-6 sm:pt-[1.625rem]" aria-labelledby="journey-cases-title">
      <div className="mb-5 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="journey-cases-title" className="font-heading text-[1.125rem] font-bold leading-tight">
          {title}
        </h2>
        <p className="text-[0.875rem] text-text-muted">{t('journey.cases.sortedBySurgery')}</p>
      </div>
      {query.isError ? (
        <ErrorState compact error={query.error} onRetry={() => void query.refetch()} />
      ) : !query.isPending && data && data.items.length === 0 ? (
        <EmptyState
          compact
          icon={Users}
          title={t('journey.cases.empty.title')}
          description={t('journey.cases.empty.description')}
          action={
            can('patients.read') ? (
              <Link to="/painel/pacientes" className={buttonClasses({ variant: 'secondary', size: 'sm' })}>
                {t('journey.cases.empty.action')}
              </Link>
            ) : null
          }
        />
      ) : (
        <CasesTable rows={data?.items ?? []} loading={query.isPending} caption={title} />
      )}
      {data && data.total > data.items.length ? (
        <div className="flex justify-end border-t border-border pt-3">
          <Link to={STAFF_CASES_PATH} className={buttonClasses({ variant: 'ghost', size: 'sm' })}>
            {t('journey.cases.viewAll', { total: data.total })}
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
      ) : null}
    </Card>
  );
}
