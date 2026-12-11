import { type TenantDetailDto, type ThemeConfig, ThemeConfigSchema } from '@jornada/shared';
import { Eye } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useBlocker, useSearchParams } from 'react-router';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { Badge, Button, ConfirmDialog, Sheet, useToast } from '@/core/ui';
import { useSaveTheme, useTenantAssets } from '../queries';
import { AssetsEditor } from './AssetsEditor';
import { isDirty, previewTheme, restoreDefaults, validateDraft } from './draft';
import { BrandSection, ColorsSection, PresetsSection, PwaSection, ShapeSection, TypographySection } from './sections';
import { TextsEditor } from './TextsEditor';
import { ThemePreview } from './ThemePreview';

const SECTIONS = ['presets', 'brand', 'colors', 'typography', 'shape', 'pwa', 'texts', 'assets'] as const;
type SectionId = (typeof SECTIONS)[number];

/** Draft error path → editor section (to jump to the first invalid field on save). */
function sectionOf(path: string): SectionId {
  if (path.startsWith('brand.')) return 'brand';
  if (path.startsWith('colors.')) return 'colors';
  if (path.startsWith('typography.')) return 'typography';
  if (path.startsWith('shape.')) return 'shape';
  if (path.startsWith('pwa.')) return 'pwa';
  if (path.startsWith('copy.')) return 'texts';
  return 'presets';
}

function parseSection(value: string | null): SectionId {
  return value && (SECTIONS as readonly string[]).includes(value) ? (value as SectionId) : 'presets';
}

/**
 * “Aparência”: complete theme editor with a live preview. The draft lives only here: the preview
 * applies it through scoped CSS variables, “Salvar” sends `PUT /theme`, “Descartar” resets it, and
 * leaving with unsaved changes asks for confirmation (in-app navigation and tab close).
 */
export default function ThemeEditor({ tenant }: { tenant: TenantDetailDto }) {
  const t = useT();
  const toast = useToast();
  const save = useSaveTheme(tenant.id);
  const assetsQuery = useTenantAssets(tenant.id, tenant.assets);
  const assets = assetsQuery.data?.items ?? tenant.assets;
  const [params, setParams] = useSearchParams();
  const section = parseSection(params.get('secao'));
  const [previewOpen, setPreviewOpen] = useState(false);

  const saved = tenant.theme;
  const [draft, setDraft] = useState<ThemeConfig>(saved);
  const [syncedFrom, setSyncedFrom] = useState(saved);
  const dirty = isDirty(draft, saved);
  if (syncedFrom !== saved) {
    // Saved theme changed (after save / refetch): adopt it unless the operator has pending edits.
    setSyncedFrom(saved);
    if (!isDirty(draft, syncedFrom)) setDraft(saved);
  }

  const errors = useMemo(() => validateDraft(draft), [draft]);
  const errorSections = useMemo(() => new Set(Object.keys(errors).map(sectionOf)), [errors]);
  const preview = useMemo(() => previewTheme(draft, saved), [draft, saved]);
  const fontsHref = preview.typography.googleFontsUrl;
  const assetUrl = (kind: string) => assets.find((a) => a.kind === kind)?.url ?? null;

  // Unsaved changes: block in-app navigation to another page (section switches stay on the page)…
  const blocker = useBlocker(({ currentLocation, nextLocation }) => dirty && currentLocation.pathname !== nextLocation.pathname);
  // …and warn on tab close / reload.
  useEffect(() => {
    if (!dirty) return;
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [dirty]);

  const goTo = (id: SectionId) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (id === 'presets') next.delete('secao');
        else next.set('secao', id);
        return next;
      },
      { replace: true },
    );

  const onSave = async () => {
    const parsed = ThemeConfigSchema.safeParse(draft);
    if (!parsed.success) {
      const first = Object.keys(errors)[0];
      if (first) goTo(sectionOf(first));
      toast.error(t('platform.theme.invalid'));
      return;
    }
    try {
      const result = await save.mutateAsync(parsed.data);
      setDraft(result.theme);
      toast.success(t('platform.theme.saved'), t('platform.theme.savedHint'));
    } catch (error) {
      toast.error(t('platform.theme.saveError'), errorMessage(error));
    }
  };

  const sectionProps = { draft, errors, onChange: setDraft };
  const previewNode = (
    <ThemePreview theme={preview} fontsHref={fontsHref} logoUrl={assetUrl('logo')} logoDarkUrl={assetUrl('logo_dark')} />
  );

  return (
    <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="flex min-w-0 flex-col gap-5">
        <nav aria-label={t('platform.theme.sections')} className="scrollbar-none -mx-1 flex gap-1.5 overflow-x-auto px-1 py-1">
          {SECTIONS.map((id) => (
            <button
              key={id}
              type="button"
              onClick={() => goTo(id)}
              aria-current={section === id ? 'page' : undefined}
              className={cn(
                'relative inline-flex h-9 shrink-0 items-center rounded-control px-3.5 text-[0.8125rem] font-semibold transition-colors',
                section === id ? 'bg-primary text-primary-fg' : 'border border-border bg-surface text-text-muted hover:text-text',
              )}
            >
              {t(`platform.theme.section.${id}`)}
              {errorSections.has(id) ? (
                <span className="ml-1.5 size-2 rounded-full bg-danger" aria-label={t('platform.theme.sectionHasErrors')} />
              ) : null}
            </button>
          ))}
        </nav>

        {section === 'presets' ? <PresetsSection {...sectionProps} onRestore={() => setDraft(restoreDefaults(draft))} /> : null}
        {section === 'brand' ? <BrandSection {...sectionProps} /> : null}
        {section === 'colors' ? <ColorsSection {...sectionProps} /> : null}
        {section === 'typography' ? <TypographySection {...sectionProps} /> : null}
        {section === 'shape' ? <ShapeSection {...sectionProps} /> : null}
        {section === 'pwa' ? <PwaSection {...sectionProps} iconUrl={assetUrl('icon_192')} /> : null}
        {section === 'texts' ? <TextsEditor {...sectionProps} /> : null}
        {section === 'assets' ? <AssetsEditor tenantId={tenant.id} assets={assets} theme={preview} /> : null}

        {/* Save bar (sticky at the bottom of the viewport while editing). */}
        <div className="sticky bottom-0 z-20 -mx-1 flex flex-wrap items-center gap-2 rounded-card border border-border bg-surface/95 px-4 py-3 sm:gap-3 shadow-lg backdrop-blur">
          <span className="flex w-full items-center gap-2 text-sm sm:mr-auto sm:w-auto">
            {dirty ? (
              <Badge tone="warning" size="sm">
                {t('settings.form.unsaved')}
              </Badge>
            ) : (
              <span className="text-text-muted">{t('platform.theme.allSaved')}</span>
            )}
            {Object.keys(errors).length > 0 ? (
              <span className="text-[0.8125rem] font-medium text-danger-ink">{t.plural('platform.theme.errorCount', Object.keys(errors).length)}</span>
            ) : null}
          </span>
          <Button variant="secondary" size="sm" leftIcon={Eye} className="mr-auto sm:mr-0 xl:hidden" onClick={() => setPreviewOpen(true)}>
            <span className="max-sm:sr-only">{t('platform.preview.show')}</span>
          </Button>
          <Button variant="ghost" size="sm" disabled={!dirty || save.isPending} onClick={() => setDraft(saved)}>
            {t('settings.form.discard')}
          </Button>
          <Button size="sm" disabled={!dirty} loading={save.isPending} onClick={() => void onSave()}>
            {t('platform.theme.save')}
          </Button>
        </div>
      </div>

      <aside aria-label={t('platform.preview.title')} className="hidden min-w-0 xl:sticky xl:top-24 xl:block">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 className="text-base font-bold">{t('platform.preview.title')}</h2>
          {dirty ? (
            <Badge tone="warning" size="sm">
              {t('platform.preview.draft')}
            </Badge>
          ) : null}
        </div>
        <div className="scrollbar-none max-h-[calc(100dvh-9rem)] overflow-y-auto rounded-card bg-surface-muted p-4">{previewNode}</div>
        <p className="mt-2 text-[0.8125rem] text-text-muted">{t('platform.preview.hint')}</p>
      </aside>

      <Sheet open={previewOpen} onOpenChange={setPreviewOpen} side="right" title={t('platform.preview.title')} description={t('platform.preview.hint')} widthClassName="md:max-w-xl">
        {previewOpen ? previewNode : null}
      </Sheet>

      <ConfirmDialog
        open={blocker.state === 'blocked'}
        onOpenChange={(open) => {
          if (!open && blocker.state === 'blocked') blocker.reset();
        }}
        title={t('platform.theme.leaveTitle')}
        description={t('platform.theme.leaveDescription')}
        confirmLabel={t('platform.theme.leaveConfirm')}
        cancelLabel={t('platform.theme.leaveCancel')}
        confirmVariant="danger"
        onConfirm={() => blocker.state === 'blocked' && blocker.proceed()}
      />
    </div>
  );
}
