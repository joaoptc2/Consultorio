import { WHATSAPP_CONSENT_METHODS, type WhatsAppConsentMethod, type WhatsAppConsentRecord } from '@jornada/shared';
import { Send, ShieldCheck, ShieldOff } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { errorMessage } from '@/core/api';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { formatDateTime, formatRelative } from '@/core/lib/format';
import { useModuleSettings } from '@/core/modules';
import { useTimezone } from '@/core/tenant';
import { Button, Dialog, ErrorState, Notice, Select, Skeleton, Textarea, useToast } from '@/core/ui';
import { actionButtonClasses } from '../components/styles';
import { useConsentHistory, usePublicConsentText, useRecordConsent, useSendWhatsAppInvite, useWhatsAppPatient } from '../hooks/queries';
import { displayPhone, windowUntil } from '../lib/format';
import { ConsentChip } from './ConsentBadge';

/**
 * Slot `patient.actions`: “Registrar consentimento WhatsApp” (or “Consentimento WhatsApp”
 * once authorized) — opens the dialog with the contact, the consent history and the staff
 * opt-in/opt-out form. Only while the clinic has a connected number.
 */
export function ConsentAction({ patientId }: { patientId: string }) {
  const t = useT();
  const { can } = useAuth();
  const connected = useModuleSettings<{ connected?: boolean }>('whatsapp').connected === true;
  const query = useWhatsAppPatient(patientId, connected && can('whatsapp.read'));
  const [open, setOpen] = useState(false);
  const status = query.data;
  if (!connected || !status?.connected) return null;
  const optedIn = status.consent.state === 'opted_in';
  const Icon = optedIn ? ShieldCheck : ShieldOff;
  return (
    <>
      <button type="button" className={actionButtonClasses} onClick={() => setOpen(true)}>
        <Icon className="size-[1.125rem]" strokeWidth={1.75} aria-hidden="true" />
        {optedIn || !can('whatsapp.consent.manage') ? t('whatsapp.consent.action.view') : t('whatsapp.consent.action.record')}
      </button>
      {open ? <ConsentDialog open={open} onOpenChange={setOpen} patientId={patientId} /> : null}
    </>
  );
}

function HistoryItem({ item }: { item: WhatsAppConsentRecord }) {
  const t = useT();
  const tz = useTimezone();
  return (
    <li className="flex flex-col gap-0.5 border-t border-border py-2.5 first:border-t-0 first:pt-0">
      <p className="text-[0.875rem] font-semibold">
        {t(`whatsapp.consent.history.${item.action}`)}
        <span className="font-normal text-text-muted"> · {t(`whatsapp.consent.source.${item.source}`)}</span>
        {item.method ? <span className="font-normal text-text-muted"> · {t(`whatsapp.consent.method.${item.method}`)}</span> : null}
      </p>
      {item.note ? <p className="text-[0.8125rem] leading-relaxed">“{item.note}”</p> : null}
      <p className="text-[0.75rem] text-text-muted">
        {[
          formatDateTime(item.createdAt, tz),
          item.recordedBy ? t('whatsapp.consent.history.by', { name: item.recordedBy.name }) : null,
          item.phoneE164 ? displayPhone(item.phoneE164) : null,
          item.textVersion ? t('whatsapp.consent.history.version', { version: item.textVersion }) : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
    </li>
  );
}

/** WhatsApp of one patient: contact, 24 h window, consent state/history and the staff form. */
export function ConsentDialog({ open, onOpenChange, patientId }: { open: boolean; onOpenChange: (open: boolean) => void; patientId: string }) {
  const t = useT();
  const tz = useTimezone();
  const toast = useToast();
  const { can } = useAuth();
  const canManage = can('whatsapp.consent.manage');
  const status = useWhatsAppPatient(patientId, open).data;
  const history = useConsentHistory(patientId, open);
  const consentText = usePublicConsentText(open && canManage);
  const record = useRecordConsent(patientId);
  const invite = useSendWhatsAppInvite(patientId);
  const [method, setMethod] = useState<WhatsAppConsentMethod>('verbal');
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | undefined>();
  const [revoking, setRevoking] = useState(false);

  const state = history.data?.consent.state ?? status?.consent.state ?? 'none';
  const optedIn = state === 'opted_in';
  const hasPhone = !!status?.phoneE164;
  const contact = status?.contact ?? null;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const action = optedIn ? 'opt_out' : 'opt_in';
    if (action === 'opt_in' && !note.trim()) {
      setNoteError(t('whatsapp.consent.form.noteRequired'));
      return;
    }
    try {
      await record.mutateAsync({ action, method, ...(note.trim() ? { note: note.trim() } : {}) });
      setNote('');
      setNoteError(undefined);
      setRevoking(false);
      toast.success(action === 'opt_in' ? t('whatsapp.consent.form.recorded') : t('whatsapp.consent.form.revoked'));
    } catch (error) {
      toast.error(t('whatsapp.consent.form.error'), errorMessage(error));
    }
  };

  const showForm = canManage && (!optedIn || revoking);
  // App invite as an approved template (`jr_convite`). Whether the clinic turned it on, whether the
  // patient already has access and whether Meta approved the template is checked by the API, whose
  // 409 messages are shown as they come.
  // Only `inviteAvailable === true` shows the block: the server applies the same checks as the
  // invite route (patient already has access, `jr_convite` not approved, invites off…). API and web
  // ship in the same image, so an absent field means "not available" (DTO contract, PA1).
  const canInvite =
    can('patients.invite') &&
    can('whatsapp.templates.send') &&
    optedIn &&
    !revoking &&
    !!status?.connected &&
    !status.templateBlockedReason &&
    status.inviteAvailable === true;

  const sendInvite = async () => {
    try {
      const result = await invite.mutateAsync();
      toast.success(t('whatsapp.invite.sent'), t('whatsapp.invite.sentDetail', { date: formatDateTime(result.expiresAt, tz) }));
    } catch (error) {
      toast.error(t('whatsapp.invite.error'), errorMessage(error));
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={t('whatsapp.consent.dialog.title')} description={t('whatsapp.consent.dialog.description')} size="lg">
      <div className="flex flex-col gap-5">
        <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">
          <div>
            <dt className="text-[0.75rem] font-semibold uppercase tracking-wide text-text-muted">{t('whatsapp.consent.dialog.number')}</dt>
            <dd className="mt-0.5 text-[0.9375rem] font-medium">{hasPhone ? displayPhone(status?.phoneE164) : t('whatsapp.consent.dialog.noPhone')}</dd>
          </div>
          <div>
            <dt className="text-[0.75rem] font-semibold uppercase tracking-wide text-text-muted">{t('whatsapp.consent.dialog.profileName')}</dt>
            <dd className="mt-0.5 text-[0.9375rem] font-medium">{contact?.profileName ?? '—'}</dd>
          </div>
          <div>
            <dt className="text-[0.75rem] font-semibold uppercase tracking-wide text-text-muted">{t('whatsapp.consent.dialog.lastInbound')}</dt>
            <dd className="mt-0.5 text-[0.9375rem] font-medium">{contact?.lastInboundAt ? formatRelative(contact.lastInboundAt, tz) : t('whatsapp.consent.dialog.never')}</dd>
          </div>
          <div>
            <dt className="text-[0.75rem] font-semibold uppercase tracking-wide text-text-muted">{t('whatsapp.consent.dialog.window')}</dt>
            <dd className="mt-0.5 text-[0.9375rem] font-medium">
              {status?.window.open && status.window.expiresAt
                ? (() => {
                    const until = windowUntil(status.window.expiresAt, tz);
                    return until.day === 'today'
                      ? t('whatsapp.consent.dialog.windowToday', { time: until.time })
                      : t('whatsapp.consent.dialog.windowUntil', { date: until.date, time: until.time });
                  })()
                : t('whatsapp.consent.dialog.windowClosed')}
            </dd>
          </div>
        </dl>

        <section className="flex flex-col gap-2" aria-labelledby="wa-consent-state">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="wa-consent-state" className="text-[0.9375rem] font-bold">
              {t('whatsapp.consent.dialog.consent')}
            </h3>
            <ConsentChip state={state} />
          </div>
          {history.isPending ? (
            <div className="flex flex-col gap-2" aria-busy="true">
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </div>
          ) : history.isError ? (
            <ErrorState compact error={history.error} onRetry={() => void history.refetch()} />
          ) : history.data.items.length === 0 ? (
            <p className="text-[0.875rem] text-text-muted">{t('whatsapp.consent.history.empty')}</p>
          ) : (
            <ul className="flex max-h-56 flex-col overflow-y-auto">{history.data.items.map((item) => <HistoryItem key={item.id} item={item} />)}</ul>
          )}
        </section>

        {canManage && optedIn && !revoking ? (
          <div className="flex justify-end">
            <Button variant="ghost" leftIcon={ShieldOff} onClick={() => setRevoking(true)}>
              {t('whatsapp.consent.form.revoke')}
            </Button>
          </div>
        ) : null}

        {canInvite ? (
          <section className="flex flex-col gap-3 rounded-input border border-border p-4 sm:flex-row sm:items-center" aria-labelledby="wa-invite-title">
            <div className="min-w-0 flex-1">
              <h3 id="wa-invite-title" className="text-[0.9375rem] font-bold">
                {t('whatsapp.invite.title')}
              </h3>
              <p className="mt-0.5 text-[0.8125rem] leading-relaxed text-text-muted">{t('whatsapp.invite.hint')}</p>
            </div>
            <Button variant="secondary" leftIcon={Send} loading={invite.isPending} onClick={() => void sendInvite()} className="shrink-0">
              {t('whatsapp.invite.send')}
            </Button>
          </section>
        ) : null}

        {showForm ? (
          <form onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4 rounded-input border border-border p-4">
            <h3 className="text-[0.9375rem] font-bold">{optedIn ? t('whatsapp.consent.form.revokeTitle') : t('whatsapp.consent.form.title')}</h3>
            {!optedIn && !hasPhone ? <Notice tone="warning">{t('whatsapp.consent.form.needsPhone')}</Notice> : null}
            {!optedIn && consentText.data?.text ? (
              <details className="rounded-input bg-surface-muted px-3 py-2 text-[0.8125rem] leading-relaxed">
                <summary className="cursor-pointer font-semibold">{t('whatsapp.consent.form.readText', { version: consentText.data.text.version })}</summary>
                <p className="mt-2 whitespace-pre-line">{consentText.data.text.text}</p>
              </details>
            ) : null}
            <Select
              label={t('whatsapp.consent.form.method')}
              value={method}
              onChange={(e) => setMethod(e.target.value as WhatsAppConsentMethod)}
              options={WHATSAPP_CONSENT_METHODS.map((m) => ({ value: m, label: t(`whatsapp.consent.method.${m}`) }))}
            />
            <Textarea
              label={optedIn ? t('whatsapp.consent.form.revokeNote') : t('whatsapp.consent.form.note')}
              optional={optedIn}
              hint={optedIn ? undefined : t('whatsapp.consent.form.noteHint')}
              value={note}
              rows={3}
              maxLength={500}
              error={noteError}
              onChange={(e) => {
                setNote(e.target.value);
                if (noteError) setNoteError(undefined);
              }}
            />
            <div className="flex flex-wrap justify-end gap-2">
              {optedIn ? (
                <Button variant="ghost" onClick={() => setRevoking(false)} disabled={record.isPending}>
                  {t('common.cancel')}
                </Button>
              ) : null}
              <Button type="submit" variant={optedIn ? 'danger' : 'primary'} loading={record.isPending} disabled={!optedIn && !hasPhone}>
                {optedIn ? t('whatsapp.consent.form.revokeSubmit') : t('whatsapp.consent.form.submit')}
              </Button>
            </div>
          </form>
        ) : null}
      </div>
    </Dialog>
  );
}
