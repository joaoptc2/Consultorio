import type { TenantStatus, TenantSummaryDto } from '@jornada/shared';
import { Building2, ExternalLink, Globe, Plus, Search, Stethoscope, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { useT } from '@/core/i18n';
import { formatDate } from '@/core/lib/format';
import { Button, Card, EmptyState, ErrorState, Input, PageHeader, SegmentedControl, Skeleton, useDebouncedValue } from '@/core/ui';
import { ModuleBadges, TenantStatusBadge, tenantAppUrl } from './common';
import { NewTenantDialog } from './NewTenantDialog';
import { useTenants } from './queries';

type StatusFilter = 'all' | TenantStatus;
const STATUS_FILTERS: StatusFilter[] = ['all', 'active', 'suspended'];

function TenantCard({ tenant }: { tenant: TenantSummaryDto }) {
  const t = useT();
  const otherDomains = tenant.domains.filter((d) => d.domain !== tenant.primaryDomain);
  return (
    <Card as="article" padding="none" className="group relative flex flex-col transition-shadow focus-within:ring-2 focus-within:ring-primary hover:shadow-md">
      <div className="flex flex-1 flex-col gap-4 p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-lg font-semibold leading-tight">
              <Link to={`/plataforma/clinicas/${tenant.id}`} className="outline-none after:absolute after:inset-0 after:rounded-card">
                {tenant.name}
              </Link>
            </h2>
            <p className="mt-1 font-mono text-[0.8125rem] text-text-muted">{tenant.slug}</p>
          </div>
          <TenantStatusBadge status={tenant.status} size="sm" />
        </div>

        <div className="flex flex-col gap-1.5 text-sm">
          {tenant.primaryDomain ? (
            <span className="flex min-w-0 items-center gap-2">
              <Globe className="size-4 shrink-0 text-text-muted" aria-hidden="true" />
              <span className="truncate font-medium">{tenant.primaryDomain}</span>
              {otherDomains.length > 0 ? (
                <span className="shrink-0 text-[0.8125rem] text-text-muted">{t('platform.tenants.moreDomains', { count: otherDomains.length })}</span>
              ) : null}
            </span>
          ) : (
            <span className="flex items-center gap-2 text-text-muted">
              <Globe className="size-4 shrink-0" aria-hidden="true" />
              {t('platform.tenants.noDomain')}
            </span>
          )}
          <span className="flex flex-wrap items-center gap-x-4 gap-y-1 text-text-muted">
            <span className="inline-flex items-center gap-1.5">
              <Users className="size-4" aria-hidden="true" />
              {t.plural('platform.tenants.patients', tenant.counts.patients)}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <Stethoscope className="size-4" aria-hidden="true" />
              {t.plural('platform.tenants.staff', tenant.counts.staff)}
            </span>
          </span>
        </div>

        <ModuleBadges keys={tenant.enabledModules} />
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-border px-5 py-3 text-[0.8125rem] text-text-muted">
        <span>{t('platform.tenants.createdAt', { date: formatDate(tenant.createdAt, tenant.timezone) })}</span>
        {tenant.primaryDomain ? (
          <a
            href={tenantAppUrl(tenant.primaryDomain)}
            target="_blank"
            rel="noreferrer"
            className="relative z-10 inline-flex items-center gap-1 rounded-control font-semibold text-text hover:underline"
          >
            {t('platform.tenants.openApp')}
            <ExternalLink className="size-3.5" aria-hidden="true" />
          </a>
        ) : null}
      </div>
    </Card>
  );
}

/** `/plataforma` — clinics as cards (name, slug, domains, status, modules) + “Nova clínica”. */
export default function TenantsPage() {
  const t = useT();
  const [params, setParams] = useSearchParams();
  const status = (STATUS_FILTERS as string[]).includes(params.get('status') ?? '') ? (params.get('status') as StatusFilter) : 'all';
  const [search, setSearch] = useState(params.get('q') ?? '');
  const q = useDebouncedValue(search.trim(), 250);
  const [creating, setCreating] = useState(false);
  const query = useTenants({ q: q || undefined, status: status === 'all' ? undefined : status });
  const items = query.data?.items ?? [];
  const filtered = q !== '' || status !== 'all';

  const setStatus = (value: StatusFilter) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (value === 'all') next.delete('status');
        else next.set('status', value);
        return next;
      },
      { replace: true },
    );

  return (
    <div className="flex flex-col gap-8">
      <PageHeader
        eyebrow={t('platform.tenants.eyebrow')}
        title={t('platform.tenants.title')}
        description={t('platform.tenants.description')}
        actions={
          <Button leftIcon={Plus} onClick={() => setCreating(true)}>
            {t('platform.newTenant.action')}
          </Button>
        }
      />

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Input
          className="sm:max-w-sm sm:flex-1"
          type="search"
          leftIcon={Search}
          pill
          aria-label={t('platform.tenants.search')}
          placeholder={t('platform.tenants.searchPlaceholder')}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <SegmentedControl
          size="md"
          aria-label={t('platform.tenants.statusFilter')}
          value={status}
          onChange={setStatus}
          options={STATUS_FILTERS.map((value) => ({ value, label: t(value === 'all' ? 'platform.tenants.all' : `platform.status.${value}`) }))}
        />
      </div>

      {query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} className="rounded-card border border-border bg-surface" />
      ) : query.isPending ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-56 rounded-card" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={Building2}
          title={filtered ? t('platform.tenants.emptyFiltered') : t('platform.tenants.empty.title')}
          description={filtered ? undefined : t('platform.tenants.empty.description')}
          action={
            filtered ? undefined : (
              <Button leftIcon={Plus} onClick={() => setCreating(true)}>
                {t('platform.newTenant.action')}
              </Button>
            )
          }
          className="rounded-card border border-border bg-surface"
        />
      ) : (
        <section aria-label={t('platform.tenants.title')} className="flex flex-col gap-3">
          <p className="text-sm text-text-muted" aria-live="polite">
            {t.plural('platform.tenants.count', items.length)}
          </p>
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {items.map((tenant) => (
              <TenantCard key={tenant.id} tenant={tenant} />
            ))}
          </div>
        </section>
      )}

      <NewTenantDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}
