import { MODULE_CATALOG, type ModuleKey, type PlatformModuleDto, type TenantDetailDto } from '@jornada/shared';
import { Blocks, ChevronDown, Link2 } from 'lucide-react';
import { type ComponentType, useMemo, useState } from 'react';
import { errorMessage, isApiError } from '@/core/api';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { formatDateTime } from '@/core/lib/format';
import type { PlatformSettingsPanelProps } from '@/core/modules';
import { GenericSettingsForm, settingsErrorsFromDetails, stableStringify } from '@/core/settings';
import { Badge, Button, Card, ConfirmDialog, EmptyState, ErrorState, Notice, Skeleton, Switch, useToast } from '@/core/ui';
import { webModules } from '@/modules';
import { usePlatformModules, useUpdatePlatformModule } from '../queries';

const moduleName = (key: ModuleKey) => MODULE_CATALOG[key]?.name ?? key;

/** Why a module toggle is locked: missing dependencies (to enable) or enabled dependents (to disable). */
export function toggleLock(module: PlatformModuleDto, all: readonly PlatformModuleDto[]): { reason: 'dependencies' | 'dependents'; modules: ModuleKey[] } | null {
  const enabled = new Set(all.filter((m) => m.enabled).map((m) => m.key));
  if (!module.enabled) {
    const missing = module.dependsOn.filter((k) => !enabled.has(k));
    return missing.length > 0 ? { reason: 'dependencies', modules: missing } : null;
  }
  const blocking = module.dependents.filter((k) => enabled.has(k));
  return blocking.length > 0 ? { reason: 'dependents', modules: blocking } : null;
}

/**
 * Module-provided settings panel (`platform.settingsPanel`) with its own draft + save. A refused
 * save shows inline: field errors go to the panel (`errors`, keyed by setting) and the API message
 * stays under it as an alert until the draft changes.
 */
export function ModuleSettingsPanel({
  tenantId,
  module,
  Panel,
  onSave,
  saving,
}: {
  tenantId: string;
  module: PlatformModuleDto;
  Panel: ComponentType<PlatformSettingsPanelProps>;
  /** Saves the settings; rejects with the API error when refused. */
  onSave: (settings: Record<string, unknown>) => Promise<void>;
  saving: boolean;
}) {
  const t = useT();
  const [draft, setDraft] = useState<unknown>(module.settings);
  const [synced, setSynced] = useState(module.settings);
  const [failure, setFailure] = useState<{ message: string; fields: Record<string, string> } | null>(null);
  if (synced !== module.settings) {
    setSynced(module.settings);
    setDraft(module.settings);
  }
  const keys = useMemo(() => [...new Set([...Object.keys(module.defaults), ...Object.keys(module.settings)])], [module.defaults, module.settings]);
  const dirty = stableStringify(draft) !== stableStringify(module.settings);
  const change = (next: unknown) => {
    setDraft(next);
    setFailure(null);
  };
  const save = async () => {
    setFailure(null);
    try {
      await onSave(draft && typeof draft === 'object' ? (draft as Record<string, unknown>) : {});
    } catch (error) {
      setFailure({
        message: errorMessage(error, t('settings.modules.saveError')),
        fields: isApiError(error) ? settingsErrorsFromDetails(error.details, keys, t('settings.modules.forbiddenField')) : {},
      });
    }
  };
  return (
    <div className="flex flex-col gap-4">
      <Panel tenantId={tenantId} settings={draft} onChange={change} state={module.state ?? null} errors={failure?.fields} />
      {failure ? (
        <Notice tone="danger" title={t('settings.modules.saveError')}>
          {failure.message}
        </Notice>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        {dirty ? (
          <>
            <Badge tone="warning" size="sm" className="mr-auto">
              {t('settings.form.unsaved')}
            </Badge>
            <Button variant="ghost" onClick={() => change(module.settings)}>
              {t('settings.form.discard')}
            </Button>
          </>
        ) : null}
        <Button disabled={!dirty} loading={saving} onClick={() => void save()}>
          {t('common.save')}
        </Button>
      </div>
    </div>
  );
}

function ModuleRow({ tenant, module, all }: { tenant: TenantDetailDto; module: PlatformModuleDto; all: readonly PlatformModuleDto[] }) {
  const t = useT();
  const toast = useToast();
  const update = useUpdatePlatformModule(tenant.id);
  const [confirmOff, setConfirmOff] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const lock = toggleLock(module, all);
  const Panel = webModules.find((m) => m.key === module.key)?.platform?.settingsPanel;
  const keys = useMemo(() => [...new Set([...Object.keys(module.defaults), ...Object.keys(module.settings)])], [module.defaults, module.settings]);
  const settingsId = `module-settings-${module.key}`;

  const setEnabled = async (enabled: boolean) => {
    try {
      await update.mutateAsync({ key: module.key, body: { enabled } });
      setConfirmOff(false);
      toast.success(t(enabled ? 'platform.modules.enabled' : 'platform.modules.disabled', { module: module.name }));
    } catch (error) {
      toast.error(t('platform.modules.toggleError'), errorMessage(error));
    }
  };

  const saveSettings = async (settings: Record<string, unknown>) => {
    setServerErrors({});
    try {
      await update.mutateAsync({ key: module.key, body: { settings } });
      toast.success(t('settings.modules.saved', { module: module.name }));
    } catch (error) {
      if (isApiError(error)) setServerErrors(settingsErrorsFromDetails(error.details, keys, t('settings.modules.forbiddenField')));
      toast.error(t('settings.modules.saveError'), errorMessage(error));
      throw error;
    }
  };

  return (
    <Card as="article" padding="none" aria-labelledby={`module-${module.key}`}>
      <div className="flex flex-col gap-4 p-5 sm:flex-row sm:items-start sm:justify-between sm:p-6">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id={`module-${module.key}`} className="text-base font-bold">
              {module.name}
            </h2>
            <Badge tone={module.enabled ? 'success' : 'neutral'} size="sm">
              {module.enabled ? t('platform.modules.on') : t('platform.modules.off')}
            </Badge>
          </div>
          <p className="mt-1 text-sm leading-relaxed text-text-muted">{module.description}</p>
          {module.dependsOn.length > 0 ? (
            <p className="mt-2 inline-flex items-center gap-1.5 text-[0.8125rem] text-text-muted">
              <Link2 className="size-3.5" aria-hidden="true" />
              {t('platform.modules.dependsOn', { modules: module.dependsOn.map(moduleName).join(', ') })}
            </p>
          ) : null}
        </div>
        <div className="flex shrink-0 flex-col items-start gap-1 sm:items-end">
          <Switch
            aria-label={t('platform.modules.toggle', { module: module.name })}
            checked={module.enabled}
            disabled={lock !== null || update.isPending}
            onCheckedChange={(checked) => (checked ? void setEnabled(true) : setConfirmOff(true))}
          />
          {module.updatedAt ? (
            <span className="text-[0.75rem] text-text-muted">{t('platform.modules.updatedAt', { date: formatDateTime(module.updatedAt, tenant.timezone) })}</span>
          ) : null}
        </div>
      </div>

      {lock ? (
        <Notice tone="neutral" className="mx-5 mb-5 sm:mx-6" role="status">
          {lock.reason === 'dependencies'
            ? t('platform.modules.lockedDependencies', { modules: lock.modules.map(moduleName).join(', ') })
            : t('platform.modules.lockedDependents', { modules: lock.modules.map(moduleName).join(', ') })}
        </Notice>
      ) : null}

      <div className="border-t border-border">
        <button
          type="button"
          aria-expanded={showSettings}
          aria-controls={settingsId}
          onClick={() => setShowSettings((v) => !v)}
          className="flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left text-sm font-semibold hover:bg-surface-muted/60 sm:px-6"
        >
          <span>
            {t('platform.modules.settings')}
            <span className="ml-2 font-normal text-text-muted">{t.plural('platform.modules.settingsCount', keys.length)}</span>
          </span>
          <ChevronDown className={cn('size-4 text-text-muted transition-transform', showSettings && 'rotate-180')} aria-hidden="true" />
        </button>
        {showSettings ? (
          <div id={settingsId} className="border-t border-border p-5 sm:p-6">
            {Panel ? (
              <ModuleSettingsPanel tenantId={tenant.id} module={module} Panel={Panel} onSave={saveSettings} saving={update.isPending} />
            ) : (
              <GenericSettingsForm
                moduleKey={module.key}
                values={module.settings}
                defaults={module.defaults}
                keys={keys}
                onSubmit={saveSettings}
                serverErrors={serverErrors}
                submitting={update.isPending}
                emptyText={t('platform.modules.noSettings')}
                fieldBadge={(key) =>
                  module.clinicEditableSettings.includes(key) ? (
                    <Badge tone="info" size="sm">
                      {t('platform.modules.clinicEditable')}
                    </Badge>
                  ) : null
                }
              />
            )}
          </div>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirmOff}
        onOpenChange={setConfirmOff}
        title={t('platform.modules.disableTitle', { module: module.name })}
        description={t('platform.modules.disableDescription', { clinic: tenant.name })}
        confirmLabel={t('platform.modules.disableConfirm')}
        confirmVariant="danger"
        loading={update.isPending}
        onConfirm={() => void setEnabled(false)}
      />
    </Card>
  );
}

/** “Módulos”: catalog with enable switch (respecting `dependsOn`) and the settings editor of each module. */
export function TenantModulesTab({ tenant }: { tenant: TenantDetailDto }) {
  const t = useT();
  const query = usePlatformModules(tenant.id);

  if (query.isPending) {
    return (
      <div className="flex flex-col gap-4" aria-busy="true">
        <Skeleton className="h-36 rounded-card" />
        <Skeleton className="h-36 rounded-card" />
        <Skeleton className="h-36 rounded-card" />
      </div>
    );
  }
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} className="rounded-card border border-border bg-surface" />;
  if (query.data.items.length === 0) {
    return <EmptyState icon={Blocks} title={t('platform.modules.empty')} className="rounded-card border border-border bg-surface" />;
  }
  return (
    <section aria-label={t('platform.tenant.tab.modules')} className="flex flex-col gap-4">
      <p className="text-sm text-text-muted">{t('platform.modules.description')}</p>
      {query.data.items.map((module) => (
        <ModuleRow key={module.key} tenant={tenant} module={module} all={query.data.items} />
      ))}
    </section>
  );
}
