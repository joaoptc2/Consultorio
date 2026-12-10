import sharp, { type Metadata } from 'sharp';
import type { ThemeConfig } from '@jornada/shared';
import { AppError } from '../http/errors.js';

/** Icon files generated for every tenant (uploaded `icon_source` or the default initials icon). */
export const ICON_KINDS = ['icon_192', 'icon_512', 'icon_maskable_512', 'apple_touch_180', 'favicon_32'] as const;
export type IconKind = (typeof ICON_KINDS)[number];

type IconShape = 'rounded' | 'square' | 'maskable';

export interface IconSpec {
  kind: IconKind;
  size: number;
  /** Public path served by the PWA routes. */
  path: string;
  /** Shape of the default (initials) icon. */
  shape: IconShape;
}

export const ICON_SPECS: Record<IconKind, IconSpec> = {
  icon_192: { kind: 'icon_192', size: 192, path: '/icons/icon-192.png', shape: 'rounded' },
  icon_512: { kind: 'icon_512', size: 512, path: '/icons/icon-512.png', shape: 'rounded' },
  icon_maskable_512: { kind: 'icon_maskable_512', size: 512, path: '/icons/maskable-512.png', shape: 'maskable' },
  apple_touch_180: { kind: 'apple_touch_180', size: 180, path: '/icons/apple-touch-icon.png', shape: 'square' },
  favicon_32: { kind: 'favicon_32', size: 32, path: '/icons/favicon-32.png', shape: 'rounded' },
};

/** Fraction of the maskable canvas used by the artwork (Android safe zone). */
export const MASKABLE_SAFE_ZONE = 0.8;
/** Working resolution of the normalized (square) uploaded icon. */
const MASTER_SIZE = 1024;

/** Key in `theme.copy` that overrides the initials of the default icon (1–3 characters). */
export const ICON_INITIALS_COPY_KEY = 'pwa.iconInitials';

function xmlEscape(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
}

/**
 * Initials shown on the default icon: `theme.copy['pwa.iconInitials']` when set, otherwise the
 * first letter of the first two words of `brand.shortName` (falling back to `brand.name`).
 */
export function iconInitials(theme: ThemeConfig): string {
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

/** SVG of the default icon: initials (primaryFg) over the primary color. */
export function defaultIconSvg(theme: ThemeConfig, spec: Pick<IconSpec, 'size' | 'shape'>): string {
  const { size, shape } = spec;
  const initials = iconInitials(theme);
  const chars = [...initials].length;
  const scale = shape === 'maskable' ? (chars >= 3 ? 0.24 : chars === 2 ? 0.3 : 0.38) : chars >= 3 ? 0.32 : chars === 2 ? 0.4 : 0.5;
  const fontSize = Math.round(size * scale * 100) / 100;
  const rx = shape === 'rounded' ? Math.round(size * 0.22) : 0;
  const half = size / 2;
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">`,
    `<rect width="${size}" height="${size}" rx="${rx}" ry="${rx}" fill="${xmlEscape(theme.colors.primary)}"/>`,
    `<text x="${half}" y="${half}" dominant-baseline="central" text-anchor="middle" font-family="DejaVu Sans, Inter, Arial, Helvetica, sans-serif" font-weight="700" font-size="${fontSize}" letter-spacing="${chars > 1 ? Math.round(size * 0.01) : 0}" fill="${xmlEscape(theme.colors.primaryFg)}">${xmlEscape(initials)}</text>`,
    '</svg>',
  ].join('');
}

/** Renders the default (initials) icon as PNG. */
export async function renderDefaultIcon(theme: ThemeConfig, kind: IconKind): Promise<Buffer> {
  const spec = ICON_SPECS[kind];
  return sharp(Buffer.from(defaultIconSvg(theme, spec)), { density: 72 })
    .resize(spec.size, spec.size)
    .png({ compressionLevel: 9 })
    .toBuffer();
}

// ------------------------------------------------------------------------------------------------
// uploads

const SVG_FORBIDDEN = [
  /<script[\s>]/i,
  /<foreignObject[\s>]/i,
  /<iframe[\s>]/i,
  /<embed[\s>]/i,
  /<object[\s>]/i,
  /<!ENTITY/i,
  /<!DOCTYPE/i,
  /\son[a-z]+\s*=/i,
  /javascript:/i,
  /(?:xlink:)?href\s*=\s*["']\s*(?:https?:|\/\/|file:|data:text)/i,
  /@import/i,
];

/** True when the buffer looks like an SVG document. */
export function looksLikeSvg(data: Buffer): boolean {
  const head = data.subarray(0, 1024).toString('utf8').replace(/^\uFEFF/, '').trimStart();
  return /^(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i.test(head);
}

/**
 * Rejects SVGs with scripts, event handlers, external references, entities or embedded HTML
 * (logos are served from the clinic origin; a malicious SVG could otherwise run script there).
 */
export function assertSafeSvg(data: Buffer): void {
  const text = data.toString('utf8');
  if (SVG_FORBIDDEN.some((re) => re.test(text))) {
    throw new AppError(400, 'INVALID_IMAGE', 'SVG não permitido: remova scripts, links externos e elementos interativos.');
  }
}

export interface ImageInfo {
  mime: 'image/png' | 'image/jpeg' | 'image/webp' | 'image/svg+xml';
  width: number;
  height: number;
}

/** Decodes the upload with sharp (format + size). Throws 400 INVALID_IMAGE for anything else. */
export async function inspectBrandingImage(data: Buffer): Promise<ImageInfo> {
  const svg = looksLikeSvg(data);
  if (svg) assertSafeSvg(data);
  let meta: Metadata;
  try {
    meta = await sharp(data, { limitInputPixels: 64_000_000 }).metadata();
  } catch {
    throw new AppError(400, 'INVALID_IMAGE', 'Não foi possível ler a imagem. Envie PNG, JPG, WebP ou SVG.');
  }
  const formats: Record<string, ImageInfo['mime']> = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml' };
  const mime = meta.format ? formats[meta.format] : undefined;
  if (!mime) throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Formato não suportado. Envie PNG, JPG, WebP ou SVG.');
  if ((mime === 'image/svg+xml') !== svg) throw new AppError(400, 'INVALID_IMAGE', 'Não foi possível ler a imagem. Envie PNG, JPG, WebP ou SVG.');
  const swap = (meta.orientation ?? 1) >= 5; // EXIF rotated 90°/270°
  const width = (swap ? meta.height : meta.width) ?? 0;
  const height = (swap ? meta.width : meta.height) ?? 0;
  if (width < 1 || height < 1) throw new AppError(400, 'INVALID_IMAGE', 'Imagem sem dimensões válidas.');
  return { mime, width, height };
}

/** Density that rasterizes an SVG of `width`×`height` (at 72 dpi) to at least `target` px. */
function svgDensity(info: ImageInfo, target: number): number {
  const longest = Math.max(info.width, info.height);
  return Math.min(2400, Math.max(72, Math.ceil((72 * target) / longest)));
}

/**
 * Generates every PWA icon from the uploaded app icon:
 * 192/512 (`any`, transparency kept), maskable 512 (artwork inside the 80% safe zone over
 * `backgroundColor`), apple-touch 180 (opaque over `backgroundColor`) and favicon 32.
 */
export async function generateIconSet(source: Buffer, info: ImageInfo, backgroundColor: string): Promise<Record<IconKind, Buffer>> {
  const input =
    info.mime === 'image/svg+xml' ? sharp(source, { density: svgDensity(info, MASTER_SIZE) }) : sharp(source, { limitInputPixels: 64_000_000 });
  const master = await input
    .rotate()
    .resize(MASTER_SIZE, MASTER_SIZE, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } })
    .png()
    .toBuffer();

  const resize = (size: number) => sharp(master).resize(size, size, { kernel: 'lanczos3' });
  const inner = Math.round(512 * MASKABLE_SAFE_ZONE);
  const maskableInner = await resize(inner).png().toBuffer();

  const [icon192, icon512, maskable, apple, favicon] = await Promise.all([
    resize(192).png({ compressionLevel: 9 }).toBuffer(),
    resize(512).png({ compressionLevel: 9 }).toBuffer(),
    sharp({ create: { width: 512, height: 512, channels: 4, background: backgroundColor } })
      .composite([{ input: maskableInner, gravity: 'center' }])
      .flatten({ background: backgroundColor })
      .png({ compressionLevel: 9 })
      .toBuffer(),
    resize(180).flatten({ background: backgroundColor }).png({ compressionLevel: 9 }).toBuffer(),
    resize(32).png({ compressionLevel: 9 }).toBuffer(),
  ]);
  return {
    icon_192: icon192,
    icon_512: icon512,
    icon_maskable_512: maskable,
    apple_touch_180: apple,
    favicon_32: favicon,
  };
}
