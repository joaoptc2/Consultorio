/**
 * "Privacidade no Google Agenda" (SEC-6). Only the appointment type goes to Google by default; a
 * mode with patient data needs the clinic admin to read and accept the LGPD notice, saved on its
 * own endpoint (who, when and the notice version are stored and audited by the API).
 */
import { AGENDA_GOOGLE_PRIVACY_MODES, type AgendaGooglePrivacy } from '@jornada/shared';
import { useId, useState } from 'react';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { formatDateTime } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import { Button, Checkbox, ErrorState, Notice, Skeleton, useToast } from '@/core/ui';
import { useGoogleStatus, useSetGooglePrivacy } from '../hooks/queries';

export function GooglePrivacyCard() {
  const t = useT();
  const toast = useToast();
  const timeZone = useTimezone();
  const name = useId();
  const status = useGoogleStatus();
  const save = useSetGooglePrivacy();
  const requested = status.data?.privacyRequested ?? null;
  const [mode, setMode] = useState<AgendaGooglePrivacy | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);

  if (status.isPending) return <Skeleton className="h-40 w-full" />;
  if (status.isError || !status.data) return <ErrorState title={t('agenda.settings.loadError')} error={status.error} onRetry={() => void status.refetch()} />;

  const current = mode ?? requested ?? 'type_only';
  const applied = status.data.privacy;
  const needsAck = current !== 'type_only';
  // Saving is needed when the choice changed, or the stored choice was never acknowledged.
  const changed = current !== requested || current !== applied;
  const canSave = changed && (!needsAck || acknowledged);

  const submit = () =>
    save.mutate(
      { mode: current, acknowledged: needsAck && acknowledged },
      {
        onSuccess: () => {
          setMode(null);
          setAcknowledged(false);
          toast.success(t('agenda.settings.privacy.saved'));
        },
        onError: (error) => toast.error(t('agenda.settings.saveError'), errorMessage(error)),
      },
    );

  return (
    <div className="flex flex-col gap-3">
      <fieldset className="flex flex-col gap-2" disabled={save.isPending}>
        <legend className="sr-only">{t('agenda.settings.privacy.title')}</legend>
        {AGENDA_GOOGLE_PRIVACY_MODES.map((option) => {
          const id = `${name}-${option}`;
          const checked = current === option;
          return (
            <label
              key={option}
              htmlFor={id}
              className={cn(
                'flex cursor-pointer items-start gap-3 rounded-input border px-4 py-3 transition-colors',
                checked ? 'border-primary bg-surface-muted' : 'border-border bg-surface hover:bg-surface-muted/60',
              )}
            >
              <input
                id={id}
                type="radio"
                name={name}
                value={option}
                checked={checked}
                onChange={() => {
                  setMode(option);
                  setAcknowledged(false);
                }}
                className="mt-1 size-4 shrink-0 accent-[var(--jr-primary)]"
              />
              <span className="min-w-0">
                <span className="block text-[0.9375rem] font-semibold text-text">{t(`agenda.settings.privacy.${option}`)}</span>
                <span className="block text-[0.8125rem] text-text-muted">{t(`agenda.settings.privacy.${option}Hint`)}</span>
              </span>
            </label>
          );
        })}
      </fieldset>

      {requested && requested !== applied && mode === null ? (
        <Notice tone="warning" title={t('agenda.settings.privacy.pendingTitle')}>
          {t('agenda.settings.privacy.pendingBody')}
        </Notice>
      ) : null}

      {needsAck && changed ? (
        <Notice tone="warning" title={t('agenda.settings.privacy.noticeTitle')}>
          <p>{t('agenda.settings.privacy.noticeBody')}</p>
          <div className="mt-3">
            <Checkbox label={t('agenda.settings.privacy.acknowledge')} checked={acknowledged} onChange={(event) => setAcknowledged(event.target.checked)} />
          </div>
        </Notice>
      ) : null}

      {status.data.privacyAck && applied !== 'type_only' && !changed ? (
        <p className="text-[0.8125rem] text-text-muted">
          {t('agenda.settings.privacy.acknowledgedBy', { name: status.data.privacyAck.userName, when: formatDateTime(status.data.privacyAck.at, timeZone) })}
        </p>
      ) : null}

      <div className="flex justify-end">
        <Button type="button" onClick={submit} disabled={!canSave} loading={save.isPending}>
          {t('agenda.settings.privacy.save')}
        </Button>
      </div>
    </div>
  );
}
