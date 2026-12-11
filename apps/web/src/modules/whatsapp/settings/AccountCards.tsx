import { type WhatsAppAccountDto, WHATSAPP_DISCONNECT_CONFIRM, whatsappErrorMessage } from '@jornada/shared';
import { Activity, CircleCheck, CircleDashed, KeyRound, Link2, PlugZap, ShieldAlert, Unplug } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { formatDateTime, formatRelative } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import { Badge, Button, Card, ConfirmDialog, CopyButton, Dialog, Input, Notice, useToast } from '@/core/ui';
import { useDisconnectWhatsApp, useRegenerateVerifyToken, useTestWhatsApp } from '../hooks/queries';
import { ACCOUNT_STATUS_TONE, clinicPhone, isKnownNameStatus, qualityInfo, tierLimit } from '../lib/format';

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-[0.75rem] font-semibold uppercase tracking-wide text-text-muted">{label}</dt>
      <dd className="min-w-0 break-words text-[0.9375rem] font-medium">{children}</dd>
    </div>
  );
}

/** Friendly text for the account's last Graph error (known codes) with the raw code for support. */
export function AccountErrorNotice({ error }: { error: NonNullable<WhatsAppAccountDto['lastError']> }) {
  const t = useT();
  const tz = useTimezone();
  const friendly = whatsappErrorMessage(error.code);
  return (
    <Notice tone="danger" icon={ShieldAlert} title={t('whatsapp.account.lastError')}>
      <p>{friendly ?? error.title ?? error.message ?? t('whatsapp.account.unknownError')}</p>
      <p className="mt-1 text-[0.8125rem] opacity-90">
        {[
          error.code ? t('whatsapp.account.errorCode', { code: [error.code, error.subcode].filter(Boolean).join(' / ') }) : null,
          formatDateTime(error.at, tz),
          friendly && error.message ? error.message : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
    </Notice>
  );
}

/**
 * Connection card: status, verified name, number, quality, messaging tier, last error, and the
 * “Testar conexão” / “Desconectar” actions, plus an optional edit action (“Alterar credenciais”,
 * or “Conectar o número da clínica” on the demo account).
 */
export function ConnectionCard({
  account,
  onReconnect,
  edit,
}: {
  account: WhatsAppAccountDto;
  onReconnect?: () => void;
  edit?: { label: string; onClick: () => void };
}) {
  const t = useT();
  const tz = useTimezone();
  const toast = useToast();
  const test = useTestWhatsApp();
  const [disconnecting, setDisconnecting] = useState(false);
  const quality = qualityInfo(account.qualityRating);
  const tier = tierLimit(account.messagingLimitTier);
  const disconnected = account.status === 'disconnected';

  const runTest = async () => {
    try {
      const result = await test.mutateAsync();
      if (result.ok) toast.success(t('whatsapp.account.testOk'));
      else toast.error(t('whatsapp.account.testFailed'), whatsappErrorMessage(result.error?.code) ?? result.error?.message ?? undefined);
    } catch (error) {
      toast.error(t('whatsapp.account.testFailed'), errorMessage(error));
    }
  };

  return (
    <Card as="section" padding="lg" className="flex flex-col gap-5" aria-labelledby="wa-connection-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 id="wa-connection-title" className="text-base font-bold leading-snug">
            {disconnected ? t('whatsapp.account.titleDisconnected') : t('whatsapp.account.title')}
          </h3>
          <p className="mt-1 text-[0.875rem] text-text-muted">
            {account.mode === 'demo' ? t('whatsapp.account.demoSubtitle') : t('whatsapp.account.manualSubtitle')}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {account.mode === 'demo' ? (
            <Badge tone="info" size="sm">
              {t('whatsapp.account.mode.demo')}
            </Badge>
          ) : null}
          <Badge tone={ACCOUNT_STATUS_TONE[account.status]} size="sm">
            {t(`whatsapp.account.status.${account.status}`)}
          </Badge>
        </div>
      </div>

      <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-3">
        <Fact label={t('whatsapp.account.verifiedName')}>
          {account.verifiedName ?? '—'}
          {account.nameStatus && account.nameStatus !== 'APPROVED' ? (
            <Badge tone="warning" size="sm" className="ml-2 align-middle">
              {isKnownNameStatus(account.nameStatus) ? t(`whatsapp.account.nameStatus.${account.nameStatus}`) : account.nameStatus}
            </Badge>
          ) : null}
        </Fact>
        <Fact label={t('whatsapp.account.number')}>{clinicPhone(account.displayPhoneNumber) || '—'}</Fact>
        <Fact label={t('whatsapp.account.quality')}>
          <Badge tone={quality.tone} size="sm">
            {t(`whatsapp.account.quality.${quality.key}`)}
          </Badge>
        </Fact>
        <Fact label={t('whatsapp.account.tier')}>
          {!tier
            ? t('whatsapp.account.tier.unknown')
            : tier.kind === 'unlimited'
              ? t('whatsapp.account.tier.unlimited')
              : tier.kind === 'count'
                ? t('whatsapp.account.tier.count', { count: tier.value })
                : tier.value}
        </Fact>
        <Fact label={t('whatsapp.account.connectedAt')}>
          {account.connectedAt ? formatDateTime(account.connectedAt, tz) : '—'}
          {account.connectedBy ? <span className="block text-[0.8125rem] font-normal text-text-muted">{account.connectedBy.name}</span> : null}
        </Fact>
        <Fact label={t('whatsapp.account.healthCheckedAt')}>{account.healthCheckedAt ? formatRelative(account.healthCheckedAt, tz) : '—'}</Fact>
      </dl>

      {account.lastError && account.status !== 'active' ? <AccountErrorNotice error={account.lastError} /> : null}
      {account.status === 'restricted' ? <Notice tone="warning">{t('whatsapp.account.restrictedHint')}</Notice> : null}
      {account.status === 'pending' ? <Notice tone="info">{t('whatsapp.account.pendingHint')}</Notice> : null}
      {disconnected ? <Notice tone="neutral">{t('whatsapp.account.disconnectedHint')}</Notice> : null}

      <div className="flex flex-wrap justify-end gap-2">
        {disconnected ? (
          onReconnect ? (
            <Button leftIcon={PlugZap} onClick={onReconnect}>
              {t('whatsapp.account.reconnect')}
            </Button>
          ) : null
        ) : (
          <>
            <Button variant="ghost" leftIcon={Unplug} onClick={() => setDisconnecting(true)}>
              {t('whatsapp.account.disconnect')}
            </Button>
            {edit ? (
              <Button variant="secondary" leftIcon={PlugZap} onClick={edit.onClick}>
                {edit.label}
              </Button>
            ) : null}
            <Button variant="secondary" leftIcon={Activity} loading={test.isPending} onClick={() => void runTest()}>
              {t('whatsapp.account.test')}
            </Button>
          </>
        )}
      </div>
      <DisconnectDialog open={disconnecting} onOpenChange={setDisconnecting} demo={account.mode === 'demo'} />
    </Card>
  );
}

/** Disconnect confirmation: the admin types DESCONECTAR (the API requires the same word). */
export function DisconnectDialog({ open, onOpenChange, demo }: { open: boolean; onOpenChange: (open: boolean) => void; demo: boolean }) {
  const t = useT();
  const toast = useToast();
  const disconnect = useDisconnectWhatsApp();
  const [typed, setTyped] = useState('');
  const ok = typed.trim().toLocaleUpperCase('pt-BR') === WHATSAPP_DISCONNECT_CONFIRM;
  const close = (next: boolean) => {
    if (!next) setTyped('');
    onOpenChange(next);
  };
  const confirm = async () => {
    try {
      await disconnect.mutateAsync();
      toast.success(t('whatsapp.account.disconnected'));
      close(false);
    } catch (error) {
      toast.error(t('whatsapp.account.disconnectError'), errorMessage(error));
    }
  };
  return (
    <Dialog
      open={open}
      onOpenChange={close}
      title={t('whatsapp.account.disconnectTitle')}
      description={demo ? t('whatsapp.account.disconnectDemoDescription') : t('whatsapp.account.disconnectDescription')}
      footer={
        <>
          <Button variant="ghost" onClick={() => close(false)} disabled={disconnect.isPending}>
            {t('common.cancel')}
          </Button>
          <Button variant="danger" disabled={!ok} loading={disconnect.isPending} onClick={() => void confirm()}>
            {t('whatsapp.account.disconnect')}
          </Button>
        </>
      }
    >
      <Input
        label={t('whatsapp.account.disconnectType', { word: WHATSAPP_DISCONNECT_CONFIRM })}
        value={typed}
        autoComplete="off"
        onChange={(e) => setTyped(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && ok) void confirm();
        }}
      />
    </Dialog>
  );
}

function StatusLine({ ok, children }: { ok: boolean; children: ReactNode }) {
  const Icon = ok ? CircleCheck : CircleDashed;
  return (
    <li className="flex items-start gap-2 text-[0.875rem] leading-relaxed">
      <Icon className={cn('mt-0.5 size-4 shrink-0', ok ? 'text-success-ink' : 'text-text-muted')} aria-hidden="true" />
      <span className={ok ? 'text-text' : 'text-text-muted'}>{children}</span>
    </li>
  );
}

/**
 * Webhook card (manual accounts): callback URL (clinic primary domain) and verify token with copy
 * buttons — the token is shown ONCE, right after it is generated — plus the fields to subscribe
 * and the handshake/delivery status.
 */
export function WebhookCard({
  account,
  revealedToken,
  onTokenRevealed,
}: {
  account: WhatsAppAccountDto;
  revealedToken: string | null;
  onTokenRevealed: (token: string) => void;
}) {
  const t = useT();
  const tz = useTimezone();
  const toast = useToast();
  const regenerate = useRegenerateVerifyToken();
  const [confirming, setConfirming] = useState(false);

  const doRegenerate = async () => {
    try {
      const result = await regenerate.mutateAsync();
      onTokenRevealed(result.verifyToken);
      setConfirming(false);
      toast.success(t('whatsapp.webhook.tokenGenerated'));
    } catch (error) {
      toast.error(t('whatsapp.webhook.tokenError'), errorMessage(error));
    }
  };

  return (
    <Card as="section" padding="lg" className="flex flex-col gap-5" aria-labelledby="wa-webhook-title">
      <div>
        <h3 id="wa-webhook-title" className="flex items-center gap-2 text-base font-bold leading-snug">
          <Link2 className="size-[1.125rem] text-text-muted" aria-hidden="true" />
          {t('whatsapp.webhook.title')}
        </h3>
        <p className="mt-1 text-[0.875rem] leading-relaxed text-text-muted">{t('whatsapp.webhook.description')}</p>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold">{t('whatsapp.webhook.url')}</span>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <code className="min-w-0 flex-1 break-all rounded-input border border-border bg-surface-muted px-3 py-2.5 font-mono text-[0.8125rem]">
            {account.webhookUrl}
          </code>
          <CopyButton value={account.webhookUrl} size="sm" label={t('whatsapp.webhook.copyUrl')} className="shrink-0" />
        </div>
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold">{t('whatsapp.webhook.verifyToken')}</span>
        {revealedToken ? (
          <div className="flex flex-col gap-2">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <code className="min-w-0 flex-1 break-all rounded-input border border-warning bg-warning-soft px-3 py-2.5 font-mono text-[0.8125rem]">
                {revealedToken}
              </code>
              <CopyButton value={revealedToken} size="sm" label={t('whatsapp.webhook.copyToken')} className="shrink-0" />
            </div>
            <p className="text-[0.8125rem] font-medium text-warning-ink">{t('whatsapp.webhook.tokenOnce')}</p>
          </div>
        ) : (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <p className="min-w-0 flex-1 text-[0.875rem] text-text-muted">
              {account.hasVerifyToken ? t('whatsapp.webhook.tokenHidden') : t('whatsapp.webhook.tokenMissing')}
            </p>
            <Button variant="secondary" size="sm" leftIcon={KeyRound} className="shrink-0" onClick={() => setConfirming(true)}>
              {account.hasVerifyToken ? t('whatsapp.webhook.regenerate') : t('whatsapp.webhook.generate')}
            </Button>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-semibold">{t('whatsapp.webhook.fields')}</span>
        <div className="flex flex-wrap items-center gap-2">
          {account.webhookFields.map((field) => (
            <code key={field} className="rounded-full border border-border bg-surface-muted px-2.5 py-0.5 font-mono text-[0.75rem]">
              {field}
            </code>
          ))}
        </div>
        <p className="text-[0.8125rem] text-text-muted">{t('whatsapp.webhook.fieldsHint')}</p>
      </div>

      <ul className="flex flex-col gap-1.5" aria-label={t('whatsapp.webhook.status')}>
        <StatusLine ok={!!account.webhookSubscribedAt}>
          {account.webhookSubscribedAt
            ? t('whatsapp.webhook.subscribed', { date: formatDateTime(account.webhookSubscribedAt, tz) })
            : t('whatsapp.webhook.notSubscribed')}
        </StatusLine>
        <StatusLine ok={!!account.webhookVerifiedAt}>
          {account.webhookVerifiedAt
            ? t('whatsapp.webhook.verified', { date: formatDateTime(account.webhookVerifiedAt, tz) })
            : t('whatsapp.webhook.notVerified')}
        </StatusLine>
        <StatusLine ok={!!account.lastWebhookAt}>
          {account.lastWebhookAt ? t('whatsapp.webhook.lastEvent', { when: formatRelative(account.lastWebhookAt, tz) }) : t('whatsapp.webhook.noEvents')}
        </StatusLine>
      </ul>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title={account.hasVerifyToken ? t('whatsapp.webhook.regenerateTitle') : t('whatsapp.webhook.generate')}
        description={t('whatsapp.webhook.regenerateDescription')}
        confirmLabel={account.hasVerifyToken ? t('whatsapp.webhook.regenerate') : t('whatsapp.webhook.generate')}
        loading={regenerate.isPending}
        onConfirm={() => void doRegenerate()}
      />
    </Card>
  );
}
