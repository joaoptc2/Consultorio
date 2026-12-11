/**
 * Patient record tab “Jornada” (`journey.case`): the active journey (or the latest one) with its
 * overview, exams, stages and guidance; history selector; create a journey from a procedure and
 * template. Edits need `journey.cases.manage`, exam decisions `journey.exams.review`.
 */
import type { JourneyCaseSummaryDto } from '@jornada/shared';
import { Plus, Route } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { formatDayMonth } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import { Button, Card, EmptyState, ErrorState, Select, Skeleton } from '@/core/ui';
import { useCaseDetail, usePatientCases } from '../../hooks/staff';
import { useJourneyRealtime } from '../../hooks/realtime';
import { CaseExams } from './CaseExams';
import { CaseFormSheet } from './CaseFormSheet';
import { CaseOverview } from './CaseOverview';
import { CaseStages } from './CaseStages';
import { CaseTasks } from './CaseTasks';
import { useCaseActions } from './useCaseActions';

function TabSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true">
      <Card padding="lg">
        <Skeleton className="h-3 w-28" />
        <Skeleton className="mt-3 h-6 w-64" />
        <Skeleton className="mt-3 h-6 w-40 rounded-full" />
        <div className="mt-6 grid gap-4 sm:grid-cols-2">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i}>
              <Skeleton className="h-3 w-20" />
              <Skeleton className="mt-2 h-4 w-40" />
            </div>
          ))}
        </div>
      </Card>
      <Card padding="lg">
        <Skeleton className="h-5 w-32" />
        {Array.from({ length: 3 }, (_, i) => (
          <div key={i} className="mt-4 flex items-center gap-3">
            <Skeleton className="size-10 rounded-[min(0.75rem,var(--jr-radius-input))]" />
            <div className="flex-1">
              <Skeleton className="h-4 w-48" />
              <Skeleton className="mt-2 h-3 w-24" />
            </div>
          </div>
        ))}
      </Card>
    </div>
  );
}

function caseOptionLabel(item: JourneyCaseSummaryDto, timeZone: string, t: ReturnType<typeof useT>): string {
  const when = item.surgeryAt ? formatDayMonth(item.surgeryAt, timeZone) : t('journey.toBeDefined');
  return t('journey.tab.caseOption', { procedure: item.procedureName, phase: item.phase.label, date: when });
}

function CaseView({ caseId, canManage, canReview }: { caseId: string; canManage: boolean; canReview: boolean }) {
  const detail = useCaseDetail(caseId);
  const actions = useCaseActions(caseId);
  if (detail.isPending) return <TabSkeleton />;
  if (detail.isError) {
    return (
      <Card padding="lg">
        <ErrorState compact error={detail.error} onRetry={() => void detail.refetch()} />
      </Card>
    );
  }
  const data = detail.data;
  return (
    <div className="flex flex-col gap-6">
      <CaseOverview detail={data} actions={actions} canManage={canManage} />
      <CaseExams detail={data} actions={actions} canManage={canManage} canReview={canReview} />
      <CaseTasks detail={data} actions={actions} canManage={canManage} />
      <CaseStages detail={data} actions={actions} canManage={canManage} />
    </div>
  );
}

export function PatientJourneyTab({ patientId }: { patientId: string }) {
  const t = useT();
  const tz = useTimezone();
  const { can } = useAuth();
  useJourneyRealtime();
  const canRead = can('journey.cases.read');
  const canManage = can('journey.cases.manage');
  const canReview = can('journey.exams.review');
  const cases = usePatientCases(canRead ? patientId : '');
  const [selected, setSelected] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const items = useMemo(() => cases.data?.items ?? [], [cases.data]);
  const currentId = cases.data?.currentCaseId ?? null;

  // Keep the selection valid (a case may be deleted elsewhere); default: active case, else newest.
  useEffect(() => {
    if (selected && !items.some((c) => c.id === selected)) setSelected(null);
  }, [items, selected]);
  const caseId = selected ?? currentId ?? items[0]?.id ?? null;

  if (!canRead) {
    return <EmptyState compact title={t('journey.forbidden.title')} description={t('journey.forbidden.description')} />;
  }
  if (cases.isPending) return <TabSkeleton />;
  if (cases.isError) {
    return (
      <Card padding="lg">
        <ErrorState compact error={cases.error} onRetry={() => void cases.refetch()} />
      </Card>
    );
  }

  const createButton =
    canManage && !currentId ? (
      <Button leftIcon={Plus} onClick={() => setCreating(true)}>
        {t('journey.tab.create')}
      </Button>
    ) : null;

  return (
    <div className="flex flex-col gap-6">
      {items.length === 0 ? (
        <Card padding="lg">
          <EmptyState icon={Route} title={t('journey.tab.empty.title')} description={t('journey.tab.empty.description')} action={createButton ?? undefined} />
        </Card>
      ) : (
        <>
          {items.length > 1 || createButton ? (
            <div className="flex flex-wrap items-end justify-between gap-3">
              {items.length > 1 ? (
                <Select
                  label={t('journey.tab.history')}
                  value={caseId ?? ''}
                  onChange={(e) => setSelected(e.target.value)}
                  options={items.map((item) => ({
                    value: item.id,
                    label: item.active ? `${caseOptionLabel(item, tz, t)} · ${t('journey.tab.current')}` : caseOptionLabel(item, tz, t),
                  }))}
                  className="min-w-0 flex-1 sm:max-w-md"
                />
              ) : (
                <span />
              )}
              {createButton}
            </div>
          ) : null}
          {caseId ? <CaseView key={caseId} caseId={caseId} canManage={canManage} canReview={canReview} /> : null}
        </>
      )}
      {creating ? (
        <CaseFormSheet
          mode="create"
          patientId={patientId}
          onClose={() => setCreating(false)}
          onCreated={(id) => {
            setCreating(false);
            setSelected(id);
          }}
        />
      ) : null}
    </div>
  );
}
