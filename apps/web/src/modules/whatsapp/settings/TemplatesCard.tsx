import { type WhatsAppTemplateActionResponse, type WhatsAppTemplateDto, fillWhatsAppTemplate, whatsappErrorMessage } from '@jornada/shared';
import { ExternalLink, FileText, RefreshCw, Send } from 'lucide-react';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { formatDateTime } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import { Badge, Button, Card, ErrorState, Notice, Skeleton, useToast } from '@/core/ui';
import { useCreateTemplates, useSyncTemplates, useWhatsAppTemplates } from '../hooks/queries';
import { META_LINKS } from '../lib/links';
import { isKnownCategory, isKnownTemplateStatus, templateParamLabels, templateStatusTone } from '../lib/format';

function TemplateRow({ template }: { template: WhatsAppTemplateDto }) {
  const t = useT();
  const tz = useTimezone();
  const status = isKnownTemplateStatus(template.status) ? t(`whatsapp.templates.status.${template.status}`) : template.status;
  const category = isKnownCategory(template.category) ? t(`whatsapp.templates.category.${template.category.toUpperCase()}`) : template.category;
  const preview = fillWhatsAppTemplate(template.body, [], templateParamLabels(template.key, t, template.params));
  return (
    <li className="flex flex-col gap-2 border-t border-border py-4 first:border-t-0 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <span className="mr-auto min-w-0 break-all font-mono text-[0.875rem] font-semibold">{template.name}</span>
        <Badge tone="neutral" size="sm">
          {category}
        </Badge>
        <Badge tone={templateStatusTone(template.status)} size="sm">
          {status}
        </Badge>
      </div>
      {template.body ? <p className="whitespace-pre-line text-[0.875rem] leading-relaxed text-text-muted">{preview}</p> : null}
      {template.buttons.length > 0 ? (
        <div className="flex flex-wrap gap-1.5" aria-label={t('whatsapp.templates.buttons')}>
          {template.buttons.map((b) => (
            <span key={`${b.type}:${b.text}`} className="rounded-full border border-border px-2.5 py-0.5 text-[0.75rem] font-medium">
              {b.text}
            </span>
          ))}
        </div>
      ) : null}
      {template.rejectedReason ? (
        <p className="text-[0.8125rem] font-medium text-danger-ink">{t('whatsapp.templates.rejectedReason', { reason: template.rejectedReason })}</p>
      ) : null}
      <p className="text-[0.75rem] text-text-muted">
        {[
          template.staffSendable ? t('whatsapp.templates.staffSendable') : t('whatsapp.templates.automatic'),
          template.updatedAt ? t('whatsapp.templates.updatedAt', { date: formatDateTime(template.updatedAt, tz) }) : null,
        ]
          .filter(Boolean)
          .join(' · ')}
      </p>
    </li>
  );
}

/**
 * Templates of the clinic's WABA (platform catalog + any other found on Meta): Meta status and
 * category, “Criar modelos na Meta” (submits the missing catalog entries) and “Sincronizar”.
 */
export function TemplatesCard({ usable }: { usable: boolean }) {
  const t = useT();
  const toast = useToast();
  const query = useWhatsAppTemplates();
  const create = useCreateTemplates();
  const sync = useSyncTemplates();
  const items = query.data?.items ?? [];
  const missing = items.some((i) => i.status === 'NOT_CREATED' || i.status === 'DELETED');
  const approved = items.filter((i) => i.status === 'APPROVED' && i.key !== 'custom').length;
  const catalog = items.filter((i) => i.key !== 'custom').length;

  const report = (result: WhatsAppTemplateActionResponse, okTitle: string) => {
    if (result.failed.length > 0) {
      toast.error(
        t('whatsapp.templates.someFailed'),
        result.failed.map((f) => `${f.key}: ${whatsappErrorMessage(f.code) ?? f.message}`).join(' · '),
      );
    } else {
      toast.success(okTitle);
    }
  };

  const run = async (action: 'create' | 'sync') => {
    try {
      if (action === 'create') {
        const result = await create.mutateAsync();
        report(result, result.created.length > 0 ? t.plural('whatsapp.templates.created', result.created.length) : t('whatsapp.templates.nothingToCreate'));
      } else {
        report(await sync.mutateAsync(), t('whatsapp.templates.synced'));
      }
    } catch (error) {
      toast.error(t('whatsapp.templates.actionError'), errorMessage(error));
    }
  };

  return (
    <Card as="section" padding="lg" className="flex flex-col gap-5" aria-labelledby="wa-templates-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 max-w-2xl">
          <h3 id="wa-templates-title" className="flex items-center gap-2 text-base font-bold leading-snug">
            <FileText className="size-[1.125rem] text-text-muted" aria-hidden="true" />
            {t('whatsapp.templates.title')}
          </h3>
          <p className="mt-1 text-[0.875rem] leading-relaxed text-text-muted">{t('whatsapp.templates.description')}</p>
        </div>
        {catalog > 0 ? (
          <Badge tone={approved === catalog ? 'success' : 'warning'} size="sm">
            {t('whatsapp.templates.approvedCount', { approved, total: catalog })}
          </Badge>
        ) : null}
      </div>

      {query.isPending ? (
        <div className="flex flex-col gap-3" aria-busy="true">
          <Skeleton className="h-16 w-full" />
          <Skeleton className="h-16 w-full" />
        </div>
      ) : query.isError ? (
        <ErrorState compact error={query.error} onRetry={() => void query.refetch()} />
      ) : (
        <ul className="flex flex-col">{items.map((tpl) => <TemplateRow key={`${tpl.key}:${tpl.name}`} template={tpl} />)}</ul>
      )}

      {!usable ? <Notice tone="neutral">{t('whatsapp.templates.connectFirst')}</Notice> : null}

      <p className="text-[0.8125rem] leading-relaxed text-text-muted">
        {t('whatsapp.templates.pricing')}{' '}
        <a href={META_LINKS.pricing} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-text underline underline-offset-2">
          {t('whatsapp.templates.pricingLink')}
          <ExternalLink className="size-3.5" aria-hidden="true" />
        </a>
      </p>

      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" leftIcon={RefreshCw} disabled={!usable || create.isPending} loading={sync.isPending} onClick={() => void run('sync')}>
          {t('whatsapp.templates.sync')}
        </Button>
        <Button
          variant={missing ? 'primary' : 'secondary'}
          leftIcon={Send}
          disabled={!usable || sync.isPending}
          loading={create.isPending}
          onClick={() => void run('create')}
        >
          {t('whatsapp.templates.create')}
        </Button>
      </div>
    </Card>
  );
}
