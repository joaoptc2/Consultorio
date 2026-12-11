import type { DataRequestDto, LegalDocumentDto, LegalDocumentKind } from '@jornada/shared';
import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { formatDateTime } from '@/core/lib/format';
import { useAdminDataRequests, useAdminLegal, usePublishLegal, useResolveDataRequest } from '@/core/privacy';
import { useTimezone } from '@/core/tenant';
import { Badge, Button, Card, Dialog, ErrorState, Notice, PageSpinner, SegmentedControl, Textarea, buttonClasses, useToast } from '@/core/ui';
import { SettingsSectionHeader } from './Settings';

const docLabel = (kind: LegalDocumentKind) => (kind === 'terms' ? 'legal.terms' : 'legal.privacy');

function DocumentEditor({ doc }: { doc: LegalDocumentDto }) {
  const t = useT();
  const toast = useToast();
  const publish = usePublishLegal();
  const [content, setContent] = useState(doc.contentMd);
  useEffect(() => setContent(doc.contentMd), [doc.contentMd]);
  const dirty = content.trim() !== doc.contentMd.trim();
  return (
    <div className="flex flex-col gap-3">
      {doc.isDefault ? <Notice tone="info">{t('settings.privacy.defaultNotice')}</Notice> : null}
      <Textarea label={t('settings.privacy.content')} value={content} onChange={(e) => setContent(e.target.value)} rows={16} textareaClassName="font-mono text-[0.8125rem]" />
      <Button
        className="self-start"
        disabled={!dirty}
        loading={publish.isPending}
        onClick={async () => {
          try {
            const next = await publish.mutateAsync({ kind: doc.kind, contentMd: content });
            toast.success(t('settings.privacy.published', { version: next.version }));
          } catch (err) {
            toast.error(errorMessage(err));
          }
        }}
      >
        {t('settings.privacy.publish')}
      </Button>
    </div>
  );
}

function ResolveDialog({ request, onClose }: { request: DataRequestDto; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const resolve = useResolveDataRequest();
  const [status, setStatus] = useState<'done' | 'rejected'>('done');
  const [resolution, setResolution] = useState('');
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t('settings.privacy.resolve.title', { name: request.patientName })}
      description={t('settings.privacy.resolve.hint')}
      footer={
        <Button
          loading={resolve.isPending}
          disabled={resolution.trim().length < 3}
          onClick={async () => {
            try {
              await resolve.mutateAsync({ id: request.id, body: { status, resolution: resolution.trim() } });
              toast.success(t('settings.privacy.resolved'));
              onClose();
            } catch (err) {
              toast.error(errorMessage(err));
            }
          }}
        >
          {t('settings.privacy.resolve.submit')}
        </Button>
      }
    >
      <div className="flex flex-col gap-4">
        {request.message ? <Notice tone="info">{request.message}</Notice> : null}
        <SegmentedControl
          value={status}
          onChange={setStatus}
          options={[
            { value: 'done', label: t('settings.privacy.resolve.done') },
            { value: 'rejected', label: t('settings.privacy.resolve.rejected') },
          ]}
          aria-label={t('settings.privacy.resolve.title', { name: request.patientName })}
        />
        <Textarea label={t('settings.privacy.resolve.resolution')} value={resolution} onChange={(e) => setResolution(e.target.value)} rows={4} maxLength={2000} />
      </div>
    </Dialog>
  );
}

/** `/painel/configuracoes/privacidade` — terms/privacy documents (versioned) and patients' LGPD requests. */
export default function PrivacySettingsPage() {
  const t = useT();
  const tz = useTimezone();
  const legal = useAdminLegal();
  const [kind, setKind] = useState<LegalDocumentKind>('terms');
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const requests = useAdminDataRequests(filter);
  const [resolving, setResolving] = useState<DataRequestDto | null>(null);

  if (legal.isPending) return <PageSpinner />;
  if (legal.isError) return <ErrorState onRetry={() => void legal.refetch()} />;
  const current = legal.data.current.find((d) => d.kind === kind)!;

  return (
    <div className="flex flex-col gap-6">
      <SettingsSectionHeader title={t('settings.privacy.title')} description={t('settings.privacy.description')} />

      <Card padding="md" className="flex flex-col gap-4">
        <h3 className="text-base font-semibold">{t('settings.privacy.documents')}</h3>
        <SegmentedControl
          value={kind}
          onChange={setKind}
          options={[
            { value: 'terms', label: t('legal.terms') },
            { value: 'privacy', label: t('legal.privacy') },
          ]}
          aria-label={t('settings.privacy.documents')}
        />
        <p className="text-xs text-text-muted">{t('legal.version', { version: current.version, date: formatDateTime(current.publishedAt, tz) })}</p>
        <DocumentEditor key={`${current.kind}-${current.version}`} doc={current} />
        <div className="flex flex-col gap-1.5 border-t border-border pt-4">
          <p className="text-sm font-semibold">{t('settings.privacy.history')}</p>
          <ul className="flex flex-col gap-1 text-sm text-text-muted">
            {legal.data.history.map((h) => (
              <li key={`${h.kind}-${h.version}`}>
                {t('settings.privacy.historyItem', { document: t(docLabel(h.kind)), version: h.version, date: formatDateTime(h.publishedAt, tz) })}
                {' · '}
                {h.isDefault ? t('settings.privacy.platformDefault') : h.publishedByName ? t('settings.privacy.by', { name: h.publishedByName }) : null}
              </li>
            ))}
          </ul>
        </div>
      </Card>

      <Card padding="md" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-base font-semibold">{t('settings.privacy.requests')}</h3>
          <Button size="sm" variant="ghost" onClick={() => setFilter(filter === 'open' ? 'all' : 'open')}>
            {filter === 'open' ? t('settings.privacy.requests.showAll') : t('settings.privacy.requests.open')}
          </Button>
        </div>
        {requests.data && requests.data.items.length > 0 ? (
          <ul className="flex flex-col divide-y divide-border">
            {requests.data.items.map((r) => (
              <li key={r.id} className="flex flex-col gap-2 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold">
                    {r.patientName} · {t(`privacy.request.kind.${r.kind}`)}
                  </span>
                  <Badge tone={r.status === 'open' ? 'accent' : r.status === 'done' ? 'success' : 'neutral'} size="sm">
                    {t(`privacy.request.status.${r.status}`)}
                  </Badge>
                </div>
                <p className="text-xs text-text-muted">{t('privacy.request.createdAt', { date: formatDateTime(r.createdAt, tz) })}</p>
                {r.message ? <p className="text-sm">{r.message}</p> : null}
                {r.resolution ? <p className="text-sm text-text-muted">{r.resolution}</p> : null}
                <div className="flex flex-wrap gap-2">
                  <Link to={`/painel/pacientes/${r.patientId}`} className={buttonClasses({ variant: 'secondary', size: 'sm' })}>
                    {t('settings.privacy.openPatient')}
                  </Link>
                  {r.status === 'open' ? (
                    <Button size="sm" onClick={() => setResolving(r)}>
                      {t('settings.privacy.resolve')}
                    </Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-text-muted">{t('settings.privacy.requests.empty')}</p>
        )}
      </Card>

      {resolving ? <ResolveDialog request={resolving} onClose={() => setResolving(null)} /> : null}
    </div>
  );
}
