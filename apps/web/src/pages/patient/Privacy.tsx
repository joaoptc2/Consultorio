import type { DataRequestKind, LegalDocumentKind, PatientConsentDto } from '@jornada/shared';
import { Download, FileText, Inbox } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { endpoints, errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { formatDateTime } from '@/core/lib/format';
import { downloadJsonExport, legalPath, useCreateDataRequest, useMyConsents, useMyDataRequests, useRevokeConsent } from '@/core/privacy';
import { useTimezone } from '@/core/tenant';
import { Badge, Button, Card, ConfirmDialog, ErrorState, Notice, PageHeader, PageSpinner, SectionLabel, SettingsRow, Textarea, useToast } from '@/core/ui';

function docLabel(kind: LegalDocumentKind): 'legal.terms' | 'legal.privacy' {
  return kind === 'terms' ? 'legal.terms' : 'legal.privacy';
}

function RequestForm({ kind, onDone }: { kind: DataRequestKind; onDone: () => void }) {
  const t = useT();
  const toast = useToast();
  const create = useCreateDataRequest();
  const [message, setMessage] = useState('');
  return (
    <div className="flex flex-col gap-3">
      {kind === 'deletion' ? <Notice tone="info">{t('privacy.requests.deletionNotice')}</Notice> : null}
      <Textarea label={t('privacy.requests.message')} value={message} onChange={(e) => setMessage(e.target.value)} maxLength={1000} rows={3} />
      <Button
        className="self-start"
        loading={create.isPending}
        onClick={async () => {
          try {
            await create.mutateAsync({ kind, message: message.trim() || undefined });
            toast.success(t('privacy.requests.sent'));
            onDone();
          } catch (err) {
            toast.error(errorMessage(err));
          }
        }}
      >
        {t('privacy.requests.send')}
      </Button>
    </div>
  );
}

/** `/conta/privacidade` — accepted documents (revocable), data download (LGPD art. 18) and requests to the clinic. */
export default function PrivacyPage() {
  const t = useT();
  const tz = useTimezone();
  const toast = useToast();
  const consents = useMyConsents();
  const requests = useMyDataRequests();
  const revoke = useRevokeConsent();
  const [toRevoke, setToRevoke] = useState<PatientConsentDto | null>(null);
  const [exporting, setExporting] = useState(false);
  const [requestKind, setRequestKind] = useState<DataRequestKind | null>(null);

  if (consents.isPending) return <PageSpinner />;
  if (consents.isError) return <ErrorState onRetry={() => void consents.refetch()} />;
  const state = consents.data;

  return (
    <div className="flex flex-col gap-7">
      <PageHeader backTo="/conta" eyebrow={t('privacy.page.eyebrow')} title={t('privacy.page.title')} />

      <section aria-labelledby="priv-docs" className="flex flex-col gap-3">
        <SectionLabel as="h2">
          <span id="priv-docs">{t('privacy.documents')}</span>
        </SectionLabel>
        <Card padding="none" className="divide-y divide-border overflow-hidden">
          {state.documents.map((doc) => {
            const valid = state.consents.find((c) => c.documentKind === doc.kind && c.documentVersion === doc.version && c.revokedAt === null);
            const lastRevoked = state.consents.find((c) => c.documentKind === doc.kind && c.revokedAt !== null);
            return (
              <div key={doc.kind} className="flex flex-col gap-2 px-4 py-3.5">
                <div className="flex items-center justify-between gap-3">
                  <Link to={legalPath(doc.kind)} className="font-semibold underline underline-offset-4">
                    {t(docLabel(doc.kind))}
                  </Link>
                  {valid ? (
                    <Button size="sm" variant="ghost" onClick={() => setToRevoke(valid)}>
                      {t('privacy.revoke')}
                    </Button>
                  ) : null}
                </div>
                <p className="text-sm text-text-muted">
                  {valid
                    ? t('privacy.acceptedAt', { date: formatDateTime(valid.acceptedAt, tz), version: valid.documentVersion })
                    : t('privacy.pending', { version: doc.version })}
                </p>
                {!valid && lastRevoked?.revokedAt ? (
                  <p className="text-xs text-text-muted">{t('privacy.revokedAt', { date: formatDateTime(lastRevoked.revokedAt, tz) })}</p>
                ) : null}
              </div>
            );
          })}
        </Card>
      </section>

      <section aria-labelledby="priv-data" className="flex flex-col gap-3">
        <SectionLabel as="h2">
          <span id="priv-data">{t('privacy.export.title')}</span>
        </SectionLabel>
        <Card padding="none" className="overflow-hidden">
          <SettingsRow
            icon={Download}
            title={t('privacy.export.title')}
            description={t('privacy.export.description')}
            action={
              <Button
                size="sm"
                variant="secondary"
                loading={exporting}
                onClick={async () => {
                  setExporting(true);
                  try {
                    await downloadJsonExport(endpoints.me.export);
                    toast.success(t('privacy.export.done'));
                  } catch (err) {
                    toast.error(errorMessage(err));
                  } finally {
                    setExporting(false);
                  }
                }}
              >
                {t('privacy.export.title')}
              </Button>
            }
          />
        </Card>
      </section>

      <section aria-labelledby="priv-req" className="flex flex-col gap-3">
        <SectionLabel as="h2">
          <span id="priv-req">{t('privacy.requests')}</span>
        </SectionLabel>
        <Card padding="md" className="flex flex-col gap-4">
          <p className="text-sm text-text-muted">{t('privacy.requests.description')}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant={requestKind === 'export' ? 'primary' : 'secondary'} leftIcon={FileText} onClick={() => setRequestKind('export')}>
              {t('privacy.requests.new.export')}
            </Button>
            <Button size="sm" variant={requestKind === 'deletion' ? 'primary' : 'secondary'} leftIcon={Inbox} onClick={() => setRequestKind('deletion')}>
              {t('privacy.requests.new.deletion')}
            </Button>
          </div>
          {requestKind ? <RequestForm key={requestKind} kind={requestKind} onDone={() => setRequestKind(null)} /> : null}
          {requests.data && requests.data.items.length > 0 ? (
            <ul className="flex flex-col divide-y divide-border">
              {requests.data.items.map((r) => (
                <li key={r.id} className="flex flex-col gap-1 py-3">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{t(`privacy.request.kind.${r.kind}`)}</span>
                    <Badge tone={r.status === 'open' ? 'accent' : r.status === 'done' ? 'success' : 'neutral'} size="sm">
                      {t(`privacy.request.status.${r.status}`)}
                    </Badge>
                  </div>
                  <p className="text-xs text-text-muted">{t('privacy.request.createdAt', { date: formatDateTime(r.createdAt, tz) })}</p>
                  {r.resolution ? <p className="text-sm">{r.resolution}</p> : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-text-muted">{t('privacy.requests.empty')}</p>
          )}
        </Card>
      </section>

      <ConfirmDialog
        open={toRevoke !== null}
        onOpenChange={(open) => !open && setToRevoke(null)}
        title={t('privacy.revoke.title')}
        description={t('privacy.revoke.description')}
        confirmLabel={t('privacy.revoke.confirm')}
        confirmVariant="danger"
        loading={revoke.isPending}
        onConfirm={async () => {
          if (!toRevoke) return;
          try {
            await revoke.mutateAsync(toRevoke.id);
            toast.success(t('privacy.revoked'));
          } catch (err) {
            toast.error(errorMessage(err));
          } finally {
            setToRevoke(null);
          }
        }}
      />
    </div>
  );
}
