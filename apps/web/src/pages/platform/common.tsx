import { MODULE_CATALOG, type ModuleKey, type TenantStatus } from '@jornada/shared';
import { useT } from '@/core/i18n';
import { Badge } from '@/core/ui';

/** IANA timezones offered in the clinic forms (Brazil first, then a few common abroad). */
export const TIMEZONES: { value: string; label: string }[] = [
  { value: 'America/Sao_Paulo', label: 'Brasília / São Paulo (UTC−3)' },
  { value: 'America/Bahia', label: 'Salvador (UTC−3)' },
  { value: 'America/Fortaleza', label: 'Fortaleza (UTC−3)' },
  { value: 'America/Recife', label: 'Recife (UTC−3)' },
  { value: 'America/Maceio', label: 'Maceió (UTC−3)' },
  { value: 'America/Belem', label: 'Belém (UTC−3)' },
  { value: 'America/Araguaina', label: 'Palmas / Araguaína (UTC−3)' },
  { value: 'America/Santarem', label: 'Santarém (UTC−3)' },
  { value: 'America/Cuiaba', label: 'Cuiabá (UTC−4)' },
  { value: 'America/Campo_Grande', label: 'Campo Grande (UTC−4)' },
  { value: 'America/Manaus', label: 'Manaus (UTC−4)' },
  { value: 'America/Porto_Velho', label: 'Porto Velho (UTC−4)' },
  { value: 'America/Boa_Vista', label: 'Boa Vista (UTC−4)' },
  { value: 'America/Rio_Branco', label: 'Rio Branco (UTC−5)' },
  { value: 'America/Noronha', label: 'Fernando de Noronha (UTC−2)' },
  { value: 'Europe/Lisbon', label: 'Lisboa' },
  { value: 'America/New_York', label: 'Nova York' },
  { value: 'UTC', label: 'UTC' },
];

/** Options for a timezone `<Select>`, keeping an unknown current value selectable. */
export function timezoneOptions(current?: string): { value: string; label: string }[] {
  if (!current || TIMEZONES.some((tz) => tz.value === current)) return TIMEZONES;
  return [{ value: current, label: current }, ...TIMEZONES];
}

/**
 * Link to open a clinic's app from the platform panel. Keeps the current port in development
 * (`http://aurora.localhost:5173`); in production clinics are served on 443.
 */
export function tenantAppUrl(domain: string): string {
  const { protocol, port } = window.location;
  const isLocal = domain === 'localhost' || domain.endsWith('.localhost');
  return `${isLocal ? protocol : 'https:'}//${domain}${isLocal && port ? `:${port}` : ''}`;
}

export function TenantStatusBadge({ status, size = 'md' }: { status: TenantStatus; size?: 'sm' | 'md' }) {
  const t = useT();
  return (
    <Badge tone={status === 'active' ? 'success' : 'danger'} size={size}>
      {t(`platform.status.${status}`)}
    </Badge>
  );
}

export function ModuleBadges({ keys, size = 'sm' }: { keys: readonly ModuleKey[]; size?: 'sm' | 'md' }) {
  const t = useT();
  if (keys.length === 0) return <span className="text-[0.8125rem] text-text-muted">{t('platform.tenants.noModules')}</span>;
  return (
    <span className="flex flex-wrap gap-1.5">
      {keys.map((key) => (
        <Badge key={key} tone="neutral" size={size}>
          {MODULE_CATALOG[key]?.name ?? key}
        </Badge>
      ))}
    </span>
  );
}
