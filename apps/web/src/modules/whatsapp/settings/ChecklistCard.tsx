import type { WhatsAppAccountDto, WhatsAppTemplateDto } from '@jornada/shared';
import { BookOpen, CircleCheck, CircleDashed, ExternalLink } from 'lucide-react';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { Card } from '@/core/ui';
import { META_LINKS } from '../lib/links';

export const CHECKLIST_STEPS = ['business', 'app', 'token', 'credentials', 'webhook', 'templates', 'payment'] as const;
type StepKey = (typeof CHECKLIST_STEPS)[number];

const BUSINESS_LINK = { href: META_LINKS.businessSettings, label: 'whatsapp.links.businessManagerLabel' };
/** Meta panel each step happens in (URL + i18n key of the link text). */
const STEP_LINKS: Partial<Record<StepKey, { href: string; label: string }>> = {
  business: BUSINESS_LINK,
  app: { href: META_LINKS.developerApps, label: 'whatsapp.links.developerAppsLabel' },
  token: BUSINESS_LINK,
  payment: BUSINESS_LINK,
};

/**
 * Short setup checklist (A.7) with automatic checks for what the platform can see (credentials,
 * webhook handshake, approved templates) and links to Meta's panels and to the full guide.
 */
export function ChecklistCard({ account, templates }: { account: WhatsAppAccountDto | null; templates: WhatsAppTemplateDto[] | undefined }) {
  const t = useT();
  const manual = account?.mode === 'manual' ? account : null;
  const catalog = (templates ?? []).filter((tpl) => tpl.key !== 'custom');
  const done: Partial<Record<StepKey, boolean>> = {
    credentials: !!manual && manual.status !== 'disconnected' && !!manual.tokenLast4 && manual.hasAppSecret,
    webhook: !!manual?.webhookVerifiedAt,
    templates: catalog.length > 0 && catalog.every((tpl) => tpl.status === 'APPROVED'),
  };
  // Steps only the clinic can confirm on Meta's side count as done once the number works.
  const working = !!manual && manual.status === 'active';

  return (
    <Card as="section" padding="lg" className="flex flex-col gap-4" aria-labelledby="wa-checklist-title">
      <div>
        <h3 id="wa-checklist-title" className="text-base font-bold leading-snug">
          {t('whatsapp.checklist.title')}
        </h3>
        <p className="mt-1 text-[0.875rem] leading-relaxed text-text-muted">{t('whatsapp.checklist.description')}</p>
      </div>
      <ol className="flex flex-col gap-3">
        {CHECKLIST_STEPS.map((step, index) => {
          const auto = step in done;
          const ok = auto ? !!done[step] : working;
          const Icon = ok ? CircleCheck : CircleDashed;
          const link = STEP_LINKS[step];
          return (
            <li key={step} className="flex items-start gap-3">
              <Icon className={cn('mt-0.5 size-5 shrink-0', ok ? 'text-success-ink' : 'text-text-muted')} aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="text-[0.9375rem] font-semibold leading-snug">
                  <span className="sr-only">{ok ? t('whatsapp.checklist.done') : t('whatsapp.checklist.todo')}: </span>
                  {index + 1}. {t(`whatsapp.checklist.${step}`)}
                </p>
                <p className="mt-0.5 text-[0.8125rem] leading-relaxed text-text-muted">
                  {t(`whatsapp.checklist.${step}Hint`)}
                  {link ? (
                    <>
                      {' '}
                      <a href={link.href} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-semibold text-text underline underline-offset-2">
                        {t(link.label)}
                        <ExternalLink className="size-3" aria-hidden="true" />
                      </a>
                    </>
                  ) : null}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
      <a
        href={META_LINKS.guide}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-2 self-start text-[0.875rem] font-semibold underline underline-offset-2"
      >
        <BookOpen className="size-4" aria-hidden="true" />
        {t('whatsapp.checklist.guide')}
      </a>
    </Card>
  );
}
