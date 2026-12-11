import { type ThemeColorKey, type ThemeConfig, iconInitials } from '@jornada/shared';
import { Check, RotateCcw, TriangleAlert } from 'lucide-react';
import { type ReactNode, useId, useState } from 'react';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { Button, ColorInput, Input, Notice, SegmentedControl, Select, Switch } from '@/core/ui';
import {
  COLOR_GROUPS,
  FONT_PRESETS,
  THEME_PRESETS,
  applyThemePreset,
  contrastWarnings,
  firstFamily,
  matchingPreset,
  typographyFromPresets,
  typographyMode,
} from './draft';

export type DraftErrors = Record<string, string>;

export interface SectionProps {
  draft: ThemeConfig;
  errors: DraftErrors;
  onChange: (next: ThemeConfig) => void;
}

/** Section card with title + description. */
export function EditorSection({ title, description, children, aside }: { title: string; description?: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="flex flex-col gap-5 rounded-card border border-border bg-surface p-5 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
        <div className="min-w-0">
          <h2 className="text-base font-bold">{title}</h2>
          {description ? <p className="mt-1 text-sm leading-relaxed text-text-muted">{description}</p> : null}
        </div>
        {aside ? <div className="-ml-3 shrink-0 sm:ml-0">{aside}</div> : null}
      </div>
      {children}
    </section>
  );
}

/** Native range input styled with theme tokens (value shown next to the label). */
export function RangeField({
  label,
  value,
  min,
  max,
  step = 1,
  unit = 'px',
  onChange,
  hint,
  disabled,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (value: number) => void;
  hint?: string;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <label htmlFor={id} className="text-sm font-semibold">
          {label}
        </label>
        <output htmlFor={id} className="font-mono text-[0.8125rem] text-text-muted">
          {value}
          {unit}
        </output>
      </div>
      <input
        id={id}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-2 w-full cursor-pointer accent-primary disabled:cursor-not-allowed disabled:opacity-50"
      />
      {hint ? <p className="text-[0.8125rem] text-text-muted">{hint}</p> : null}
    </div>
  );
}

// ------------------------------------------------------------------ presets

export function PresetsSection({ draft, onChange, onRestore }: SectionProps & { onRestore: () => void }) {
  const t = useT();
  const current = matchingPreset(draft);
  return (
    <EditorSection
      title={t('platform.theme.section.presets')}
      description={t('platform.theme.presets.description')}
      aside={
        <Button size="sm" variant="ghost" leftIcon={RotateCcw} onClick={onRestore}>
          {t('platform.theme.restoreDefaults')}
        </Button>
      }
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {THEME_PRESETS.map((preset) => {
          const active = current === preset.id;
          const c = preset.look.colors;
          return (
            <button
              key={preset.id}
              type="button"
              onClick={() => onChange(applyThemePreset(draft, preset.id))}
              aria-pressed={active}
              className={cn(
                'flex flex-col gap-3 rounded-input border p-4 text-left transition-colors hover:bg-surface-muted/60',
                active ? 'border-primary ring-1 ring-primary' : 'border-border',
              )}
            >
              {/* Swatches show the preset's own colors (data, not brand constants of the app). */}
              <span className="flex h-12 overflow-hidden rounded-[min(0.625rem,var(--jr-radius-input))] border border-border" aria-hidden="true">
                {[c.bg, c.surface, c.primary, c.accent, c.sidebarBg].map((color, i) => (
                  <span key={i} className="flex-1" style={{ background: color }} />
                ))}
              </span>
              <span className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold">{t(`platform.theme.preset.${preset.id}`)}</span>
                {active ? <Check className="size-4 text-success-ink" aria-label={t('platform.theme.presets.active')} /> : null}
              </span>
              <span className="text-[0.8125rem] leading-snug text-text-muted">
                {t(`platform.theme.preset.${preset.id}.description`)} · {firstFamily(preset.look.typography.fontHeading)}
              </span>
            </button>
          );
        })}
      </div>
      <p className="text-[0.8125rem] text-text-muted">{t('platform.theme.presets.keeps')}</p>
    </EditorSection>
  );
}


// ------------------------------------------------------------------ brand

const WEIGHTS = [300, 400, 500, 600, 700, 800, 900];

export function BrandSection({ draft, errors, onChange }: SectionProps) {
  const t = useT();
  const { brand } = draft;
  const setBrand = (patch: Partial<ThemeConfig['brand']>) => onChange({ ...draft, brand: { ...brand, ...patch } });
  const setWordmark = (patch: Partial<ThemeConfig['brand']['wordmark']>) => setBrand({ wordmark: { ...brand.wordmark, ...patch } });
  const spacing = Number.parseFloat(brand.wordmark.letterSpacing);
  return (
    <EditorSection title={t('platform.theme.section.brand')} description={t('platform.theme.brand.description')}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input
          className="sm:col-span-2"
          label={t('platform.theme.brand.name')}
          hint={t('platform.theme.brand.nameHint')}
          value={brand.name}
          maxLength={80}
          onChange={(e) => setBrand({ name: e.target.value })}
          error={errors['brand.name']}
        />
        <Input
          label={t('platform.theme.brand.shortName')}
          hint={t('platform.theme.brand.shortNameHint')}
          value={brand.shortName}
          maxLength={30}
          onChange={(e) => setBrand({ shortName: e.target.value })}
          error={errors['brand.shortName']}
        />
        <Input
          label={t('platform.theme.brand.wordmark')}
          hint={t('platform.theme.brand.wordmarkHint')}
          value={brand.wordmark.text}
          maxLength={60}
          onChange={(e) => setWordmark({ text: e.target.value })}
          error={errors['brand.wordmark.text']}
        />
      </div>

      <div className="flex min-h-20 items-center justify-center rounded-input border border-dashed border-border bg-bg px-4 py-6">
        <span
          className="truncate text-xl"
          translate="no"
          // Live sample of the wordmark settings being edited.
          style={{
            letterSpacing: errors['brand.wordmark.letterSpacing'] ? undefined : brand.wordmark.letterSpacing,
            fontWeight: brand.wordmark.weight,
            textTransform: brand.wordmark.uppercase ? 'uppercase' : 'none',
          }}
        >
          {brand.wordmark.text || brand.name}
        </span>
      </div>

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2">
        <RangeField
          label={t('platform.theme.brand.letterSpacing')}
          value={Number.isFinite(spacing) ? spacing : 0}
          min={0}
          max={0.6}
          step={0.01}
          unit="em"
          onChange={(v) => setWordmark({ letterSpacing: `${Number(v.toFixed(2))}em` })}
        />
        <Select
          label={t('platform.theme.brand.weight')}
          value={String(brand.wordmark.weight)}
          onChange={(e) => setWordmark({ weight: Number(e.target.value) })}
          options={WEIGHTS.map((w) => ({ value: String(w), label: t(`platform.theme.weight.${w}`) }))}
        />
      </div>
      <Switch
        label={t('platform.theme.brand.uppercase')}
        checked={brand.wordmark.uppercase}
        onCheckedChange={(uppercase) => setWordmark({ uppercase })}
      />
    </EditorSection>
  );
}

// ------------------------------------------------------------------ colors

export function ColorsSection({ draft, errors, onChange }: SectionProps) {
  const t = useT();
  const setColor = (key: ThemeColorKey, value: string) => onChange({ ...draft, colors: { ...draft.colors, [key]: value } });
  const warnings = contrastWarnings(draft.colors);
  return (
    <EditorSection title={t('platform.theme.section.colors')} description={t('platform.theme.colors.description')}>
      {warnings.length > 0 ? (
        <Notice tone="warning" icon={TriangleAlert} title={t('platform.theme.contrast.title')}>
          <ul className="mt-1 flex flex-col gap-0.5">
            {warnings.map((w) => (
              <li key={`${w.fg}-${w.bg}`}>
                {t('platform.theme.contrast.pair', {
                  fg: t(`platform.theme.color.${w.fg}`),
                  bg: t(`platform.theme.color.${w.bg}`),
                  ratio: w.ratio.toLocaleString('pt-BR'),
                  min: w.min.toLocaleString('pt-BR'),
                })}
              </li>
            ))}
          </ul>
        </Notice>
      ) : null}
      {COLOR_GROUPS.map((group) => (
        <fieldset key={group.id} className="flex flex-col gap-3">
          <legend className="mb-1">
            <span className="block text-sm font-bold">{t(`platform.theme.colorGroup.${group.id}`)}</span>
            <span className="block text-[0.8125rem] text-text-muted">{t(`platform.theme.colorGroup.${group.id}.hint`)}</span>
          </legend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {group.keys.map((key) => (
              <ColorInput
                key={key}
                compact
                label={t(`platform.theme.color.${key}`)}
                value={draft.colors[key]}
                onChange={(value) => setColor(key, value)}
                error={errors[`colors.${key}`]}
              />
            ))}
          </div>
        </fieldset>
      ))}
    </EditorSection>
  );
}

// ------------------------------------------------------------------ typography

export function TypographySection({ draft, errors, onChange }: SectionProps) {
  const t = useT();
  const { typography } = draft;
  const detected = typographyMode(typography);
  // “Personalizada” can also be chosen while the fonts still match a preset (to edit them as text).
  const [forceCustom, setForceCustom] = useState(false);
  const mode = forceCustom ? ({ mode: 'custom' } as const) : detected;
  const setTypography = (patch: Partial<ThemeConfig['typography']>) => onChange({ ...draft, typography: { ...typography, ...patch } });
  const bodyOptions = FONT_PRESETS.map((p) => ({ value: p.id, label: `${p.family} · ${t(`platform.theme.fontCategory.${p.category}`)}` }));

  return (
    <EditorSection title={t('platform.theme.section.typography')} description={t('platform.theme.typography.description')}>
      <SegmentedControl
        size="md"
        aria-label={t('platform.theme.typography.mode')}
        value={mode.mode}
        onChange={(value) => {
          if (value === 'custom') {
            setForceCustom(true);
            return;
          }
          setForceCustom(false);
          // Back to presets: keep the current fonts when they are presets, else start from the default.
          if (detected.mode === 'custom') onChange({ ...draft, typography: typographyFromPresets('montserrat', null, typography) });
        }}
        options={[
          { value: 'presets', label: t('platform.theme.typography.presets') },
          { value: 'custom', label: t('platform.theme.typography.custom') },
        ]}
        className="w-fit"
      />

      {mode.mode === 'presets' ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Select
            label={t('platform.theme.typography.body')}
            hint={t('platform.theme.typography.bodyHint')}
            value={mode.bodyId}
            options={bodyOptions}
            onChange={(e) => onChange({ ...draft, typography: typographyFromPresets(e.target.value, mode.headingId, typography) })}
          />
          <Select
            label={t('platform.theme.typography.heading')}
            hint={t('platform.theme.typography.headingHint')}
            value={mode.headingId ?? ''}
            options={[{ value: '', label: t('platform.theme.typography.sameAsBody') }, ...bodyOptions]}
            onChange={(e) => onChange({ ...draft, typography: typographyFromPresets(mode.bodyId, e.target.value || null, typography) })}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-4">
          <Input
            label={t('platform.theme.typography.fontsUrl')}
            hint={t('platform.theme.typography.fontsUrlHint')}
            placeholder="https://fonts.googleapis.com/css2?family=…"
            value={typography.googleFontsUrl ?? ''}
            spellCheck={false}
            autoCapitalize="none"
            onChange={(e) => setTypography({ googleFontsUrl: e.target.value.trim() === '' ? null : e.target.value })}
            error={errors['typography.googleFontsUrl']}
            inputClassName="font-mono text-[0.8125rem]"
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Input
              label={t('platform.theme.typography.bodyStack')}
              hint={t('platform.theme.typography.stackHint')}
              value={typography.fontSans}
              spellCheck={false}
              onChange={(e) => setTypography({ fontSans: e.target.value })}
              error={errors['typography.fontSans']}
              inputClassName="font-mono text-[0.8125rem]"
            />
            <Input
              label={t('platform.theme.typography.headingStack')}
              value={typography.fontHeading}
              spellCheck={false}
              onChange={(e) => setTypography({ fontHeading: e.target.value })}
              error={errors['typography.fontHeading']}
              inputClassName="font-mono text-[0.8125rem]"
            />
          </div>
        </div>
      )}

      <RangeField
        label={t('platform.theme.typography.baseSize')}
        hint={t('platform.theme.typography.baseSizeHint')}
        value={typography.baseSize}
        min={14}
        max={19}
        onChange={(baseSize) => setTypography({ baseSize })}
      />
    </EditorSection>
  );
}

// ------------------------------------------------------------------ shape

const PILL = 999;

export function ShapeSection({ draft, onChange }: SectionProps) {
  const t = useT();
  const { shape } = draft;
  const setShape = (patch: Partial<ThemeConfig['shape']>) => onChange({ ...draft, shape: { ...shape, ...patch } });
  const pill = shape.radiusControl >= 100;
  return (
    <EditorSection title={t('platform.theme.section.shape')} description={t('platform.theme.shape.description')}>
      <RangeField label={t('platform.theme.shape.card')} value={shape.radiusCard} min={0} max={36} onChange={(radiusCard) => setShape({ radiusCard })} />
      <RangeField label={t('platform.theme.shape.input')} value={shape.radiusInput} min={0} max={28} onChange={(radiusInput) => setShape({ radiusInput })} />
      <div className="flex flex-col gap-3">
        <RangeField
          label={t('platform.theme.shape.control')}
          value={pill ? 28 : shape.radiusControl}
          min={0}
          max={28}
          disabled={pill}
          onChange={(radiusControl) => setShape({ radiusControl })}
          hint={pill ? t('platform.theme.shape.pillHint') : undefined}
        />
        <Switch
          label={t('platform.theme.shape.pill')}
          checked={pill}
          onCheckedChange={(checked) => setShape({ radiusControl: checked ? PILL : 12 })}
        />
      </div>
    </EditorSection>
  );
}

// ------------------------------------------------------------------ pwa

/** Font size of the initials, as a fraction of the icon (same scale as the API icon generator). */
const ICON_INITIALS_SCALE = { 1: 0.5, 2: 0.4, 3: 0.32 } as const;

/**
 * Sample of the installed app icon. With an uploaded icon: the real generated `icon_192`. Without
 * one: the same default icon the server generates (`iconInitials` in `primaryFg` over `primary`,
 * rounded 22%), so the operator previews what the phone will actually show.
 */
export function PwaIconSample({ draft, errors, iconUrl }: { draft: ThemeConfig; errors: DraftErrors; iconUrl?: string | null }) {
  const box = 'flex size-14 shrink-0 items-center justify-center overflow-hidden rounded-[22%]';
  if (iconUrl) {
    return (
      <span className={cn(box, 'border border-border')} style={{ background: errors['pwa.backgroundColor'] ? undefined : draft.pwa.backgroundColor }}>
        <img src={iconUrl} alt="" className="size-full object-cover" />
      </span>
    );
  }
  const initials = iconInitials(draft);
  const chars = Math.min(3, Math.max(1, [...initials].length)) as 1 | 2 | 3;
  const colorsValid = !errors['colors.primary'] && !errors['colors.primaryFg'];
  return (
    <span
      data-testid="pwa-icon-sample"
      className={cn(box, 'bg-primary font-bold text-primary-fg')}
      style={{
        fontSize: `${56 * ICON_INITIALS_SCALE[chars]}px`,
        ...(colorsValid ? { background: draft.colors.primary, color: draft.colors.primaryFg } : {}),
      }}
      aria-hidden="true"
      translate="no"
    >
      {initials}
    </span>
  );
}

export function PwaSection({ draft, errors, onChange, iconUrl }: SectionProps & { iconUrl?: string | null }) {
  const t = useT();
  const { pwa } = draft;
  const setPwa = (patch: Partial<ThemeConfig['pwa']>) => onChange({ ...draft, pwa: { ...pwa, ...patch } });
  return (
    <EditorSection title={t('platform.theme.section.pwa')} description={t('platform.theme.pwa.description')}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Input
          label={t('platform.theme.pwa.appName')}
          hint={t('platform.theme.pwa.appNameHint')}
          value={pwa.appName}
          maxLength={60}
          onChange={(e) => setPwa({ appName: e.target.value })}
          error={errors['pwa.appName']}
        />
        <Input
          label={t('platform.theme.pwa.shortName')}
          hint={t('platform.theme.pwa.shortNameHint')}
          value={pwa.shortName}
          maxLength={20}
          onChange={(e) => setPwa({ shortName: e.target.value })}
          error={errors['pwa.shortName']}
        />
        <ColorInput
          label={t('platform.theme.pwa.themeColor')}
          hint={t('platform.theme.pwa.themeColorHint')}
          value={pwa.themeColor}
          onChange={(themeColor) => setPwa({ themeColor })}
          error={errors['pwa.themeColor']}
        />
        <ColorInput
          label={t('platform.theme.pwa.backgroundColor')}
          hint={t('platform.theme.pwa.backgroundColorHint')}
          value={pwa.backgroundColor}
          onChange={(backgroundColor) => setPwa({ backgroundColor })}
          error={errors['pwa.backgroundColor']}
        />
      </div>
      <div className="flex items-center gap-4 rounded-input bg-surface-muted p-4">
        {/* Home-screen sample: icon + short name as the phone shows it. */}
        <PwaIconSample draft={draft} errors={errors} iconUrl={iconUrl} />
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{pwa.shortName || '—'}</p>
          <p className="text-[0.8125rem] text-text-muted">{t('platform.theme.pwa.sample')}</p>
        </div>
      </div>
    </EditorSection>
  );
}
