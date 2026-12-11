import type { LegalDocumentKind } from '@jornada/shared';
import { useNavigate } from 'react-router';
import { useT } from '@/core/i18n';
import { formatDateTime } from '@/core/lib/format';
import { LegalMarkdown, useLegalDocuments } from '@/core/privacy';
import { useTimezone } from '@/core/tenant';
import { Button, ErrorState, PageSpinner } from '@/core/ui';

/** `/termos` and `/privacidade` — current version of a clinic document (public, linked from the invite). */
export default function LegalDocumentPage({ kind }: { kind: LegalDocumentKind }) {
  const t = useT();
  const tz = useTimezone();
  const navigate = useNavigate();
  const docs = useLegalDocuments();
  if (docs.isPending) return <PageSpinner />;
  const doc = docs.data?.items.find((d) => d.kind === kind);
  if (docs.isError || !doc) return <ErrorState description={t('legal.error')} onRetry={() => void docs.refetch()} />;
  return (
    <article className="flex flex-col gap-5">
      <LegalMarkdown content={doc.contentMd} />
      <p className="text-xs text-text-muted">{t('legal.version', { version: doc.version, date: formatDateTime(doc.publishedAt, tz) })}</p>
      <Button variant="secondary" className="self-start" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))}>
        {t('legal.back')}
      </Button>
    </article>
  );
}
