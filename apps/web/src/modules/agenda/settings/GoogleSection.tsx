/**
 * Google Calendar management shared by the settings page (admin: every professional) and the
 * Google sheet of the agenda page (a professional: only their own calendar): sync status, sync
 * now, connected accounts (connect / disconnect) and the professional → calendar mapping.
 * Shows "Google Agenda não configurado" when the server has no Google credentials.
 */
import type { AgendaGoogleConnectionDto, AgendaGoogleLinkDto, AgendaGoogleOverall, AgendaGoogleStatusDto, AgendaProfessionalDto } from '@jornada/shared';
import { CalendarSync, Link2Off, LogIn, RefreshCw } from 'lucide-react';
import { useMemo, useState } from 'react';
import { errorMessage } from '@/core/api';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { formatRelative } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import { Badge, type BadgeTone, Button, Checkbox, ConfirmDialog, ErrorState, Notice, Select, Skeleton, useToast } from '@/core/ui';
import {
  useDisconnectGoogle,
  useGoogleCalendarsFor,
  useGoogleConnect,
  useGoogleStatus,
  useGoogleSyncNow,
  useProfessionals,
  useSaveGoogleLinks,
} from '../hooks/queries';

export const OVERALL_TONES: Record<AgendaGoogleOverall, BadgeTone> = {
  synced: 'success',
  syncing: 'info',
  error: 'danger',
  not_connected: 'neutral',
  not_configured: 'neutral',
};

const CONNECTION_TONES: Record<AgendaGoogleConnectionDto['status'], BadgeTone> = { active: 'success', revoked: 'warning', error: 'danger' };
const LINK_TONES: Record<AgendaGoogleLinkDto['state'], BadgeTone> = { ok: 'success', pending: 'neutral', error: 'danger' };

/** Starts the OAuth flow (same tab). Only https URLs are followed. */
export function useStartGoogleConnect() {
  const t = useT();
  const toast = useToast();
  const connect = useGoogleConnect();
  return {
    pending: connect.isPending,
    start: () =>
      connect.mutate(undefined, {
        onSuccess: ({ url }) => {
          try {
            if (new URL(url).protocol !== 'https:') throw new Error('insecure');
            window.location.assign(url);
          } catch {
            toast.error(t('agenda.google.connectError'));
          }
        },
        onError: (error) => toast.error(t('agenda.google.connectError'), errorMessage(error)),
      }),
  };
}

const SEP = '::';

interface RowState {
  value: string; // `${connectionId}::${calendarId}` or ''
  importExternal: boolean;
}

export function GoogleSection({ mode }: { mode: 'admin' | 'self' }) {
  const t = useT();
  const status = useGoogleStatus();
  if (status.isPending) {
    return (
      <div className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-5 w-48" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    );
  }
  if (status.isError) return <ErrorState compact error={status.error} onRetry={() => void status.refetch()} />;
  if (!status.data.configured) {
    return (
      <Notice tone="neutral" title={t('agenda.settings.google.notConfigured')}>
        {t('agenda.settings.google.notConfiguredHint')}
      </Notice>
    );
  }
  return <GoogleSectionContent status={status.data} mode={mode} />;
}

function GoogleSectionContent({ status, mode }: { status: AgendaGoogleStatusDto; mode: 'admin' | 'self' }) {
  const t = useT();
  const timeZone = useTimezone();
  const toast = useToast();
  const { user } = useAuth();
  const professionalsQuery = useProfessionals();
  const syncNow = useGoogleSyncNow();
  const disconnect = useDisconnectGoogle();
  const saveLinks = useSaveGoogleLinks();
  const connect = useStartGoogleConnect();
  const [disconnecting, setDisconnecting] = useState<AgendaGoogleConnectionDto | null>(null);

  const manageable = status.connections.filter((c) => c.canManage && c.status !== 'revoked');
  const calendarQueries = useGoogleCalendarsFor(manageable.map((c) => c.id));
  const ownConnection = status.connections.find((c) => c.owner?.id === user?.id && c.status !== 'revoked');
  const ownLink = status.links.find((l) => l.professional.id === user?.id);

  const professionals: AgendaProfessionalDto[] = useMemo(() => {
    const list = professionalsQuery.data?.items ?? [];
    return mode === 'admin' ? list : list.filter((p) => p.id === user?.id);
  }, [professionalsQuery.data, mode, user?.id]);

  const initialRows = useMemo(() => {
    const rows: Record<string, RowState> = {};
    for (const p of professionals) {
      const link = status.links.find((l) => l.professional.id === p.id);
      rows[p.id] = { value: link ? `${link.connectionId}${SEP}${link.calendarId}` : '', importExternal: link?.importExternal ?? true };
    }
    return rows;
  }, [professionals, status.links]);
  const [edits, setEdits] = useState<Record<string, RowState>>({});
  const rows = { ...initialRows, ...edits };
  const dirtyIds = Object.keys(edits).filter(
    (id) => initialRows[id] && (edits[id]!.value !== initialRows[id]!.value || edits[id]!.importExternal !== initialRows[id]!.importExternal),
  );

  // Calendar options (grouped by account when there are several).
  const calendarOptions = useMemo(() => {
    const options: { value: string; label: string }[] = [];
    manageable.forEach((connection, index) => {
      const items = calendarQueries[index]?.data?.items ?? [];
      for (const calendar of items) {
        const name = calendar.primary ? t('agenda.settings.google.calendarPrimary', { name: calendar.name }) : calendar.name;
        options.push({
          value: `${connection.id}${SEP}${calendar.id}`,
          label: manageable.length > 1 && connection.googleEmail ? `${name} · ${connection.googleEmail}` : name,
        });
      }
    });
    return options;
  }, [manageable, calendarQueries, t]);
  const calendarNames = useMemo(() => {
    const map = new Map<string, string>();
    manageable.forEach((connection, index) => {
      for (const calendar of calendarQueries[index]?.data?.items ?? []) map.set(`${connection.id}${SEP}${calendar.id}`, calendar.name);
    });
    return map;
  }, [manageable, calendarQueries]);

  const save = () => {
    const links = dirtyIds.map((professionalId) => {
      const row = rows[professionalId]!;
      if (!row.value) return { professionalId, calendarId: null };
      const [connectionId, ...rest] = row.value.split(SEP);
      const calendarId = rest.join(SEP);
      return { professionalId, connectionId, calendarId, calendarName: calendarNames.get(row.value) ?? null, importExternal: row.importExternal };
    });
    if (links.length === 0) return;
    saveLinks.mutate(
      { links },
      {
        onSuccess: () => {
          setEdits({});
          toast.success(t('agenda.settings.google.linksSaved'));
        },
        onError: (error) => toast.error(t('agenda.settings.google.linksError'), errorMessage(error)),
      },
    );
  };

  const runSync = () =>
    syncNow.mutate(undefined, {
      onSuccess: (result) => toast.success(t('agenda.google.syncQueued'), t('agenda.google.syncQueuedDetail', { pulls: result.queuedPulls, pushes: result.queuedPushes })),
      onError: (error) => toast.error(t('agenda.google.syncError'), errorMessage(error)),
    });

  const canSync = status.canManage ? status.links.length > 0 : Boolean(ownLink);
  const showConnect = status.canConnect && (mode === 'admin' || !ownConnection);

  return (
    <div className="flex flex-col gap-6">
      {/* Overall status */}
      <div className="flex flex-col gap-3 rounded-input bg-surface-muted px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <Badge tone={OVERALL_TONES[status.overall]}>{t(`agenda.settings.google.overall.${status.overall}`)}</Badge>
          <p className="mt-1.5 text-sm text-text-muted">
            {status.lastSyncAt ? t('agenda.google.lastSync', { when: formatRelative(status.lastSyncAt, timeZone) }) : t('agenda.google.neverSynced')}
            {status.pendingCount > 0 ? ` · ${t.plural('agenda.google.pending', status.pendingCount)}` : ''}
            {status.errorCount > 0 ? ` · ${t.plural('agenda.google.errors', status.errorCount)}` : ''}
          </p>
          {!status.webhookEnabled && status.links.length > 0 ? <p className="mt-1 text-[0.8125rem] text-text-muted">{t('agenda.google.webhookOff')}</p> : null}
        </div>
        {canSync ? (
          <Button variant="secondary" size="sm" leftIcon={RefreshCw} loading={syncNow.isPending} onClick={runSync} className="shrink-0">
            {t('agenda.google.syncNow')}
          </Button>
        ) : null}
      </div>

      {/* Connected accounts */}
      <section aria-labelledby="agenda-google-connections" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 id="agenda-google-connections" className="font-heading text-[0.9375rem] font-bold text-text">
            {t('agenda.settings.google.connections')}
          </h3>
          {showConnect ? (
            <Button size="sm" leftIcon={LogIn} loading={connect.pending} onClick={connect.start}>
              {mode === 'self' ? t('agenda.google.connectMine') : t('agenda.google.connect')}
            </Button>
          ) : null}
        </div>
        {status.connections.length === 0 ? (
          <p className="text-sm text-text-muted">{t('agenda.settings.google.noConnections')}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-border rounded-input border border-border">
            {status.connections.map((connection) => (
              <li key={connection.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-[0.9375rem] font-semibold text-text">{connection.googleEmail ?? '—'}</p>
                  <p className="text-[0.8125rem] text-text-muted">
                    {connection.owner ? t('agenda.settings.google.connectedBy', { name: connection.owner.name }) : null}
                    {connection.lastError ? ` · ${connection.lastError}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge tone={CONNECTION_TONES[connection.status]} size="sm">
                    {t(`agenda.settings.google.status.${connection.status}`)}
                  </Badge>
                  {connection.canManage ? (
                    <Button variant="ghost" size="sm" leftIcon={Link2Off} onClick={() => setDisconnecting(connection)}>
                      {t('agenda.settings.google.disconnect')}
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Professional → calendar */}
      {manageable.length > 0 && professionals.length > 0 ? (
        <section aria-labelledby="agenda-google-mapping" className="flex flex-col gap-3">
          <div>
            <h3 id="agenda-google-mapping" className="font-heading text-[0.9375rem] font-bold text-text">
              {t('agenda.settings.google.mapping')}
            </h3>
            <p className="mt-0.5 text-sm text-text-muted">{t('agenda.settings.google.mappingHint')}</p>
          </div>
          {calendarQueries.some((q) => q.isError)
            ? manageable.map((connection, index) =>
                calendarQueries[index]?.isError ? (
                  <Notice key={connection.id} tone="warning">
                    {t('agenda.settings.google.calendarsError', { email: connection.googleEmail ?? '—' })}
                  </Notice>
                ) : null,
              )
            : null}
          <ul className="flex flex-col gap-4">
            {professionals.map((professional) => {
              const row = rows[professional.id] ?? { value: '', importExternal: true };
              const link = status.links.find((l) => l.professional.id === professional.id);
              const options = [...calendarOptions];
              if (row.value && !options.some((o) => o.value === row.value)) {
                options.push({ value: row.value, label: link?.calendarName ?? row.value.split(SEP).slice(1).join(SEP) });
              }
              return (
                <li key={professional.id} className="grid gap-2 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] sm:items-start sm:gap-4">
                  <div className="pt-0 sm:pt-3">
                    <p className="text-[0.9375rem] font-semibold text-text">{professional.name}</p>
                    {link ? (
                      <Badge tone={LINK_TONES[link.state]} size="sm" className="mt-1">
                        {t(`agenda.google.link.${link.state}`)}
                      </Badge>
                    ) : null}
                  </div>
                  <div className="flex flex-col gap-2">
                    <Select
                      aria-label={`${t('agenda.settings.google.mapping')}: ${professional.name}`}
                      placeholder={t('agenda.settings.google.calendarNone')}
                      options={options}
                      value={row.value}
                      disabled={calendarQueries.some((q) => q.isPending)}
                      onChange={(event) => setEdits((current) => ({ ...current, [professional.id]: { ...row, value: event.target.value } }))}
                    />
                    {row.value ? (
                      <Checkbox
                        label={t('agenda.settings.google.importExternal')}
                        checked={row.importExternal}
                        onChange={(event) => setEdits((current) => ({ ...current, [professional.id]: { ...row, importExternal: event.target.checked } }))}
                      />
                    ) : null}
                    {link?.lastError ? <p className="text-[0.8125rem] text-danger-ink">{link.lastError}</p> : null}
                  </div>
                </li>
              );
            })}
          </ul>
          <div className="flex justify-end">
            <Button leftIcon={CalendarSync} disabled={dirtyIds.length === 0} loading={saveLinks.isPending} onClick={save}>
              {t('agenda.settings.google.saveLinks')}
            </Button>
          </div>
        </section>
      ) : status.links.length > 0 ? (
        <section aria-labelledby="agenda-google-links" className="flex flex-col gap-2">
          <h3 id="agenda-google-links" className="font-heading text-[0.9375rem] font-bold text-text">
            {t('agenda.google.links')}
          </h3>
          <ul className="flex flex-col gap-2">
            {status.links.map((link) => (
              <li key={link.id} className="flex items-center justify-between gap-3 text-sm">
                <span className="min-w-0 truncate">
                  <span className="font-semibold text-text">{link.professional.shortName}</span>
                  {link.calendarName ? <span className="text-text-muted"> · {link.calendarName}</span> : null}
                </span>
                <Badge tone={LINK_TONES[link.state]} size="sm">
                  {t(`agenda.google.link.${link.state}`)}
                </Badge>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <ConfirmDialog
        open={Boolean(disconnecting)}
        onOpenChange={(open) => !open && setDisconnecting(null)}
        title={t('agenda.settings.google.disconnectTitle', { email: disconnecting?.googleEmail ?? '—' })}
        description={t('agenda.settings.google.disconnectDescription')}
        confirmLabel={t('agenda.settings.google.disconnect')}
        confirmVariant="danger"
        loading={disconnect.isPending}
        onConfirm={() => {
          if (!disconnecting) return;
          disconnect.mutate(disconnecting.id, {
            onSuccess: () => {
              toast.success(t('agenda.settings.google.disconnected'));
              setDisconnecting(null);
            },
            onError: (error) => toast.error(t('agenda.settings.google.linksError'), errorMessage(error)),
          });
        }}
      />
    </div>
  );
}
