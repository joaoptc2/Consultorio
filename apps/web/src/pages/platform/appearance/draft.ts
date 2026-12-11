/**
 * Pure logic of the platform appearance editor (no React): color groups, font presets, theme
 * presets, draft → preview theme (field-level fallback to the saved theme while a value is being
 * typed), validation, contrast checks and the list of editable texts.
 */
import {
  DEFAULT_THEME_COLORS,
  EVENT_TEXT_COLORS,
  type EventTextColorId,
  NOTIFICATION_COPY,
  type ThemeColorKey,
  type ThemeConfig,
  ThemeConfigSchema,
  type ThemeCssVars,
  buildGoogleFontsUrl,
  contrastRatio,
  defaultTheme,
  googleFontsHref,
  mixOklab,
  notificationCopyKey,
  themeToCssVars,
} from '@jornada/shared';
import type { KnownI18nKey } from '@/core/i18n';

// ------------------------------------------------------------------ colors

export type ColorGroupId = 'base' | 'brand' | 'status' | 'sidebar' | 'agenda';

/** Every theme color, grouped as in the editor (all 29 keys, each exactly once). */
export const COLOR_GROUPS: readonly { id: ColorGroupId; keys: readonly ThemeColorKey[] }[] = [
  { id: 'base', keys: ['bg', 'surface', 'surfaceMuted', 'border', 'text', 'textMuted'] },
  { id: 'brand', keys: ['primary', 'primaryFg', 'accent', 'accentSoft', 'accentFg'] },
  { id: 'status', keys: ['success', 'successSoft', 'warning', 'warningSoft', 'danger', 'dangerSoft', 'info', 'infoSoft'] },
  { id: 'sidebar', keys: ['sidebarBg', 'sidebarFg', 'sidebarMuted', 'sidebarActive'] },
  { id: 'agenda', keys: ['eventSurgery', 'eventSurgeryFg', 'eventConsult', 'eventConsultBorder', 'eventReturn', 'eventReturnBorder'] },
];

/**
 * Foreground/background pairs checked for legibility: WCAG AA (4.5:1) for body text; 3:1 for the
 * accent pair, which only carries short bold labels (counters, badges).
 */
export const CONTRAST_PAIRS: readonly { fg: ThemeColorKey; bg: ThemeColorKey; min: number }[] = [
  { fg: 'text', bg: 'bg', min: 4.5 },
  { fg: 'text', bg: 'surface', min: 4.5 },
  { fg: 'textMuted', bg: 'surface', min: 4.5 },
  { fg: 'primaryFg', bg: 'primary', min: 4.5 },
  { fg: 'accentFg', bg: 'accent', min: 3 },
  { fg: 'sidebarFg', bg: 'sidebarBg', min: 4.5 },
  { fg: 'eventSurgeryFg', bg: 'eventSurgery', min: 4.5 },
];

export { contrastRatio };

/** A theme color, or a text color the UI derives from the theme (agenda event texts). */
export type ContrastSubject = ThemeColorKey | EventTextColorId;

export interface ContrastWarning {
  fg: ContrastSubject;
  bg: ThemeColorKey;
  ratio: number;
  min: number;
}

/**
 * Pairs below their minimum ratio (shown as warnings — the operator may still save). Besides the
 * direct pairs, checks the agenda event texts derived with `color-mix` (EVENT_TEXT_COLORS), which
 * become unreadable when a dark base keeps light event backgrounds.
 */
export function contrastWarnings(colors: Record<ThemeColorKey, string>): ContrastWarning[] {
  const out: ContrastWarning[] = [];
  for (const pair of CONTRAST_PAIRS) {
    const ratio = contrastRatio(colors[pair.fg], colors[pair.bg]);
    if (ratio !== null && ratio < pair.min) out.push({ ...pair, ratio });
  }
  for (const spec of EVENT_TEXT_COLORS) {
    const fg = mixOklab(colors[spec.mix], spec.weight, colors[spec.base]);
    const ratio = fg ? contrastRatio(fg, colors[spec.bg]) : null;
    if (ratio !== null && ratio < spec.min) out.push({ fg: spec.id, bg: spec.bg, ratio, min: spec.min });
  }
  return out;
}

// ------------------------------------------------------------------ fonts

export type FontCategory = 'sans' | 'serif';

export interface FontPreset {
  id: string;
  family: string;
  category: FontCategory;
  /** Weights loaded from Google Fonts (only weights the family actually has). */
  weights: number[];
}

export const FONT_PRESETS: readonly FontPreset[] = [
  { id: 'montserrat', family: 'Montserrat', category: 'sans', weights: [400, 500, 600, 700, 800] },
  { id: 'inter', family: 'Inter', category: 'sans', weights: [400, 500, 600, 700, 800] },
  { id: 'poppins', family: 'Poppins', category: 'sans', weights: [400, 500, 600, 700, 800] },
  { id: 'lato', family: 'Lato', category: 'sans', weights: [400, 700, 900] },
  { id: 'nunito', family: 'Nunito', category: 'sans', weights: [400, 500, 600, 700, 800] },
  { id: 'playfair', family: 'Playfair Display', category: 'serif', weights: [400, 500, 600, 700, 800] },
  { id: 'dm-serif', family: 'DM Serif Display', category: 'serif', weights: [400] },
];

const SANS_FALLBACK = "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
const SERIF_FALLBACK = "Georgia, 'Times New Roman', serif";

export function fontPreset(id: string): FontPreset | undefined {
  return FONT_PRESETS.find((p) => p.id === id);
}

/** CSS font stack for a preset (`'Playfair Display', Georgia, 'Times New Roman', serif`). */
export function presetStack(preset: FontPreset): string {
  return `'${preset.family}', ${preset.category === 'serif' ? SERIF_FALLBACK : SANS_FALLBACK}`;
}

/** First family of a font stack, unquoted (`'Lato', system-ui` → `Lato`). */
export function firstFamily(stack: string): string {
  return (stack.split(',')[0] ?? '').trim().replace(/^['"]|['"]$/g, '');
}

/** Preset whose family is the first of the stack, if any. */
export function detectFontPreset(stack: string): FontPreset | undefined {
  const family = firstFamily(stack).toLowerCase();
  return FONT_PRESETS.find((p) => p.family.toLowerCase() === family);
}

/**
 * Typography for a body + heading preset pair: font stacks and one Google Fonts URL loading both
 * families (heading `null` = same as body).
 */
export function typographyFromPresets(bodyId: string, headingId: string | null, base: ThemeConfig['typography']): ThemeConfig['typography'] {
  const body = fontPreset(bodyId);
  if (!body) return base;
  const heading = headingId ? (fontPreset(headingId) ?? body) : body;
  const families = heading.id === body.id ? [body] : [heading, body];
  return {
    ...base,
    fontSans: presetStack(body),
    fontHeading: presetStack(heading),
    googleFontsUrl: buildGoogleFontsUrl(families.map((f) => ({ family: f.family, weights: f.weights }))),
  };
}

/** Whether the typography is exactly what `typographyFromPresets` would produce (else: “custom”). */
export function typographyMode(typography: ThemeConfig['typography']): { mode: 'presets'; bodyId: string; headingId: string | null } | { mode: 'custom' } {
  const body = detectFontPreset(typography.fontSans);
  const heading = detectFontPreset(typography.fontHeading);
  if (!body || !heading) return { mode: 'custom' };
  const headingId = heading.id === body.id ? null : heading.id;
  const expected = typographyFromPresets(body.id, headingId, typography);
  return expected.fontSans === typography.fontSans &&
    expected.fontHeading === typography.fontHeading &&
    expected.googleFontsUrl === typography.googleFontsUrl
    ? { mode: 'presets', bodyId: body.id, headingId }
    : { mode: 'custom' };
}

// ------------------------------------------------------------------ presets

export type ThemePresetId = 'prototype' | 'aurora' | 'neutral' | 'dark';

/** Visual part of a theme replaced by a preset (brand names, PWA names and texts are kept). */
export interface ThemeLook {
  colors: Record<ThemeColorKey, string>;
  typography: ThemeConfig['typography'];
  shape: ThemeConfig['shape'];
  pwaColors: { themeColor: string; backgroundColor: string };
  wordmark?: Partial<ThemeConfig['brand']['wordmark']>;
}

const lookFromPresets = (bodyId: string, headingId: string | null) => typographyFromPresets(bodyId, headingId, defaultTheme.typography);

export const THEME_PRESETS: readonly { id: ThemePresetId; look: ThemeLook }[] = [
  {
    id: 'prototype',
    look: {
      colors: { ...DEFAULT_THEME_COLORS },
      typography: { ...defaultTheme.typography },
      shape: { ...defaultTheme.shape },
      pwaColors: { themeColor: defaultTheme.pwa.themeColor, backgroundColor: defaultTheme.pwa.backgroundColor },
      wordmark: { letterSpacing: '0.32em', weight: 600, uppercase: true },
    },
  },
  {
    id: 'aurora',
    look: {
      colors: {
        bg: '#F6F4EF',
        surface: '#FFFFFF',
        surfaceMuted: '#EEEAE1',
        border: '#E3DED2',
        text: '#18213A',
        textMuted: '#5F667A',
        primary: '#1B2A4A',
        primaryFg: '#FFFFFF',
        accent: '#B8893B',
        accentSoft: '#F5ECD9',
        accentFg: '#FFFFFF',
        success: '#2E6B4F',
        successSoft: '#E3EFE8',
        warning: '#A86A12',
        warningSoft: '#FBF0DC',
        danger: '#B3261E',
        dangerSoft: '#FBE4E2',
        info: '#3D5A80',
        infoSoft: '#E1E8F2',
        sidebarBg: '#14203A',
        sidebarFg: '#FFFFFF',
        sidebarMuted: '#9AA3B8',
        sidebarActive: '#22325A',
        eventSurgery: '#1B2A4A',
        eventSurgeryFg: '#FFFFFF',
        eventConsult: '#E1E8F2',
        eventConsultBorder: '#8FA3C4',
        eventReturn: '#F5ECD9',
        eventReturnBorder: '#D9B877',
      },
      typography: lookFromPresets('lato', 'playfair'),
      shape: { radiusCard: 14, radiusControl: 10, radiusInput: 10 },
      pwaColors: { themeColor: '#1B2A4A', backgroundColor: '#F6F4EF' },
      wordmark: { letterSpacing: '0.18em', weight: 600, uppercase: true },
    },
  },
  {
    id: 'neutral',
    look: {
      colors: {
        bg: '#F7F7F8',
        surface: '#FFFFFF',
        surfaceMuted: '#EFEFF1',
        border: '#E3E4E8',
        text: '#1A1C21',
        textMuted: '#62666F',
        primary: '#1F2937',
        primaryFg: '#FFFFFF',
        accent: '#2858C9',
        accentSoft: '#E3EAFB',
        accentFg: '#FFFFFF',
        success: '#18753A',
        successSoft: '#E3F2E7',
        warning: '#9A5B0B',
        warningSoft: '#FCF1DA',
        danger: '#B42318',
        dangerSoft: '#FDE6E4',
        info: '#3B5BA9',
        infoSoft: '#E4E9F6',
        sidebarBg: '#FFFFFF',
        sidebarFg: '#1A1C21',
        sidebarMuted: '#62666F',
        sidebarActive: '#EFEFF1',
        eventSurgery: '#1F2937',
        eventSurgeryFg: '#FFFFFF',
        eventConsult: '#E4E9F6',
        eventConsultBorder: '#93A8D6',
        eventReturn: '#E3EAFB',
        eventReturnBorder: '#8AA9EE',
      },
      typography: lookFromPresets('inter', null),
      shape: { radiusCard: 16, radiusControl: 10, radiusInput: 10 },
      pwaColors: { themeColor: '#F7F7F8', backgroundColor: '#F7F7F8' },
      wordmark: { letterSpacing: '0.12em', weight: 700, uppercase: true },
    },
  },
  {
    id: 'dark',
    look: {
      colors: {
        bg: '#121414',
        surface: '#1C1F1E',
        surfaceMuted: '#262A28',
        border: '#323735',
        text: '#F2F1EC',
        textMuted: '#A9AEAA',
        primary: '#E9D8B4',
        primaryFg: '#161817',
        accent: '#D9A95C',
        accentSoft: '#3A3022',
        accentFg: '#161817',
        success: '#79C496',
        successSoft: '#1E3327',
        warning: '#E3AD52',
        warningSoft: '#3A2E19',
        danger: '#F08A80',
        dangerSoft: '#3D2120',
        info: '#9AB0E6',
        infoSoft: '#222B40',
        sidebarBg: '#0C0E0D',
        sidebarFg: '#F2F1EC',
        sidebarMuted: '#8E938F',
        sidebarActive: '#232725',
        eventSurgery: '#E9D8B4',
        eventSurgeryFg: '#161817',
        eventConsult: '#222B40',
        eventConsultBorder: '#5C73AD',
        eventReturn: '#3A3022',
        eventReturnBorder: '#A8854A',
      },
      typography: lookFromPresets('inter', 'dm-serif'),
      shape: { radiusCard: 18, radiusControl: 999, radiusInput: 12 },
      pwaColors: { themeColor: '#121414', backgroundColor: '#121414' },
      wordmark: { letterSpacing: '0.28em', weight: 500, uppercase: true },
    },
  },
];

/** Applies a preset's look; keeps brand names, wordmark text, PWA names and text overrides. */
export function applyThemePreset(draft: ThemeConfig, id: ThemePresetId): ThemeConfig {
  const preset = THEME_PRESETS.find((p) => p.id === id);
  if (!preset) return draft;
  const { look } = preset;
  return {
    ...draft,
    brand: { ...draft.brand, wordmark: { ...draft.brand.wordmark, ...look.wordmark } },
    colors: { ...look.colors },
    typography: { ...look.typography, baseSize: draft.typography.baseSize },
    shape: { ...look.shape },
    pwa: { ...draft.pwa, ...look.pwaColors },
  };
}

/** Preset that matches the draft's colors exactly (highlighted in the presets list). */
export function matchingPreset(draft: ThemeConfig): ThemePresetId | null {
  const normalize = (c: Record<string, string>) => JSON.stringify(Object.entries(c).map(([k, v]) => [k, v.toUpperCase()]).sort());
  const current = normalize(draft.colors);
  return THEME_PRESETS.find((p) => normalize(p.look.colors) === current)?.id ?? null;
}

/**
 * “Restaurar padrão”: platform default look (colors, typography, shape, wordmark style, PWA colors).
 * Clinic identity (names, wordmark text, PWA names) and text overrides are kept.
 */
export function restoreDefaults(draft: ThemeConfig): ThemeConfig {
  return applyThemePreset(
    { ...draft, typography: { ...draft.typography, baseSize: defaultTheme.typography.baseSize } },
    'prototype',
  );
}

// ------------------------------------------------------------------ draft helpers

/** Sets (or clears, when blank) a text override. */
export function setCopy(draft: ThemeConfig, key: string, value: string): ThemeConfig {
  const copy = { ...draft.copy };
  if (value.trim() === '') delete copy[key];
  else copy[key] = value;
  return { ...draft, copy };
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable((value as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export function isDirty(draft: ThemeConfig, saved: ThemeConfig): boolean {
  return stable(draft) !== stable(saved);
}

/** Field errors of the draft, keyed by dotted path (`colors.primary`, `brand.name`, `copy.<key>`). */
export function validateDraft(draft: ThemeConfig): Record<string, string> {
  const result = ThemeConfigSchema.safeParse(draft);
  if (result.success) return {};
  const out: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.map(String).join('.');
    out[key] ??= issue.message;
  }
  return out;
}

function getAt(source: unknown, path: readonly PropertyKey[]): unknown {
  let cur: unknown = source;
  for (const seg of path) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<PropertyKey, unknown>)[seg];
  }
  return cur;
}

function setAt(target: Record<PropertyKey, unknown>, path: readonly PropertyKey[], value: unknown): void {
  let cur: Record<PropertyKey, unknown> = target;
  for (let i = 0; i < path.length - 1; i++) {
    const next = cur[path[i]!];
    if (next === null || typeof next !== 'object') return;
    cur = next as Record<PropertyKey, unknown>;
  }
  const last = path[path.length - 1];
  if (last === undefined) return;
  if (value === undefined) delete cur[last];
  else cur[last] = value;
}

/**
 * Theme rendered by the live preview: the draft, with every invalid field (e.g. a hex being typed)
 * replaced by the saved value, so the preview never breaks while editing.
 */
export function previewTheme(draft: ThemeConfig, saved: ThemeConfig): ThemeConfig {
  const candidate = structuredClone(draft) as unknown as Record<PropertyKey, unknown>;
  for (let attempt = 0; attempt < 5; attempt++) {
    const result = ThemeConfigSchema.safeParse(candidate);
    if (result.success) return result.data;
    // First pass: saved value; later passes (saved value also invalid): platform default.
    const source = attempt === 0 ? saved : defaultTheme;
    for (const issue of result.error.issues) {
      const fallback = getAt(source, issue.path);
      setAt(candidate, issue.path, fallback === undefined ? undefined : structuredClone(fallback));
    }
  }
  return saved;
}

/** CSS variables applied to the preview container (scoped, never to the document). */
export function previewCssVars(draft: ThemeConfig, saved: ThemeConfig): ThemeCssVars {
  return themeToCssVars(previewTheme(draft, saved));
}

/** Google Fonts stylesheet the preview needs (null for local fonts). */
export function previewFontsHref(draft: ThemeConfig, saved: ThemeConfig): string | null {
  return googleFontsHref(previewTheme(draft, saved));
}

// ------------------------------------------------------------------ texts

/** Texts used by the server (PWA manifest, invite/reset messages) — not in the web dictionary. */
export const SERVER_TEXT_KEYS: readonly KnownI18nKey[] = [
  { key: 'pwa.description', defaultText: 'Acompanhe sua jornada cirúrgica com a {clinic}.', source: 'core' },
  { key: 'pwa.iconInitials', defaultText: '', source: 'core' },
  {
    key: 'invite.patient.whatsapp',
    defaultText: 'Olá, {firstName}! Aqui é da {clinic}. Para acompanhar sua jornada cirúrgica pelo nosso app, crie sua senha neste link: {link}',
    source: 'core',
  },
  {
    key: 'invite.staff.whatsapp',
    defaultText: 'Olá, {firstName}! Você foi convidado(a) para a equipe da {clinic} no app. Crie sua senha neste link: {link}',
    source: 'core',
  },
  { key: 'invite.email.subject', defaultText: 'Seu acesso ao app da {clinic}', source: 'core' },
  {
    key: 'invite.email.body',
    defaultText: 'A {clinic} convidou você para acompanhar sua jornada cirúrgica pelo app. Clique no botão abaixo para criar sua senha.',
    source: 'core',
  },
  { key: 'reset.email.subject', defaultText: 'Redefinição de senha — {clinic}', source: 'core' },
  {
    key: 'reset.email.body',
    defaultText: 'Recebemos um pedido para redefinir a sua senha no app da {clinic}. Clique no botão abaixo para criar uma nova senha.',
    source: 'core',
  },
  {
    key: 'recovery.whatsapp',
    defaultText: 'Olá, {firstName}! Aqui é da {clinic}. Para criar uma nova senha no app, use este link (válido por 24 horas): {link}',
    source: 'core',
  },
  { key: 'password_changed.email.subject', defaultText: 'Sua senha foi alterada — {clinic}', source: 'core' },
  // Notifications sent by the server (in-app list + push): `notify.<type>.title|body` (WL-7).
  ...NOTIFICATION_COPY.flatMap((entry): KnownI18nKey[] => [
    { key: notificationCopyKey(entry.type, 'title'), defaultText: entry.title, source: entry.source },
    { key: notificationCopyKey(entry.type, 'body'), defaultText: entry.body, source: entry.source },
  ]),
];

/** Prefixes not shown to clinics (platform panel, boot screens before the theme loads). */
const HIDDEN_TEXT_PREFIXES = ['platform.', 'boot.'];

/** Texts the operator may override: web dictionary (core + modules) + server texts, sorted by key. */
export function editableTextKeys(known: readonly KnownI18nKey[]): KnownI18nKey[] {
  const map = new Map<string, KnownI18nKey>();
  for (const item of known) {
    if (!HIDDEN_TEXT_PREFIXES.some((p) => item.key.startsWith(p))) map.set(item.key, item);
  }
  for (const item of SERVER_TEXT_KEYS) if (!map.has(item.key)) map.set(item.key, item);
  return [...map.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/** Case/accent-insensitive search over key, default text and current override. */
export function filterTexts(items: readonly KnownI18nKey[], copy: Record<string, string>, query: string, onlyChanged: boolean): KnownI18nKey[] {
  const fold = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const q = fold(query.trim());
  return items.filter((item) => {
    const override = copy[item.key];
    if (onlyChanged && override === undefined) return false;
    if (!q) return true;
    return fold(item.key).includes(q) || fold(item.defaultText).includes(q) || (override !== undefined && fold(override).includes(q));
  });
}
