/**
 * Google sync chip of the agenda header (prototype 6: "Sincronizado com Google Agenda") and the
 * sheet it opens (status, linked calendars, sync now, connect my account). Hidden when the server
 * has no Google credentials.
 */
import type { AgendaGoogleOverall } from '@jornada/shared';
import { CircleAlert, Link2, RefreshCw } from 'lucide-react';
import { Link } from 'react-router';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { Sheet, buttonClasses } from '@/core/ui';
import { AGENDA_SETTINGS_PATH } from '../api';
import { useGoogleStatus } from '../hooks/queries';
import { GoogleSection } from '../settings/GoogleSection';

const chipTones: Record<Exclude<AgendaGoogleOverall, 'not_configured'>, string> = {
  synced: 'bg-success-soft text-success-ink',
  syncing: 'bg-info-soft text-info-ink',
  error: 'bg-danger-soft text-danger-ink',
  not_connected: 'border-[1.5px] border-border bg-surface text-text',
};

export function GoogleSyncChip({ onOpen, className }: { onOpen: () => void; className?: string }) {
  const t = useT();
  const status = useGoogleStatus();
  const data = status.data;
  if (!data || !data.configured || data.overall === 'not_configured') return null;
  if (data.overall === 'not_connected' && !data.canConnect) return null;
  const overall = data.overall;
  const Icon = overall === 'error' ? CircleAlert : overall === 'not_connected' ? Link2 : RefreshCw;
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        'relative inline-flex h-9 items-center gap-2 whitespace-nowrap rounded-control px-[1.125rem] text-[0.875rem] font-semibold transition-opacity hover:opacity-85',
        'after:absolute after:-inset-y-1 after:inset-x-0 after:content-[""]',
        chipTones[overall],
        className,
      )}
      aria-haspopup="dialog"
    >
      <Icon className={cn('size-4', overall === 'syncing' && 'animate-spin')} strokeWidth={2} aria-hidden="true" />
      {t(`agenda.google.chip.${overall}`)}
    </button>
  );
}

export function GoogleSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const { can } = useAuth();
  const status = useGoogleStatus(open);
  const mode = status.data?.canManage ? 'admin' : 'self';
  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={t('agenda.google.sheet.title')}
      description={t('agenda.google.sheet.description')}
      widthClassName="md:max-w-xl"
      footer={
        can('clinic.settings.manage') ? (
          <Link to={AGENDA_SETTINGS_PATH} className={buttonClasses({ variant: 'secondary' })} onClick={() => onOpenChange(false)}>
            {t('agenda.google.openSettings')}
          </Link>
        ) : undefined
      }
    >
      <div className="pt-2">{open ? <GoogleSection mode={mode} /> : null}</div>
    </Sheet>
  );
}
