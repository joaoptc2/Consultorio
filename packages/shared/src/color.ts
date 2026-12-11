/**
 * Small color toolkit shared by the API (PWA head: color-scheme / iOS status bar) and the web
 * (appearance editor contrast checks). Accepts the theme color syntaxes (`cssColor`): hex
 * (#rgb, #rgba, #rrggbb, #rrggbbaa), rgb()/rgba() and hsl()/hsla(). Alpha is ignored.
 */
export type Rgb = [number, number, number];

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, n));

function channelValue(raw: string, scale: number): number {
  return raw.endsWith('%') ? (Number(raw.slice(0, -1)) / 100) * scale : Number(raw);
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const hue = (((h % 360) + 360) % 360) / 360;
  if (s === 0) return [l * 255, l * 255, l * 255];
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const f = (t: number) => {
    const x = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    if (x < 1 / 6) return p + (q - p) * 6 * x;
    if (x < 1 / 2) return q;
    if (x < 2 / 3) return p + (q - p) * (2 / 3 - x) * 6;
    return p;
  };
  return [f(hue + 1 / 3) * 255, f(hue) * 255, f(hue - 1 / 3) * 255];
}

/** sRGB channels (0–255) of a theme color, or null when it can't be parsed. */
export function parseColor(value: string): Rgb | null {
  const v = value.trim();
  const hex = /^#([0-9a-f]{3,8})$/i.exec(v)?.[1];
  if (hex) {
    if (hex.length === 3 || hex.length === 4) return [0, 1, 2].map((i) => parseInt(hex[i]! + hex[i]!, 16)) as Rgb;
    if (hex.length === 6 || hex.length === 8) return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)) as Rgb;
    return null;
  }
  const fn = /^(rgba?|hsla?)\(\s*([\d.]+%?)\s*(?:,\s*|\s+)([\d.]+%?)\s*(?:,\s*|\s+)([\d.]+%?)/i.exec(v);
  if (!fn) return null;
  const [, name, a, b, c] = fn as unknown as [string, string, string, string, string];
  if (name.toLowerCase().startsWith('rgb')) {
    return [channelValue(a, 255), channelValue(b, 255), channelValue(c, 255)].map((n) => clamp(n, 0, 255)) as Rgb;
  }
  const s = clamp(channelValue(b.endsWith('%') ? b : `${b}%`, 1), 0, 1);
  const l = clamp(channelValue(c.endsWith('%') ? c : `${c}%`, 1), 0, 1);
  return hslToRgb(Number(a), s, l).map((n) => clamp(n, 0, 255)) as Rgb;
}

const toLinear = (c: number) => {
  const s = c / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const fromLinear = (c: number) => {
  const s = c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
  return clamp(Math.round(s * 255), 0, 255);
};

/** WCAG relative luminance (0 = black, 1 = white). */
export function relativeLuminance(rgb: Rgb): number {
  return 0.2126 * toLinear(rgb[0]) + 0.7152 * toLinear(rgb[1]) + 0.0722 * toLinear(rgb[2]);
}

/** WCAG contrast ratio (rounded to 2 decimals); null when a value can't be parsed. */
export function contrastRatio(a: string, b: string): number | null {
  const ca = parseColor(a);
  const cb = parseColor(b);
  if (!ca || !cb) return null;
  const [hi, lo] = [relativeLuminance(ca), relativeLuminance(cb)].sort((x, y) => y - x) as [number, number];
  return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100;
}

export function toHex(rgb: Rgb): string {
  return `#${rgb.map((n) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0')).join('').toUpperCase()}`;
}

type Oklab = [number, number, number];

function rgbToOklab(rgb: Rgb): Oklab {
  const [r, g, b] = rgb.map(toLinear) as Rgb;
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToRgb([L, A, B]: Oklab): Rgb {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  return [
    fromLinear(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s),
    fromLinear(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s),
    fromLinear(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s),
  ];
}

/**
 * Same result as CSS `color-mix(in oklab, <a> <weightA>%, <b>)` (hex), or null when a color can't
 * be parsed. Used to check colors the UI derives with `color-mix` (e.g. agenda event texts).
 */
export function mixOklab(a: string, weightA: number, b: string): string | null {
  const ca = parseColor(a);
  const cb = parseColor(b);
  if (!ca || !cb) return null;
  const w = clamp(weightA, 0, 100) / 100;
  const la = rgbToOklab(ca);
  const lb = rgbToOklab(cb);
  return toHex(oklabToRgb([la[0] * w + lb[0] * (1 - w), la[1] * w + lb[1] * (1 - w), la[2] * w + lb[2] * (1 - w)]));
}

/**
 * Whether a background is dark: white text contrasts more with it than black text. Unparseable
 * colors count as light.
 */
export function isDarkColor(value: string): boolean {
  const rgb = parseColor(value);
  if (!rgb) return false;
  const l = relativeLuminance(rgb);
  return (1.05 / (l + 0.05)) > ((l + 0.05) / 0.05);
}

/** Unrounded WCAG contrast ratio between two parsed colors. */
function rawContrast(a: Rgb, b: Rgb): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Margin over the requested ratio so a 2-decimal rounding can never turn 4.49 into a “pass”. */
const CONTRAST_MARGIN = 0.02;

/**
 * Text-safe variant of `fg` (“ink”): the same color when it already reaches `min` against every
 * background, otherwise the smallest OKLab move toward black or white (keeping its hue as much as
 * possible) that does. Used to derive white-label text tokens such as `--jr-warning-ink` (warning text
 * over `warningSoft`, `surface`, `bg`) from whatever colors a clinic picks. When not even black or
 * white reaches `min` (backgrounds on both ends), returns whichever of the two contrasts more.
 * Unparseable input is returned untouched.
 */
export function ensureContrast(fg: string, backgrounds: readonly string[], min = 4.5): string {
  const color = parseColor(fg);
  const bgs = backgrounds.map(parseColor).filter((c): c is Rgb => c !== null);
  if (!color || bgs.length === 0) return fg;
  const worst = (rgb: Rgb) => Math.min(...bgs.map((bg) => rawContrast(rgb, bg)));
  const target = min + CONTRAST_MARGIN;
  if (worst(color) >= target) return fg;

  const lab = rgbToOklab(color);
  const towards = (end: Oklab, w: number): Rgb => oklabToRgb([lab[0] + (end[0] - lab[0]) * w, lab[1] + (end[1] - lab[1]) * w, lab[2] + (end[2] - lab[2]) * w]);
  const candidates: { rgb: Rgb; weight: number }[] = [];
  for (const end of [rgbToOklab([0, 0, 0]), rgbToOklab([255, 255, 255])]) {
    if (worst(towards(end, 1)) < target) continue;
    // Smallest weight that passes (contrast grows monotonically toward the far end for one-sided backgrounds).
    let lo = 0;
    let hi = 1;
    for (let i = 0; i < 24; i += 1) {
      const mid = (lo + hi) / 2;
      if (worst(towards(end, mid)) >= target) hi = mid;
      else lo = mid;
    }
    candidates.push({ rgb: towards(end, hi), weight: hi });
  }
  if (candidates.length === 0) {
    const black: Rgb = [0, 0, 0];
    const white: Rgb = [255, 255, 255];
    return toHex(worst(black) >= worst(white) ? black : white);
  }
  candidates.sort((a, b) => a.weight - b.weight);
  return toHex(candidates[0]!.rgb);
}
