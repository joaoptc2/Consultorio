import type { ClinicModuleDto } from '@jornada/shared';
import { Blocks, ChevronRight } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { errorMessage, isApiError } from '@/core/api';
import { useT } from '@/core/i18n';
import { navLabel } from '@/core/layouts';
import { collectSettings, useEnabledModules } from '@/core/modules';
import { GenericSettingsForm, settingsErrorsFromDetails } from '@/core/settings';
import { Card, EmptyState, ErrorState, Skeleton, useToast } from '@/core/ui';
import { useAdminModules, useUpdateAdminModuleSettings } from '../queries';
import { SettingsSectionHeader } from './Settings';

/**
 * One enabled module: description, links to its settings pages and the clinic-editable fields —
 * the generic form only when no page of the module declares `editsModuleSettings`.
 */
function ModuleCard({ module }: { module: ClinicModuleDto }) {
  const t = useT();
  const toast = useToast();
  const modules = useEnabledModules();
  const pages = useMemo(() => collectSettings(modules).filter((entry) => entry.moduleKey === module.key), [modules, module.key]);
  const ownPage = pages.find((entry) => entry.editsModuleSettings);
  const update = useUpdateAdminModuleSettings();
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});

  const submit = async (patch: Record<string, unknown>) => {
    setServerErrors({});
    try {
      await update.mutateAsync({ key: module.key, patch });
      toast.success(t('settings.modules.saved', { module: module.name }));
    } catch (error) {
      if (isApiError(error)) {
        setServerErrors(settingsErrorsFromDetails(error.details, module.clinicEditableSettings, t('settings.modules.forbiddenField')));
      }
      toast.error(t('settings.modules.saveError'), errorMessage(error));
    }
  };

  return (
    <Card padding="lg" as="article" aria-labelledby={`module-${module.key}`}>
      <div className="mb-5 flex flex-col gap-1">
        <h3 id={`module-${module.key}`} className="text-base font-bold">
          {module.name}
        </h3>
        <p className="text-sm leading-relaxed text-text-muted">{module.description}</p>
      </div>
      {pages.length > 0 ? (
        <ul className="mb-5 flex flex-col divide-y divide-border rounded-input border border-border">
          {pages.map((entry) => (
            <li key={entry.id}>
              <Link
                to={`/painel/configuracoes/${entry.path}`}
                className="flex min-h-12 items-center justify-between gap-3 px-4 text-sm font-semibold hover:bg-surface-muted/60"
              >
                {navLabel(t, entry.label)}
                <ChevronRight className="size-4 text-text-muted" aria-hidden="true" />
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
      {ownPage ? (
        // The module edits its clinic settings on its own page (pt-BR labels, proper controls).
        <p className="text-sm leading-relaxed text-text-muted">{t('settings.modules.ownPage', { page: navLabel(t, ownPage.label) })}</p>
      ) : (
        <GenericSettingsForm
          moduleKey={module.key}
          values={module.settings}
          keys={module.clinicEditableSettings}
          onSubmit={submit}
          serverErrors={serverErrors}
          submitting={update.isPending}
          emptyText={t('settings.modules.noEditable')}
        />
      )}
    </Card>
  );
}

/** `/painel/configuracoes/modulos` — enabled modules and their clinic-editable settings (own page or generic form). */
export default function ModulesSettingsPage() {
  const t = useT();
  const query = useAdminModules();

  return (
    <section className="flex flex-col gap-6">
      <SettingsSectionHeader title={t('settings.modules.title')} description={t('settings.modules.description')} />
      {query.isPending ? (
        <div className="flex flex-col gap-4" aria-busy="true">
          <Skeleton className="h-40 rounded-card" />
          <Skeleton className="h-40 rounded-card" />
        </div>
      ) : query.isError ? (
        <Card>
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : query.data.items.length === 0 ? (
        <Card>
          <EmptyState icon={Blocks} title={t('settings.modules.empty.title')} description={t('settings.modules.empty.description')} />
        </Card>
      ) : (
        query.data.items.map((module) => <ModuleCard key={module.key} module={module} />)
      )}
    </section>
  );
}
