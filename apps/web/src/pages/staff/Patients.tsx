import type { PatientListItemDto, UserStatus } from '@jornada/shared';
import { Plus, Search, Users } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { formatDate, formatPhone } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import {
  Avatar,
  Button,
  Card,
  DataTable,
  type DataTableColumn,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Pagination,
  SegmentedControl,
  useDebouncedValue,
} from '@/core/ui';
import { UserStatusBadge } from '../common/InviteLinkPanel';
import { NewPatientDialog } from './patients/NewPatientDialog';
import { usePatients } from './queries';

const PAGE_SIZE = 20;
type StatusFilter = 'all' | UserStatus;
const STATUS_FILTERS: StatusFilter[] = ['all', 'active', 'invited', 'disabled'];

function parseStatus(value: string | null): StatusFilter {
  return value && (STATUS_FILTERS as string[]).includes(value) ? (value as StatusFilter) : 'all';
}

/**
 * `/painel/pacientes` — patient list: debounced search (URL `?q=`), status filter (`?status=`),
 * pagination (`?page=`), “Novo paciente” (with invite) and row click → patient record.
 */
export default function PatientsPage() {
  const t = useT();
  const tz = useTimezone();
  const navigate = useNavigate();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const urlQ = params.get('q') ?? '';
  const status = parseStatus(params.get('status'));
  const page = Math.max(1, Number(params.get('page')) || 1);
  // `?novo=1&nome=&telefone=` opens “Novo paciente” prefilled (e.g. from the WhatsApp unidentified
  // numbers queue); the params are dropped from the URL once read.
  const [prefill] = useState(() =>
    params.get('novo') === '1' ? { name: params.get('nome') ?? '', phone: params.get('telefone') ?? '' } : null,
  );
  const [creating, setCreating] = useState(prefill !== null);
  useEffect(() => {
    if (!params.has('novo')) return;
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        for (const key of ['novo', 'nome', 'telefone']) next.delete(key);
        return next;
      },
      { replace: true },
    );
  }, [params, setParams]);

  // Search box: local state, debounced into the URL (keeps history clean with `replace`).
  const [search, setSearch] = useState(urlQ);
  const [syncedQ, setSyncedQ] = useState(urlQ);
  if (syncedQ !== urlQ) {
    // URL changed from outside (dashboard search, back button).
    setSyncedQ(urlQ);
    setSearch(urlQ);
  }
  const debounced = useDebouncedValue(search.trim(), 300);
  useEffect(() => {
    if (debounced === urlQ.trim()) return;
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (debounced) next.set('q', debounced);
        else next.delete('q');
        next.delete('page');
        return next;
      },
      { replace: true },
    );
    setSyncedQ(debounced);
  }, [debounced, urlQ, setParams]);

  const setFilter = (key: 'status' | 'page', value: string | null) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (value === null) next.delete(key);
      else next.set(key, value);
      if (key !== 'page') next.delete('page');
      return next;
    });

  const query = usePatients({ page, pageSize: PAGE_SIZE, q: urlQ.trim() || undefined, status: status === 'all' ? undefined : status });
  const data = query.data;

  const columns = useMemo<DataTableColumn<PatientListItemDto>[]>(
    () => [
      {
        id: 'name',
        header: t('patients.column.patient'),
        primary: true,
        cell: (p) => (
          <span className="flex min-w-0 items-center gap-3">
            <Avatar name={p.name} src={p.avatarUrl} size="sm" decorative />
            <span className="min-w-0">
              <span className="block truncate font-bold">{p.name}</span>
              <span className="block truncate text-[0.8125rem] text-text-muted md:hidden">{p.email}</span>
            </span>
          </span>
        ),
      },
      {
        id: 'contact',
        header: t('patients.column.contact'),
        hideOnMobile: true,
        cell: (p) => (
          <span className="block min-w-0">
            <span className="block truncate">{p.email}</span>
            {p.phone ? <span className="block text-[0.8125rem] text-text-muted">{formatPhone(p.phone)}</span> : null}
          </span>
        ),
      },
      { id: 'status', header: t('patients.column.status'), cell: (p) => <UserStatusBadge status={p.status} /> },
      {
        id: 'created',
        header: t('patients.column.created'),
        className: 'whitespace-nowrap text-text-muted',
        cell: (p) => formatDate(p.createdAt, tz, { day: '2-digit', month: 'short', year: 'numeric' }).replace(/ de /g, ' ').replace('.', ''),
      },
    ],
    [t, tz],
  );

  const filtersActive = urlQ.trim() !== '' || status !== 'all';

  return (
    <div className="flex flex-col gap-7">
      <PageHeader
        eyebrow={t('staff.patients.eyebrow')}
        title={t('staff.patients.title')}
        description={data ? t.plural('patients.count', data.total) : undefined}
        actions={
          can('patients.write') ? (
            <Button leftIcon={Plus} size="lg" onClick={() => setCreating(true)}>
              {t('patients.new.action')}
            </Button>
          ) : null
        }
      />

      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div role="search" className="w-full lg:max-w-sm">
          <Input
            pill
            leftIcon={Search}
            type="search"
            placeholder={t('patients.searchPlaceholder')}
            aria-label={t('patients.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <SegmentedControl
          aria-label={t('patients.filter.label')}
          size="md"
          className="w-full overflow-x-auto lg:w-auto"
          options={STATUS_FILTERS.map((value) => ({ value, label: t(`patients.filter.${value}`) }))}
          value={status}
          onChange={(value) => setFilter('status', value === 'all' ? null : value)}
        />
      </div>

      <Card padding="none" className="px-5 pb-2 pt-4 sm:px-6">
        {query.isError && !data ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <DataTable
            columns={columns}
            rows={data?.items ?? []}
            getRowId={(p) => p.id}
            loading={query.isPending}
            caption={t('staff.patients.title')}
            onRowClick={(p) => navigate(`/painel/pacientes/${p.id}`)}
            className={query.isFetching && !query.isPending ? 'opacity-70 transition-opacity' : undefined}
            empty={
              <EmptyState
                icon={filtersActive ? Search : Users}
                title={filtersActive ? t('patients.empty.filteredTitle') : t('patients.empty.title')}
                description={filtersActive ? t('patients.empty.filteredDescription') : t('patients.empty.description')}
                action={
                  !filtersActive && can('patients.write') ? (
                    <Button leftIcon={Plus} onClick={() => setCreating(true)}>
                      {t('patients.new.action')}
                    </Button>
                  ) : null
                }
              />
            }
          />
        )}
        {data ? (
          <Pagination
            className="border-t border-border py-3"
            page={data.page}
            pageSize={data.pageSize}
            total={data.total}
            onPageChange={(next) => setFilter('page', next > 1 ? String(next) : null)}
          />
        ) : null}
      </Card>

      {can('patients.write') ? <NewPatientDialog open={creating} onOpenChange={setCreating} initial={prefill ?? undefined} /> : null}
    </div>
  );
}
