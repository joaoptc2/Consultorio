import { THEME_COLOR_KEYS, type ThemeConfig, ThemeConfigSchema, defaultTheme, themeToCssVars } from '@jornada/shared';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { I18nProvider, coreMessages, listKnownI18nKeys } from '@/core/i18n';
import { webModules } from '@/modules';
import {
  COLOR_GROUPS,
  FONT_PRESETS,
  THEME_PRESETS,
  applyThemePreset,
  contrastRatio,
  contrastWarnings,
  detectFontPreset,
  editableTextKeys,
  filterTexts,
  isDirty,
  matchingPreset,
  previewCssVars,
  previewFontsHref,
  previewTheme,
  restoreDefaults,
  setCopy,
  typographyFromPresets,
  typographyMode,
  validateDraft,
} from './draft';
import { ThemePreview } from './ThemePreview';

const saved: ThemeConfig = ThemeConfigSchema.parse({
  brand: { name: 'Clínica Bela Forma', shortName: 'Bela Forma', wordmark: { text: 'BELA FORMA' } },
  colors: { primary: '#1B2A4A', accent: '#B8893B' },
  pwa: { appName: 'Bela Forma', shortName: 'Bela' },
  copy: { 'home.greeting': 'Oi, {firstName}' },
});

describe('appearance draft logic', () => {
  it('groups every theme color exactly once', () => {
    const grouped = COLOR_GROUPS.flatMap((g) => g.keys);
    expect(grouped).toHaveLength(THEME_COLOR_KEYS.length);
    expect(new Set(grouped)).toEqual(new Set(THEME_COLOR_KEYS));
  });

  it('every preset is a valid theme and keeps the clinic identity', () => {
    for (const preset of THEME_PRESETS) {
      const applied = applyThemePreset(saved, preset.id);
      expect(ThemeConfigSchema.safeParse(applied).success, preset.id).toBe(true);
      expect(applied.brand.name).toBe('Clínica Bela Forma');
      expect(applied.brand.wordmark.text).toBe('BELA FORMA');
      expect(applied.pwa.appName).toBe('Bela Forma');
      expect(applied.copy).toEqual(saved.copy);
      expect(matchingPreset(applied)).toBe(preset.id);
    }
  });

  it('“Restaurar padrão” resets the look to the platform default but keeps names and texts', () => {
    const restored = restoreDefaults(applyThemePreset(saved, 'dark'));
    expect(restored.colors).toEqual(defaultTheme.colors);
    expect(restored.typography).toEqual(defaultTheme.typography);
    expect(restored.shape).toEqual(defaultTheme.shape);
    expect(restored.brand.name).toBe('Clínica Bela Forma');
    expect(restored.copy).toEqual(saved.copy);
  });

  it('font presets build stacks and a Google Fonts URL with valid weights only', () => {
    const typography = typographyFromPresets('lato', 'playfair', defaultTheme.typography);
    expect(typography.fontSans.startsWith("'Lato'")).toBe(true);
    expect(typography.fontHeading).toContain('serif');
    expect(typography.googleFontsUrl).toBe(
      'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;500;600;700;800&family=Lato:wght@400;700;900&display=swap',
    );
    expect(typographyMode(typography)).toEqual({ mode: 'presets', bodyId: 'lato', headingId: 'playfair' });
    expect(typographyMode(defaultTheme.typography)).toEqual({ mode: 'presets', bodyId: 'montserrat', headingId: null });
    expect(typographyMode({ ...typography, googleFontsUrl: null })).toEqual({ mode: 'custom' });
    expect(detectFontPreset('"DM Serif Display", serif')?.id).toBe('dm-serif');
    expect(FONT_PRESETS.find((p) => p.id === 'dm-serif')?.weights).toEqual([400]);
  });

  it('preview falls back field by field to the saved theme while a value is invalid', () => {
    const draft: ThemeConfig = {
      ...saved,
      colors: { ...saved.colors, primary: '#12', accent: '#FF0000' },
      shape: { ...saved.shape, radiusCard: -3 },
      brand: { ...saved.brand, name: '' },
    };
    expect(Object.keys(validateDraft(draft)).sort()).toEqual(['brand.name', 'colors.primary', 'shape.radiusCard']);
    const preview = previewTheme(draft, saved);
    expect(preview.colors.primary).toBe('#1B2A4A');
    expect(preview.colors.accent).toBe('#FF0000');
    expect(preview.shape.radiusCard).toBe(saved.shape.radiusCard);
    expect(preview.brand.name).toBe('Clínica Bela Forma');
  });

  it('draft → CSS variables for the preview container', () => {
    const draft = applyThemePreset(saved, 'aurora');
    const vars = previewCssVars({ ...draft, colors: { ...draft.colors, accent: '#00AA55' } }, saved);
    expect(vars['--jr-accent']).toBe('#00AA55');
    expect(vars['--jr-primary']).toBe('#1B2A4A');
    expect(vars['--jr-radius-card']).toBe('14px');
    expect(vars['--jr-font-heading']).toContain('Playfair Display');
    expect(vars).toEqual(themeToCssVars(previewTheme({ ...draft, colors: { ...draft.colors, accent: '#00AA55' } }, saved)));
    expect(previewFontsHref(draft, saved)).toContain('family=Playfair+Display');
    expect(previewFontsHref({ ...draft, typography: { ...draft.typography, googleFontsUrl: null } }, saved)).toBeNull();
  });

  it('dirty check ignores key order; text overrides are set and cleared', () => {
    expect(isDirty(structuredClone(saved), saved)).toBe(false);
    const withCopy = setCopy(saved, 'nav.home', 'Home');
    expect(withCopy.copy['nav.home']).toBe('Home');
    expect(isDirty(withCopy, saved)).toBe(true);
    expect(setCopy(withCopy, 'nav.home', '  ').copy['nav.home']).toBeUndefined();
  });

  it('contrast ratio follows WCAG and flags weak pairs', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBe(21);
    expect(contrastRatio('#FFF', '#FFFFFF')).toBe(1);
    expect(contrastRatio('hsl(0 0% 0%)', '#FFFFFF')).toBe(21);
    expect(contrastRatio('not-a-color', '#FFFFFF')).toBeNull();
    expect(contrastWarnings(defaultTheme.colors)).toEqual([]);
    const weak = contrastWarnings({ ...defaultTheme.colors, primaryFg: '#3A3F3D', accentFg: '#E0A080' });
    expect(weak.map((w) => `${w.fg}/${w.bg}/${w.min}`)).toEqual(['primaryFg/primary/4.5', 'accentFg/accent/3']);
  });

  it('warns about agenda event texts derived with color-mix on a dark base with light event colors', () => {
    // “Noir”: dark base, default (light) event backgrounds — consult 2.01:1, return 1.44:1.
    const noir = { ...defaultTheme.colors, bg: '#0E0F12', surface: '#17191D', text: '#F2EEE6', textMuted: '#A9A49B' };
    const warnings = contrastWarnings(noir);
    const consult = warnings.find((w) => w.fg === 'eventConsultText');
    const ret = warnings.find((w) => w.fg === 'eventReturnText');
    expect(consult).toMatchObject({ bg: 'eventConsult', min: 4.5 });
    expect(consult!.ratio).toBeCloseTo(2.01, 1);
    expect(ret).toMatchObject({ bg: 'eventReturn' });
    expect(ret!.ratio).toBeCloseTo(1.44, 1);
    // Every preset (dark one included) keeps the derived texts readable.
    for (const preset of THEME_PRESETS) expect(contrastWarnings(preset.look.colors).filter((w) => w.fg.startsWith('event'))).toEqual([]);
  });

  it('editable texts: web + module keys + server texts, without platform/boot keys', () => {
    const items = editableTextKeys(listKnownI18nKeys(webModules));
    const keys = items.map((i) => i.key);
    expect(keys).toContain('home.greeting');
    expect(keys).toContain('invite.patient.whatsapp');
    expect(keys).toContain('pwa.description');
    expect(keys.some((k) => k.startsWith('platform.') || k.startsWith('boot.'))).toBe(false);
    expect(keys).toEqual([...keys].sort((a, b) => a.localeCompare(b)));
    expect(filterTexts(items, saved.copy, '', true).map((i) => i.key)).toEqual(['home.greeting']);
    expect(filterTexts(items, {}, 'NOTIFICACOES', false).some((i) => i.key === 'home.notifications')).toBe(true);
  });

  it('has a label for every color, group, preset, section and font category', () => {
    const dict = coreMessages as Record<string, string>;
    for (const key of THEME_COLOR_KEYS) expect(dict[`platform.theme.color.${key}`], key).toBeTruthy();
    for (const group of COLOR_GROUPS) expect(dict[`platform.theme.colorGroup.${group.id}.hint`]).toBeTruthy();
    for (const preset of THEME_PRESETS) expect(dict[`platform.theme.preset.${preset.id}.description`]).toBeTruthy();
    for (const section of ['presets', 'brand', 'colors', 'typography', 'shape', 'pwa', 'texts', 'assets']) {
      expect(dict[`platform.theme.section.${section}`]).toBeTruthy();
    }
  });
});

describe('<ThemePreview>', () => {
  it('scopes the draft theme to the preview container (never the document) and uses draft texts', () => {
    const draft = setCopy(applyThemePreset(saved, 'dark'), 'home.greeting', 'Bem-vinda, {firstName}');
    const { rerender } = render(
      <I18nProvider modules={webModules}>
        <ThemePreview theme={draft} fontsHref={previewFontsHref(draft, saved)} />
      </I18nProvider>,
    );
    const root = screen.getByTestId('theme-preview');
    const scope = root.querySelector<HTMLElement>('[style*="--jr-primary"]');
    expect(scope).not.toBeNull();
    expect(scope!.style.getPropertyValue('--jr-primary')).toBe('#E9D8B4');
    expect(scope!.style.getPropertyValue('--jr-bg')).toBe('#121414');
    expect(document.documentElement.style.getPropertyValue('--jr-primary')).toBe('');
    expect(root.querySelector('link[rel="stylesheet"]')?.getAttribute('href')).toContain('DM+Serif+Display');
    expect(root).toHaveTextContent('Bem-vinda, Mariana');
    expect(root).toHaveTextContent('BELA FORMA');

    const next = { ...draft, colors: { ...draft.colors, primary: '#123456' } };
    rerender(
      <I18nProvider modules={webModules}>
        <ThemePreview theme={next} fontsHref={null} />
      </I18nProvider>,
    );
    expect(scope!.style.getPropertyValue('--jr-primary')).toBe('#123456');
    expect(root.querySelector('link[rel="stylesheet"]')).toBeNull();
  });
});
