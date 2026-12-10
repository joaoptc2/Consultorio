import type { TenantDetailDto } from '@jornada/shared';
import { ChevronLeft, ExternalLink } from 'lucide-react';
import { Suspense, lazy } from 'react';
import { Link, NavLink, Route, Routes, useParams } from 'react-router';
import { isApiError } from '@/core/api';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { EmptyState, ErrorState, PageSpinner, Skeleton } from '@/core/ui';
import { TenantStatusBadge, tenantAppUrl } from './common';
import { TenantModulesTab } from './modules/TenantModulesTab';
import { TenantOverviewTab } from './overview/TenantOverviewTab';
import { useTenantDetail } from './queries';

// The theme editor (preview, font presets, texts list) is the heaviest platform screen.
const ThemeEditor = lazy(() => import('./appearance/ThemeEditor'));

function TenantTabs({ tenantId }: { tenantId: string }) {
  const t = useT();
  const base = `/plataforma/clinicas/${tenantId}`;
  const tabs = [
    { to: base, label: t('platform.tenant.tab.overview'), end: true },
    { to: `${base}/aparencia`, label: t('platform.tenant.tab.appearance'), end: false },
    { to: `${base}/modulos`, label: t('platform.tenant.tab.modules'), end: false },
  ];
  return (
    <nav aria-label={t('platform.tenant.sections')} className="scrollbar-none flex gap-6 overflow-x-auto border-b border-border">
      {tabs.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          end={tab.end}
          className={({ isActive }) =>
            cn(
              '-mb-px inline-flex h-11 shrink-0 items-center border-b-2 text-[0.9375rem] font-semibold transition-colors',
              isActive ? 'border-primary text-text' : 'border-transparent text-text-muted hover:text-text',
            )
          }
        >
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}

function TenantHeader({ tenant }: { tenant: TenantDetailDto }) {
  const t = useT();
  return (
    <header className="flex flex-col gap-4">
      <Link
        to="/plataforma"
        className="inline-flex w-fit items-center gap-1 rounded-control text-sm font-semibold text-text-muted hover:text-text"
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
        {t('platform.tenants.title')}
      </Link>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p className="eyebrow text-text-muted">{t('platform.tenant.eyebrow')}</p>
          <div className="mt-1 flex flex-wrap items-center gap-3">
            <h1 className="text-[1.75rem] font-bold leading-tight tracking-tight">{tenant.name}</h1>
            <TenantStatusBadge status={tenant.status} />
          </div>
          <p className="mt-1 font-mono text-[0.8125rem] text-text-muted">{tenant.slug}</p>
        </div>
        {tenant.primaryDomain ? (
          <a
            href={tenantAppUrl(tenant.primaryDomain)}
            target="_blank"
            rel="noreferrer"
            className="inline-flex h-10 w-fit items-center gap-2 rounded-control border border-border bg-surface px-4 text-sm font-semibold hover:bg-surface-muted"
          >
            {t('platform.tenants.openApp')}
            <ExternalLink className="size-4" aria-hidden="true" />
          </a>
        ) : null}
      </div>
    </header>
  );
}

/** `/plataforma/clinicas/:id/*` — tabs “Visão geral” (index), “Aparência” and “Módulos”. */
export default function TenantDetailPage() {
  const t = useT();
  const { id = '' } = useParams();
  const query = useTenantDetail(id);

  if (query.isPending) {
    return (
      <div className="flex flex-col gap-6" aria-busy="true">
        <Skeleton className="h-20 w-80 max-w-full rounded-card" />
        <Skeleton className="h-11 w-full rounded-card" />
        <Skeleton className="h-96 w-full rounded-card" />
      </div>
    );
  }
  if (query.isError) {
    if (isApiError(query.error) && (query.error.status === 404 || query.error.status === 400)) {
      return (
        <EmptyState
          title={t('platform.tenant.notFound.title')}
          description={t('platform.tenant.notFound.description')}
          action={
            <Link to="/plataforma" className="text-sm font-semibold underline">
              {t('platform.tenants.title')}
            </Link>
          }
          className="rounded-card border border-border bg-surface"
        />
      );
    }
    return <ErrorState error={query.error} onRetry={() => void query.refetch()} className="rounded-card border border-border bg-surface" />;
  }

  const tenant = query.data;
  return (
    <div className="flex flex-col gap-6">
      <TenantHeader tenant={tenant} />
      <TenantTabs tenantId={tenant.id} />
      <Suspense fallback={<PageSpinner />}>
        <Routes>
          <Route index element={<TenantOverviewTab tenant={tenant} />} />
          <Route path="aparencia" element={<ThemeEditor tenant={tenant} />} />
          <Route path="modulos" element={<TenantModulesTab tenant={tenant} />} />
          <Route
            path="*"
            element={<EmptyState title={t('platform.tenant.notFound.title')} className="rounded-card border border-border bg-surface" />}
          />
        </Routes>
      </Suspense>
    </div>
  );
}
