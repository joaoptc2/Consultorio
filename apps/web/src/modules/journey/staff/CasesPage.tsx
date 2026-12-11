/**
 * `/painel/jornada` — every followed patient: search, status filter, sort and pagination
 * (state kept in the URL). Linked from the dashboard panel (“Ver todos”).
 */
import { Search, Users } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { Card, EmptyState, ErrorState, Input, PageHeader, Pagination, Select, useDebouncedValue } from '@/core/ui';
import { type CasesQuery, useCases } from '../hooks/staff';
import { useJourneyRealtime } from '../hooks/realtime';
import { CasesTable } from './CasesTable';

const PAGE_SIZE = 20;
const STATUSES = ['active', 'all', 'evaluation', 'pre_op', 'surgery_scheduled', 'post_op', 'completed', 'cancelled'] as const;
const SORTS = ['surgery_at', 'name', 'updated_at'] as const;
type StatusFilter = (typeof STATUSES)[number];
type SortKey = (typeof SORTS)[number];

function pick<T extends string>(value: string | null, allowed: readonly T[], fallback: T): T {
  return value && (allowed as readonly string[]).includes(value) ? (value as T) : fallback;
}

export default function CasesPage() {
  const t = useT();
  const { can } = useAuth();
  if (!can('journey.cases.read')) {
    return (
      <div className="flex flex-col gap-7">
        <PageHeader eyebrow={t('journey.cases.eyebrow')} title={t('journey.cases.title')} />
        <Card padding="none">
          <EmptyState title={t('journey.forbidden.title')} description={t('journey.forbidden.description')} />
        </Card>
      </div>
    );
  }
  return <CasesPageContent />;
}

function CasesPageContent() {
  useJourneyRealtime();
  const t = useT();
  const [params, setParams] = useSearchParams();
  const status = pick<StatusFilter>(params.get('status'), STATUSES, 'active');
  const sort = pick<SortKey>(params.get('ordem'), SORTS, 'surgery_at');
  const page = Math.max(1, Number(params.get('pagina')) || 1);
  const [q, setQ] = useState(params.get('q') ?? '');
  const debouncedQ = useDebouncedValue(q.trim(), 300);

  const update = (changes: Record<string, string | null>) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(changes)) {
          if (value === null || value === '') next.delete(key);
          else next.set(key, value);
        }
        return next;
      },
      { replace: true },
    );

  useEffect(() => {
    if ((params.get('q') ?? '') !== debouncedQ) update({ q: debouncedQ || null, pagina: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the debounced text changes
  }, [debouncedQ]);

  const query: CasesQuery = { status, sort, page, pageSize: PAGE_SIZE, q: debouncedQ || undefined };
  const result = useCases(query);
  const data = result.data;
  const title = t('journey.cases.title');

  return (
    <div className="flex flex-col gap-7">
      <PageHeader eyebrow={t('journey.cases.eyebrow')} title={title} description={t('journey.cases.description')} />
      <Card as="section" padding="none" className="px-5 pb-3 pt-5 sm:px-6" aria-label={title}>
        <div className="mb-5 grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,1fr)_14rem_14rem]">
          <Input
            pill
            leftIcon={Search}
            type="search"
            placeholder={t('journey.cases.searchPlaceholder')}
            aria-label={t('journey.cases.search')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
          <Select
            aria-label={t('journey.cases.filter.status')}
            value={status}
            onChange={(e) => update({ status: e.target.value === 'active' ? null : e.target.value, pagina: null })}
            options={STATUSES.map((s) => ({ value: s, label: t(`journey.cases.filter.${s}`) }))}
          />
          <Select
            aria-label={t('journey.cases.sort.label')}
            value={sort}
            onChange={(e) => update({ ordem: e.target.value === 'surgery_at' ? null : e.target.value, pagina: null })}
            options={SORTS.map((s) => ({ value: s, label: t(`journey.cases.sort.${s}`) }))}
          />
        </div>
        {result.isError ? (
          <ErrorState compact error={result.error} onRetry={() => void result.refetch()} />
        ) : !result.isPending && data && data.items.length === 0 ? (
          <EmptyState
            compact
            icon={Users}
            title={debouncedQ ? t('journey.cases.noResults.title') : t('journey.cases.empty.title')}
            description={debouncedQ ? t('journey.cases.noResults.description', { q: debouncedQ }) : t('journey.cases.empty.description')}
          />
        ) : (
          <div className={result.isPlaceholderData ? 'opacity-60 transition-opacity' : undefined}>
            <CasesTable rows={data?.items ?? []} loading={result.isPending} skeletonRows={6} caption={title} />
          </div>
        )}
        {data ? (
          <Pagination
            className="border-t border-border pb-1 pt-3"
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            onPageChange={(p) => update({ pagina: p > 1 ? String(p) : null })}
          />
        ) : null}
      </Card>
    </div>
  );
}
