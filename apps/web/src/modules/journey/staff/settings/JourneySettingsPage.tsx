/**
 * `/painel/configuracoes/jornada` — journey catalog of the clinic: procedures and journey templates
 * (`journey.templates.manage`). The template editor opens with `?modelo=<id>`. Module preferences
 * (reminders, exam window…) live in “Módulos” (generic form).
 */
import { SlidersHorizontal } from 'lucide-react';
import { Link, useSearchParams } from 'react-router';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { EmptyState, Notice, buttonClasses } from '@/core/ui';
import { ProceduresCard } from './ProceduresCard';
import { TemplateEditor } from './TemplateEditor';
import { TemplatesCard } from './TemplatesCard';

export const TEMPLATE_PARAM = 'modelo';

export default function JourneySettingsPage() {
  const t = useT();
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const templateId = params.get(TEMPLATE_PARAM);

  if (!can('journey.templates.manage')) {
    return <EmptyState compact title={t('journey.forbidden.title')} description={t('journey.forbidden.description')} />;
  }

  const openTemplate = (id: string | null) => {
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (id) next.set(TEMPLATE_PARAM, id);
        else next.delete(TEMPLATE_PARAM);
        return next;
      },
      { replace: false },
    );
    if (typeof window.scrollTo === 'function') window.scrollTo({ top: 0 });
  };

  if (templateId) return <TemplateEditor templateId={templateId} onBack={() => openTemplate(null)} />;

  return (
    <div className="flex flex-col gap-6">
      <p className="-mt-2 max-w-2xl text-[0.9375rem] leading-relaxed text-text-muted">{t('journey.config.intro')}</p>
      <TemplatesCard onEdit={(id) => openTemplate(id)} />
      <ProceduresCard />
      <Notice
        tone="neutral"
        icon={SlidersHorizontal}
        title={t('journey.config.preferences.title')}
        action={
          <Link to="/painel/configuracoes/modulos" className={buttonClasses({ variant: 'secondary', size: 'sm' })}>
            {t('journey.config.preferences.link')}
          </Link>
        }
      >
        {t('journey.config.preferences.description')}
      </Notice>
    </div>
  );
}
