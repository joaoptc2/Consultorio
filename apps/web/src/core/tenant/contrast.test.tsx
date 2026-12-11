import {
  INK_COLORS,
  INK_MIN_CONTRAST,
  type ThemeColorKey,
  type ThemeConfig,
  contrastRatio,
  defaultTheme,
  ensureContrast,
  mergeTheme,
  themeToCssVars,
} from '@jornada/shared';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Badge } from '@/core/ui/Badge';
import { Notice } from '@/core/ui/feedback';
import { SegmentedControl } from '@/core/ui/SegmentedControl';
import { THEME_PRESETS, applyThemePreset } from '@/pages/platform/appearance/draft';
import themeCss from '@/index.css?raw';

/** Every non-test source file of the app (path from `/src/…` → text), via Vite raw imports. */
const SOURCES = import.meta.glob<string>(['/src/**/*.{ts,tsx}', '!/src/**/*.test.{ts,tsx}'], { query: '?raw', import: 'default', eager: true });

/**
 * PW1 — small text stays WCAG AA (4.5:1) whatever colors a clinic picks. Tone texts (warning on
 * warning-soft, accent on accent-soft…) and muted text on surface-muted use the derived “ink”
 * tokens (packages/shared INK_COLORS) instead of the raw theme colors.
 */

const kebab = (key: string) => key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
const cssVar = (key: string) => `--jr-${kebab(key)}` as const;

function inkFailures(theme: ThemeConfig): string[] {
  const vars = themeToCssVars(theme);
  const failures: string[] = [];
  for (const spec of INK_COLORS) {
    const ink = vars[cssVar(spec.id)];
    expect(ink, spec.id).toBeTruthy();
    for (const bg of spec.bgs) {
      const ratio = contrastRatio(ink!, vars[cssVar(bg)]!);
      if (ratio === null || ratio < INK_MIN_CONTRAST) failures.push(`${spec.id} on ${bg}: ${ratio}`);
    }
  }
  return failures;
}

/** Pairs called out by the review: raw values in the prototype were 3.93, 3.79 and 4.24. */
const NAMED_PAIRS: { ink: string; bg: ThemeColorKey }[] = [
  { ink: 'warningInk', bg: 'warningSoft' },
  { ink: 'accentInk', bg: 'accentSoft' },
  { ink: 'textMutedInk', bg: 'surfaceMuted' },
];

const withColors = (colors: Partial<Record<ThemeColorKey, string>>): ThemeConfig => mergeTheme(defaultTheme, { colors });

/** Arbitrary brand palettes a clinic could pick (light and dark, low-contrast tones on purpose). */
const ARBITRARY: Record<string, ThemeConfig> = {
  yellowAccent: withColors({ accent: '#FFD400', accentSoft: '#FFF6C2', accentFg: '#1F2321' }),
  pinkAccent: withColors({ accent: '#FF69B4', accentSoft: '#FFE3F1' }),
  tealAccent: withColors({ accent: '#00B3B3', accentSoft: '#DDF7F7', warning: '#F5A623', warningSoft: '#FFF1DA' }),
  paleMuted: withColors({ textMuted: '#9A9E9C', surfaceMuted: '#E2E2DE' }),
  sameAsSoft: withColors({ success: '#E6EEE8', successSoft: '#E6EEE8', info: '#E2E7F2' }),
  darkPurple: withColors({
    bg: '#0F0B1A',
    surface: '#1A1528',
    surfaceMuted: '#241E36',
    border: '#332B4A',
    text: '#F1EEF9',
    textMuted: '#6E6880',
    accent: '#7A5CFF',
    accentSoft: '#2C2350',
    warning: '#8A6A1F',
    warningSoft: '#3A2F14',
    danger: '#B3261E',
    dangerSoft: '#3D1F22',
    success: '#2F6B48',
    successSoft: '#1B2A22',
    info: '#45507A',
    infoSoft: '#1E2236',
  }),
  hslColors: withColors({ accent: 'hsl(25 80% 55%)', accentSoft: 'hsl(25 80% 92%)', textMuted: 'rgb(140, 140, 140)' }),
};

describe('derived ink colors (AA for small text)', () => {
  const presets = THEME_PRESETS.map((p) => [p.id, applyThemePreset(defaultTheme, p.id)] as const);

  it('covers light and dark built-in presets', () => {
    const schemes = presets.map(([, theme]) => themeToCssVars(theme)['--jr-color-scheme']);
    expect(schemes).toContain('light');
    expect(schemes).toContain('dark');
  });

  it.each(presets)('preset %s: every ink color is AA on its backgrounds', (_id, theme) => {
    expect(inkFailures(theme)).toEqual([]);
  });

  it.each(Object.entries(ARBITRARY))('arbitrary palette %s: every ink color is AA on its backgrounds', (_id, theme) => {
    expect(inkFailures(theme)).toEqual([]);
  });

  it.each(presets)('preset %s: warning/accent on soft and muted on surface-muted reach 4.5:1', (_id, theme) => {
    const vars = themeToCssVars(theme);
    for (const pair of NAMED_PAIRS) {
      expect(contrastRatio(vars[cssVar(pair.ink)]!, theme.colors[pair.bg])).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('keeps colors that already pass untouched (no visual drift)', () => {
    const vars = themeToCssVars(defaultTheme);
    expect(vars['--jr-danger-ink']).toBe(defaultTheme.colors.danger);
    expect(vars['--jr-info-ink']).toBe(defaultTheme.colors.info);
    expect(vars['--jr-success-ink']).toBe(defaultTheme.colors.success);
    // The prototype accent/warning/muted fail by a hair: they move, but only slightly darker.
    expect(vars['--jr-warning-ink']).not.toBe(defaultTheme.colors.warning);
    expect(vars['--jr-accent-ink']).not.toBe(defaultTheme.colors.accent);
  });

  it('ensureContrast falls back to black/white when backgrounds sit on both ends', () => {
    expect(ensureContrast('#888888', ['#000000', '#FFFFFF'])).toMatch(/^#(000000|FFFFFF)$/);
    expect(ensureContrast('not-a-color', ['#FFFFFF'])).toBe('not-a-color');
  });
});

describe('components use the ink tokens for text', () => {
  it('Notice and Badge tones render text-<tone>-ink', () => {
    render(
      <>
        <Notice tone="warning">aviso</Notice>
        <Notice tone="accent">destaque</Notice>
        <Badge tone="warning">pendente</Badge>
        <Badge tone="accent">novo</Badge>
      </>,
    );
    expect(screen.getByText('aviso').closest('[role="status"]')).toHaveClass('text-warning-ink');
    expect(screen.getByText('destaque').closest('[role="status"]')).toHaveClass('text-accent-ink');
    expect(screen.getByText('pendente')).toHaveClass('text-warning-ink');
    expect(screen.getByText('novo')).toHaveClass('text-accent-ink');
  });

  it('unselected SegmentedControl options use text-text-muted (mapped to the muted ink)', () => {
    render(<SegmentedControl aria-label="fase" value="a" onChange={() => {}} options={[{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }]} />);
    expect(screen.getByRole('radio', { name: 'B' })).toHaveClass('text-text-muted');
    const css = themeCss;
    expect(css).toMatch(/--color-text-muted:\s*var\(--jr-text-muted-ink/);
    for (const tone of ['accent', 'success', 'warning', 'danger', 'info']) {
      expect(css).toContain(`--color-${tone}-ink: var(--jr-${tone}-ink`);
    }
  });

  it('no source file colors text with a raw tone class (use text-<tone>-ink)', () => {
    const raw = /(?<![\w-])text-(accent|success|warning|danger|info)(?![\w-])/;
    const offenders = Object.entries(SOURCES).flatMap(([file, text]) =>
      text.split('\n').flatMap((line, i) => (raw.test(line) ? [`${file}:${i + 1}`] : [])),
    );
    expect(offenders).toEqual([]);
  });
});
