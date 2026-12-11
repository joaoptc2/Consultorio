import { z } from 'zod';
import { ensureContrast, isDarkColor } from './color.js';

/**
 * White-label theme of a tenant.
 *
 * Every field has a default, so `ThemeConfigSchema.parse({})` yields a complete theme with the
 * prototype look (neutral brand name — the clinic brand always comes from the tenant record).
 * Values end up inside a `<style>` tag and inline CSS variables, so every string is validated
 * against a strict pattern to prevent CSS/HTML injection.
 */

/** Hex (#rgb, #rgba, #rrggbb, #rrggbbaa) or rgb()/rgba()/hsl()/hsla() with numeric arguments. */
const CSS_COLOR_RE =
  /^(#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|(?:rgb|rgba|hsl|hsla)\(\s*[0-9.]+%?\s*(?:,\s*|\s+)[0-9.]+%?\s*(?:,\s*|\s+)[0-9.]+%?\s*(?:(?:,|\/)\s*[0-9.]+%?\s*)?\))$/;

/** Font stack: letters, digits, spaces, quotes, commas, hyphens and underscores only. */
const FONT_STACK_RE = /^[A-Za-z0-9 ,'"\-_]{1,200}$/;

/** CSS length used for letter-spacing (e.g. `0.32em`, `2px`, `0`). */
const CSS_LENGTH_RE = /^-?(?:\d+|\d*\.\d+)(?:em|rem|px)?$/;

export const cssColor = z.string().trim().regex(CSS_COLOR_RE, 'Cor inválida (use #RRGGBB ou rgb()/hsl())');
export const fontStack = z.string().trim().regex(FONT_STACK_RE, 'Fonte inválida');
const cssLength = z.string().trim().regex(CSS_LENGTH_RE, 'Medida inválida (ex.: 0.32em)');
const radius = z.number().int().min(0).max(999);
const plainText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !/[<>{}]/.test(v), 'Caracteres não permitidos');

export const GOOGLE_FONTS_ORIGIN = 'https://fonts.googleapis.com';

const googleFontsUrl = z
  .string()
  .trim()
  .url()
  .refine(
    (v) => v.startsWith(`${GOOGLE_FONTS_ORIGIN}/css`) && !/["'<>\s]/.test(v),
    'Use uma URL do Google Fonts (https://fonts.googleapis.com/css2?...)',
  );

export const THEME_COLOR_KEYS = [
  'bg',
  'surface',
  'surfaceMuted',
  'border',
  'text',
  'textMuted',
  'primary',
  'primaryFg',
  'accent',
  'accentSoft',
  'accentFg',
  'success',
  'successSoft',
  'warning',
  'warningSoft',
  'danger',
  'dangerSoft',
  'info',
  'infoSoft',
  'sidebarBg',
  'sidebarFg',
  'sidebarMuted',
  'sidebarActive',
  'eventSurgery',
  'eventSurgeryFg',
  'eventConsult',
  'eventConsultBorder',
  'eventReturn',
  'eventReturnBorder',
] as const;
export type ThemeColorKey = (typeof THEME_COLOR_KEYS)[number];

/** Prototype palette (docs/prototype). */
export const DEFAULT_THEME_COLORS: Record<ThemeColorKey, string> = {
  bg: '#F3F3F1',
  surface: '#FFFFFF',
  surfaceMuted: '#ECECE9',
  border: '#E4E4E0',
  text: '#1F2321',
  textMuted: '#6C706E',
  primary: '#2B302E',
  primaryFg: '#FFFFFF',
  accent: '#C0592E',
  accentSoft: '#FBE9E0',
  accentFg: '#FFFFFF',
  success: '#2F6B48',
  successSoft: '#E6EEE8',
  warning: '#A86A12',
  warningSoft: '#FBF0DC',
  danger: '#B3261E',
  dangerSoft: '#FBE4E2',
  info: '#45507A',
  infoSoft: '#E2E7F2',
  sidebarBg: '#272C2A',
  sidebarFg: '#FFFFFF',
  sidebarMuted: '#A7ABA9',
  sidebarActive: '#3A403D',
  eventSurgery: '#2B302E',
  eventSurgeryFg: '#FFFFFF',
  eventConsult: '#E2E7F2',
  eventConsultBorder: '#9CA6C9',
  eventReturn: '#FBE9E0',
  eventReturnBorder: '#E2A383',
};

const colorsShape = Object.fromEntries(
  THEME_COLOR_KEYS.map((key) => [key, cssColor.default(DEFAULT_THEME_COLORS[key])]),
) as { [K in ThemeColorKey]: z.ZodDefault<typeof cssColor> };

export const DEFAULT_FONT_STACK =
  "'Montserrat', system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
export const DEFAULT_GOOGLE_FONTS_URL =
  'https://fonts.googleapis.com/css2?family=Montserrat:wght@400;500;600;700;800&display=swap';

export const WordmarkSchema = z.object({
  text: plainText(60).default('MINHA CLÍNICA'),
  letterSpacing: cssLength.default('0.32em'),
  weight: z.number().int().min(100).max(900).default(600),
  uppercase: z.boolean().default(true),
});

export const BrandSchema = z.object({
  name: plainText(80).default('Minha Clínica'),
  shortName: plainText(30).default('Clínica'),
  wordmark: WordmarkSchema.prefault({}),
});

export const ThemeColorsSchema = z.object(colorsShape);

export const TypographySchema = z.object({
  fontSans: fontStack.default(DEFAULT_FONT_STACK),
  fontHeading: fontStack.default(DEFAULT_FONT_STACK),
  googleFontsUrl: googleFontsUrl.nullable().default(DEFAULT_GOOGLE_FONTS_URL),
  baseSize: z.number().int().min(12).max(22).default(16),
});

export const ShapeSchema = z.object({
  radiusCard: radius.default(22),
  radiusControl: radius.default(999),
  radiusInput: radius.default(14),
});

export const PwaSchema = z.object({
  appName: plainText(60).default('Minha Clínica'),
  shortName: plainText(20).default('Clínica'),
  themeColor: cssColor.default('#F3F3F1'),
  backgroundColor: cssColor.default('#F3F3F1'),
});

/** i18n key (e.g. `journey.home.title`) → replacement text. */
export const ThemeCopySchema = z.record(
  z.string().regex(/^[a-zA-Z0-9_.-]{1,120}$/, 'Chave inválida'),
  z.string().max(2000),
);

export const ThemeConfigSchema = z.object({
  brand: BrandSchema.prefault({}),
  colors: ThemeColorsSchema.prefault({}),
  typography: TypographySchema.prefault({}),
  shape: ShapeSchema.prefault({}),
  pwa: PwaSchema.prefault({}),
  copy: ThemeCopySchema.default({}),
});

export type ThemeConfig = z.output<typeof ThemeConfigSchema>;
/** Everything optional (all fields have defaults) — the shape accepted by editors and the seed. */
export type ThemeConfigInput = z.input<typeof ThemeConfigSchema>;
export type ThemeColors = ThemeConfig['colors'];

export type DeepPartial<T> = T extends readonly unknown[]
  ? T
  : T extends object
    ? { [K in keyof T]?: DeepPartial<T[K]> }
    : T;

/** Complete theme with all defaults (prototype look, neutral brand). */
export const defaultTheme: ThemeConfig = ThemeConfigSchema.parse({});

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value) as unknown;
  return proto === Object.prototype || proto === null;
}

/**
 * Deep-merges plain objects. Arrays and primitives in `patch` replace the base value;
 * `undefined` in `patch` keeps the base value; `null` replaces it. Never mutates inputs.
 */
export function deepMerge<T>(base: T, patch: DeepPartial<T> | Record<string, unknown> | undefined | null): T {
  if (patch === undefined || patch === null) return base;
  if (!isPlainObject(base) || !isPlainObject(patch)) return patch as T;
  const out: Record<string, unknown> = { ...base };
  for (const [key, value] of Object.entries(patch)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    if (value === undefined) continue;
    const current = out[key];
    out[key] = isPlainObject(current) && isPlainObject(value) ? deepMerge(current, value) : value;
  }
  return out as T;
}

/** Applies a partial patch over a theme and validates the result (throws ZodError if invalid). */
export function mergeTheme(base: ThemeConfig, patch: DeepPartial<ThemeConfig> | ThemeConfigInput): ThemeConfig {
  return ThemeConfigSchema.parse(deepMerge<unknown>(base, patch as Record<string, unknown>));
}

/**
 * Parses a stored theme. Invalid sub-trees fall back to defaults instead of failing, so a bad value
 * saved in the database never takes the app down.
 */
export function parseThemeSafe(input: unknown): ThemeConfig {
  const full = ThemeConfigSchema.safeParse(input ?? {});
  if (full.success) return full.data;
  if (!isPlainObject(input)) return defaultTheme;
  const sections = ['brand', 'colors', 'typography', 'shape', 'pwa', 'copy'] as const;
  const repaired: Record<string, unknown> = {};
  for (const section of sections) {
    const candidate = ThemeConfigSchema.safeParse({ [section]: input[section] });
    if (candidate.success) repaired[section] = candidate.data[section];
  }
  // Last resort: field-by-field for colors (most common edit).
  if (!('colors' in repaired) && isPlainObject(input.colors)) {
    const colors: Record<string, string> = {};
    for (const key of THEME_COLOR_KEYS) {
      const parsed = cssColor.safeParse(input.colors[key]);
      if (parsed.success) colors[key] = parsed.data;
    }
    repaired.colors = colors;
  }
  return ThemeConfigSchema.parse(repaired);
}

/**
 * `dark` when the theme background is dark. Drives `color-scheme` (native controls: radios, date
 * and time pickers, scrollbars) and the iOS status bar style (`black-translucent` vs `default`).
 */
export function themeColorScheme(theme: Pick<ThemeConfig, 'colors'>): 'light' | 'dark' {
  return isDarkColor(theme.colors.bg) ? 'dark' : 'light';
}

/**
 * Text colors the agenda derives from the theme with CSS
 * `color-mix(in oklab, var(--jr-<mix>) <weight>%, var(--jr-<base>))` over the event background
 * (`modules/agenda/components/parts.tsx`). Listed here so the appearance editor checks their
 * contrast with the same math (`mixOklab`).
 */
export const EVENT_TEXT_COLORS = [
  { id: 'eventConsultText', bg: 'eventConsult', mix: 'info', weight: 45, base: 'text', min: 4.5 },
  { id: 'eventConsultDetail', bg: 'eventConsult', mix: 'info', weight: 70, base: 'textMuted', min: 4.5 },
  { id: 'eventReturnText', bg: 'eventReturn', mix: 'accent', weight: 32, base: 'text', min: 4.5 },
  { id: 'eventReturnDetail', bg: 'eventReturn', mix: 'accent', weight: 60, base: 'text', min: 4.5 },
] as const satisfies readonly { id: string; bg: ThemeColorKey; mix: ThemeColorKey; weight: number; base: ThemeColorKey; min: number }[];

export type EventTextColorId = (typeof EVENT_TEXT_COLORS)[number]['id'];

/**
 * Text-safe (“ink”) colors derived from the theme so small text stays WCAG AA (4.5:1) whatever
 * colors a clinic picks: each is `fg` itself when it already reaches 4.5:1 on every listed
 * background, otherwise `fg` moved just enough toward black/white (`ensureContrast`). Exposed as
 * `--jr-<id in kebab-case>` (`--jr-warning-ink`, `--jr-text-muted-ink`) and mapped in Tailwind:
 * tone texts use `text-<tone>-ink` (Notice, Badge, inline errors…), while `text-text-muted` already
 * resolves to `--jr-text-muted-ink` (muted text over `surfaceMuted`: segmented controls, selected
 * inbox rows, inputs). Tone colors stay untouched for backgrounds, borders and dots.
 */
export const INK_COLORS = [
  { id: 'accentInk', fg: 'accent', bgs: ['accentSoft', 'surface', 'bg', 'surfaceMuted'] },
  { id: 'successInk', fg: 'success', bgs: ['successSoft', 'surface', 'bg', 'surfaceMuted'] },
  { id: 'warningInk', fg: 'warning', bgs: ['warningSoft', 'surface', 'bg', 'surfaceMuted'] },
  { id: 'dangerInk', fg: 'danger', bgs: ['dangerSoft', 'surface', 'bg', 'surfaceMuted'] },
  { id: 'infoInk', fg: 'info', bgs: ['infoSoft', 'surface', 'bg', 'surfaceMuted'] },
  { id: 'textMutedInk', fg: 'textMuted', bgs: ['surface', 'bg', 'surfaceMuted'] },
] as const satisfies readonly { id: string; fg: ThemeColorKey; bgs: readonly ThemeColorKey[] }[];

export type InkColorId = (typeof INK_COLORS)[number]['id'];

/** Minimum contrast of every ink color over its backgrounds (WCAG AA for normal-size text). */
export const INK_MIN_CONTRAST = 4.5;

/** The derived ink colors of a palette (see `INK_COLORS`). */
export function themeInkColors(colors: Record<ThemeColorKey, string>): Record<InkColorId, string> {
  const out = {} as Record<InkColorId, string>;
  for (const spec of INK_COLORS) {
    out[spec.id] = ensureContrast(colors[spec.fg], spec.bgs.map((bg) => colors[bg]), INK_MIN_CONTRAST);
  }
  return out;
}

export type CssVarName = `--jr-${string}`;
export type ThemeCssVars = Record<CssVarName, string>;

function kebab(key: string): string {
  return key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
}

/**
 * Converts a theme into CSS custom properties (`--jr-*`). Used by the API (server-side
 * `<style>:root{...}</style>` injection) and by the web ThemeProvider. Tailwind maps them via
 * `@theme inline { --color-bg: var(--jr-bg); ... }`.
 *
 * Produced variables:
 * - colors: `--jr-bg`, `--jr-surface`, `--jr-surface-muted`, `--jr-text-muted`, `--jr-primary-fg`, ...
 * - derived text-safe colors (`INK_COLORS`): `--jr-accent-ink`, `--jr-warning-ink`, `--jr-text-muted-ink`, ...
 * - typography: `--jr-font-sans`, `--jr-font-heading`, `--jr-base-size`
 * - shape: `--jr-radius-card`, `--jr-radius-control`, `--jr-radius-input`
 * - wordmark: `--jr-wordmark-letter-spacing`, `--jr-wordmark-weight`, `--jr-wordmark-transform`
 * - `--jr-color-scheme`: `light` | `dark` (from the background, see `themeColorScheme`)
 */
export function themeToCssVars(theme: ThemeConfig): ThemeCssVars {
  const vars: ThemeCssVars = {};
  for (const key of THEME_COLOR_KEYS) {
    vars[`--jr-${kebab(key)}`] = theme.colors[key];
  }
  for (const [id, value] of Object.entries(themeInkColors(theme.colors))) {
    vars[`--jr-${kebab(id)}`] = value;
  }
  vars['--jr-font-sans'] = theme.typography.fontSans;
  vars['--jr-font-heading'] = theme.typography.fontHeading;
  vars['--jr-base-size'] = `${theme.typography.baseSize}px`;
  vars['--jr-radius-card'] = `${theme.shape.radiusCard}px`;
  vars['--jr-radius-control'] = `${theme.shape.radiusControl}px`;
  vars['--jr-radius-input'] = `${theme.shape.radiusInput}px`;
  vars['--jr-wordmark-letter-spacing'] = theme.brand.wordmark.letterSpacing;
  vars['--jr-wordmark-weight'] = String(theme.brand.wordmark.weight);
  vars['--jr-wordmark-transform'] = theme.brand.wordmark.uppercase ? 'uppercase' : 'none';
  vars['--jr-color-scheme'] = themeColorScheme(theme);
  return vars;
}

/** Serializes CSS variables as a declaration block: `:root{--jr-bg:#F3F3F1;...}`. */
export function cssVarsToString(vars: ThemeCssVars, selector = ':root'): string {
  const body = Object.entries(vars)
    .map(([name, value]) => `${name}:${value.replace(/[<>{};]/g, '')}`)
    .join(';');
  return `${selector}{${body}}`;
}

/** Google Fonts stylesheet URL for the theme, or null when the theme uses only local fonts. */
export function googleFontsHref(theme: ThemeConfig): string | null {
  const url = theme.typography.googleFontsUrl;
  if (!url) return null;
  return googleFontsUrl.safeParse(url).success ? url : null;
}

/**
 * Builds a Google Fonts css2 URL for the given families (used by the appearance editor).
 * `buildGoogleFontsUrl([{ family: 'Playfair Display', weights: [500, 700] }])`.
 */
export function buildGoogleFontsUrl(
  families: { family: string; weights?: number[] }[],
): string | null {
  const parts = families
    .filter((f) => /^[A-Za-z0-9 ]{1,60}$/.test(f.family))
    .map((f) => {
      const name = f.family.trim().replace(/ +/g, '+');
      const weights = [...new Set(f.weights ?? [400, 500, 600, 700])]
        .filter((w) => Number.isInteger(w) && w >= 100 && w <= 900)
        .sort((a, b) => a - b);
      return `family=${name}${weights.length ? `:wght@${weights.join(';')}` : ''}`;
    });
  if (parts.length === 0) return null;
  return `${GOOGLE_FONTS_ORIGIN}/css2?${parts.join('&')}&display=swap`;
}

/** Key in `theme.copy` that overrides the initials of the default app icon (1–3 characters). */
export const ICON_INITIALS_COPY_KEY = 'pwa.iconInitials';

/**
 * Initials of the default (generated) app icon, drawn in `primaryFg` over `primary`:
 * `theme.copy['pwa.iconInitials']` when set, otherwise the first letter of the first two words of
 * `brand.shortName` (falling back to `brand.name`). Shared by the API icon generator and the
 * appearance editor preview so both show the same icon.
 */
export function iconInitials(theme: Pick<ThemeConfig, 'copy' | 'brand'>): string {
  const override = theme.copy[ICON_INITIALS_COPY_KEY]?.trim();
  if (override) return [...override.toLocaleUpperCase('pt-BR')].slice(0, 3).join('');
  const fromWords = (text: string): string =>
    text
      .split(/[\s\-_.]+/)
      .map((w) => [...w].find((ch) => /[\p{L}\p{N}]/u.test(ch)) ?? '')
      .filter(Boolean)
      .slice(0, 2)
      .join('')
      .toLocaleUpperCase('pt-BR');
  return fromWords(theme.brand.shortName) || fromWords(theme.brand.name) || '•';
}
