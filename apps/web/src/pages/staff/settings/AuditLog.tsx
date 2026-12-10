import { AUDIT_ACTOR_TYPES, type AuditLogDto, MODULE_CATALOG, isModuleKey } from '@jornada/shared';
import { History, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useT } from '@/core/i18n';
import type { Translate } from '@/core/i18n';
import { dayBoundaryIso, formatDateTime } from '@/core/lib/format';
import { useEnabledModules } from '@/core/modules';
import { useTimezone } from '@/core/tenant';
import { Button, Card, DataTable, type DataTableColumn, Dialog, EmptyState, ErrorState, Input, Pagination, Select } from '@/core/ui';
import { useAuditLogs, useTeam } from '../queries';
import { SettingsSectionHeader } from './Settings';

const PAGE_SIZE = 25;
const CORE_ACTION_GROUPS = ['auth.', 'patient.', 'staff.', 'file.', 'profile.', 'clinic.', 'platform.'] as const;

interface Filters {
  action: string;
  actorType: string;
  actorId: string;
  from: string;
  to: string;
}

const EMPTY_FILTERS: Filters = { action: '', actorType: '', actorId: '', from: '', to: '' };

/** pt-BR label of an audit action (`patient.view` → “Visualizou a ficha do paciente”); raw action as fallback. */
export function auditActionLabel(t: Translate, action: string): string {
  const key = `audit.action.${action}`;
  return t.has(key) ? t(key) : action;
}

function entityLabel(t: Translate, log: AuditLogDto): string | null {
  if (!log.entity) return null;
  if (log.entity === 'module' && log.entityId && isModuleKey(log.entityId)) return MODULE_CATALOG[log.entityId].name;
  const key = `audit.entity.${log.entity}`;
  return t.has(key) ? t(key) : log.entity;
}

function actorLabel(t: Translate, log: AuditLogDto): string {
  if (log.actorName) return log.actorName;
  return t(`audit.actorType.${log.actorType}`);
}

/** `/painel/configuracoes/auditoria` — paginated, filterable audit log of the clinic (LGPD). */
export default function AuditLogPage() {
  const t = useT();
  const tz = useTimezone();
  const modules = useEnabledModules();
  const team = useTeam(true);
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<AuditLogDto | null>(null);

  const set = (key: keyof Filters, value: string) => {
    setFilters((f) => ({ ...f, [key]: value }));
    setPage(1);
  };

  const rangeError = filters.from && filters.to && filters.from > filters.to ? t('audit.filter.rangeError') : undefined;
  const query = useAuditLogs({
    page,
    pageSize: PAGE_SIZE,
    action: filters.action || undefined,
    actorType: (filters.actorType || undefined) as AuditLogDto['actorType'] | undefined,
    actorId: filters.actorId || undefined,
    from: filters.from && !rangeError ? dayBoundaryIso(filters.from, tz, 'start') : undefined,
    to: filters.to && !rangeError ? dayBoundaryIso(filters.to, tz, 'end') : undefined,
  });

  const actionOptions = useMemo(
    () => [
      ...CORE_ACTION_GROUPS.map((prefix) => ({ value: prefix, label: t(`audit.group.${prefix.slice(0, -1)}`) })),
      ...modules.map((m) => ({ value: `${m.key}.`, label: MODULE_CATALOG[m.key].name })),
    ],
    [t, modules],
  );

  const columns: DataTableColumn<AuditLogDto>[] = [
    {
      id: 'when',
      header: t('audit.column.when'),
      className: 'whitespace-nowrap text-sm',
      cell: (log) => formatDateTime(log.createdAt, tz),
    },
    {
      id: 'action',
      header: t('audit.column.action'),
      primary: true,
      cell: (log) => (
        <span className="block min-w-0">
          <span className="block font-semibold">{auditActionLabel(t, log.action)}</span>
          <span className="block font-mono text-xs text-text-muted">{log.action}</span>
        </span>
      ),
    },
    { id: 'actor', header: t('audit.column.actor'), cell: (log) => actorLabel(t, log) },
    {
      id: 'entity',
      header: t('audit.column.entity'),
      hideOnMobile: true,
      cell: (log) => {
        const label = entityLabel(t, log);
        if (!label) return <span className="text-text-muted">—</span>;
        return (
          <span className="block">
            {label}
            {log.entityId && log.entity !== 'module' ? <span className="block font-mono text-xs text-text-muted">{log.entityId.slice(0, 8)}</span> : null}
          </span>
        );
      },
    },
    { id: 'ip', header: t('audit.column.ip'), hideOnMobile: true, className: 'font-mono text-xs text-text-muted', cell: (log) => log.ip ?? '—' },
  ];

  const hasFilters = Object.values(filters).some(Boolean);
  const data = query.data;

  return (
    <section className="flex flex-col gap-6">
      <SettingsSectionHeader title={t('audit.title')} description={t('audit.description')} />

      <Card padding="lg" className="flex flex-col gap-4">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-6">
          <Select
            className="lg:col-span-2"
            label={t('audit.filter.action')}
            placeholder={t('audit.filter.all')}
            options={actionOptions}
            value={filters.action}
            onChange={(e) => set('action', e.target.value)}
          />
          <Select
            className="lg:col-span-2"
            label={t('audit.filter.actorType')}
            placeholder={t('audit.filter.all')}
            options={AUDIT_ACTOR_TYPES.map((type) => ({ value: type, label: t(`audit.actorType.${type}`) }))}
            value={filters.actorType}
            onChange={(e) => set('actorType', e.target.value)}
          />
          <Select
            className="lg:col-span-2"
            label={t('audit.filter.member')}
            placeholder={t('audit.filter.anyone')}
            options={(team.data?.items ?? []).map((m) => ({ value: m.id, label: m.name }))}
            value={filters.actorId}
            onChange={(e) => set('actorId', e.target.value)}
          />
          <Input className="lg:col-span-3" label={t('audit.filter.from')} type="date" value={filters.from} max={filters.to || undefined} onChange={(e) => set('from', e.target.value)} />
          <Input
            className="lg:col-span-3"
            label={t('audit.filter.to')}
            type="date"
            value={filters.to}
            min={filters.from || undefined}
            onChange={(e) => set('to', e.target.value)}
            error={rangeError}
          />
        </div>
        {hasFilters ? (
          <div className="flex justify-end">
            <Button
              variant="ghost"
              size="sm"
              leftIcon={X}
              onClick={() => {
                setFilters(EMPTY_FILTERS);
                setPage(1);
              }}
            >
              {t('audit.filter.clear')}
            </Button>
          </div>
        ) : null}
      </Card>

      <Card padding="none" className="px-5 pb-2 pt-4 sm:px-6">
        {query.isError && !data ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : (
          <DataTable
            columns={columns}
            rows={data?.items ?? []}
            getRowId={(log) => log.id}
            loading={query.isPending}
            caption={t('audit.title')}
            onRowClick={setSelected}
            className={query.isFetching && !query.isPending ? 'opacity-70 transition-opacity' : undefined}
            empty={<EmptyState icon={History} title={t('audit.empty.title')} description={hasFilters ? t('audit.empty.filtered') : t('audit.empty.description')} />}
          />
        )}
        {data ? <Pagination className="border-t border-border py-3" page={data.page} pageSize={data.pageSize} total={data.total} onPageChange={setPage} /> : null}
      </Card>

      <Dialog
        open={selected !== null}
        onOpenChange={(open) => (!open ? setSelected(null) : undefined)}
        title={selected ? auditActionLabel(t, selected.action) : ''}
        description={selected ? formatDateTime(selected.createdAt, tz) : undefined}
        footer={<Button onClick={() => setSelected(null)}>{t('common.close')}</Button>}
      >
        {selected ? (
          <dl className="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-4 gap-y-3 text-sm">
            <dt className="text-text-muted">{t('audit.column.actor')}</dt>
            <dd className="font-semibold">
              {actorLabel(t, selected)} <span className="font-normal text-text-muted">· {t(`audit.actorType.${selected.actorType}`)}</span>
            </dd>
            <dt className="text-text-muted">{t('audit.detail.code')}</dt>
            <dd className="font-mono text-xs">{selected.action}</dd>
            <dt className="text-text-muted">{t('audit.column.entity')}</dt>
            <dd className="break-all">
              {entityLabel(t, selected) ?? '—'}
              {selected.entityId ? <span className="block font-mono text-xs text-text-muted">{selected.entityId}</span> : null}
            </dd>
            <dt className="text-text-muted">{t('audit.column.ip')}</dt>
            <dd className="font-mono text-xs">{selected.ip ?? '—'}</dd>
            {Object.keys(selected.metadata).length > 0 ? (
              <>
                <dt className="text-text-muted">{t('audit.detail.metadata')}</dt>
                <dd>
                  <pre className="max-h-64 overflow-auto rounded-input bg-surface-muted p-3 font-mono text-xs leading-relaxed">
                    {JSON.stringify(selected.metadata, null, 2)}
                  </pre>
                </dd>
              </>
            ) : null}
          </dl>
        ) : null}
      </Dialog>
    </section>
  );
}
