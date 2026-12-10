import { MODULE_CATALOG } from '@jornada/shared';
import { Globe, Palette } from 'lucide-react';
import type { ReactNode } from 'react';
import { useT } from '@/core/i18n';
import { formatDate, formatTime } from '@/core/lib/format';
import { useEnabledModules } from '@/core/modules';
import { Badge, Card, CardHeader, ErrorState, Notice, Skeleton } from '@/core/ui';
import { useClinicInfo } from '../queries';
import { SettingsSectionHeader } from './Settings';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-1 gap-1 py-3.5 sm:grid-cols-[12rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-sm text-text-muted">{label}</dt>
      <dd className="min-w-0 text-[0.9375rem] font-semibold">{children}</dd>
    </div>
  );
}

/** `/painel/configuracoes` — read-only clinic identity (name, addresses, timezone) + enabled modules. */
export default function ClinicSettingsPage() {
  const t = useT();
  const query = useClinicInfo();
  const modules = useEnabledModules();
  const clinic = query.data;

  return (
    <section className="flex flex-col gap-6">
      <SettingsSectionHeader title={t('settings.clinic.title')} description={t('settings.clinic.description')} />

      <Card padding="lg">
        <CardHeader title={t('settings.clinic.identity')} />
        {query.isError ? (
          <ErrorState compact error={query.error} onRetry={() => void query.refetch()} />
        ) : !clinic ? (
          <div className="flex flex-col gap-4 py-2" aria-busy="true">
            <Skeleton className="h-5 w-64" />
            <Skeleton className="h-5 w-48" />
            <Skeleton className="h-5 w-56" />
          </div>
        ) : (
          <dl className="divide-y divide-border">
            <Row label={t('settings.clinic.name')}>{clinic.name}</Row>
            <Row label={t('settings.clinic.addresses')}>
              <ul className="flex flex-col gap-1.5">
                {clinic.domains.map((d) => (
                  <li key={d.domain} className="flex flex-wrap items-center gap-2">
                    <Globe className="size-4 shrink-0 text-text-muted" aria-hidden="true" />
                    <span className="break-all font-mono text-sm">{d.domain}</span>
                    {d.isPrimary ? (
                      <Badge tone="dark" size="sm">
                        {t('settings.clinic.primary')}
                      </Badge>
                    ) : null}
                  </li>
                ))}
              </ul>
            </Row>
            <Row label={t('settings.clinic.timezone')}>
              {clinic.timezone}
              <span className="ml-2 font-normal text-text-muted">{t('settings.clinic.localTime', { time: formatTime(new Date(), clinic.timezone) })}</span>
            </Row>
            <Row label={t('settings.clinic.since')}>{formatDate(clinic.createdAt, clinic.timezone, { dateStyle: 'long' })}</Row>
            <Row label={t('settings.clinic.modules')}>
              {modules.length === 0 ? (
                <span className="font-normal text-text-muted">{t('settings.clinic.noModules')}</span>
              ) : (
                <span className="flex flex-wrap gap-2">
                  {modules.map((m) => (
                    <Badge key={m.key} tone="neutral">
                      {MODULE_CATALOG[m.key].name}
                    </Badge>
                  ))}
                </span>
              )}
            </Row>
          </dl>
        )}
      </Card>

      <Notice tone="info" icon={Palette} title={t('settings.clinic.appearanceTitle')}>
        {t('settings.clinic.appearanceDescription')}
      </Notice>
    </section>
  );
}
