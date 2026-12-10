import { Construction } from 'lucide-react';
import { useT } from '../i18n/I18nProvider';
import { EmptyState } from '../ui/feedback';
import { PageHeader } from '../ui/typography';

/**
 * Placeholder page used by module STUBS while a module is not implemented yet
 * (`<ModulePlaceholder eyebrow="journey.stub.eyebrow" title="journey.nav.patient" />`). Labels may be
 * i18n keys or text.
 */
export function ModulePlaceholder({ eyebrow, title }: { eyebrow?: string; title: string }) {
  const t = useT();
  const label = (s: string) => (t.has(s) ? t(s) : s);
  return (
    <div className="flex flex-col gap-8">
      <PageHeader eyebrow={eyebrow ? label(eyebrow) : undefined} title={label(title)} />
      <EmptyState
        icon={Construction}
        title={t('staff.placeholder.title')}
        description={t('staff.placeholder.description')}
        className="rounded-card border border-border bg-surface"
      />
    </div>
  );
}
