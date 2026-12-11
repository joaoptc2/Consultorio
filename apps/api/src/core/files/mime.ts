/**
 * Detects the real type of an upload from its first bytes (never trust the client's Content-Type).
 * Returns the canonical MIME or null when the content is not an allowed image/PDF.
 */
export function sniffMime(head: Buffer): string | null {
  if (head.length >= 3 && head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg';
  if (head.length >= 8 && head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (head.length >= 6) {
    const sig = head.subarray(0, 6).toString('ascii');
    if (sig === 'GIF87a' || sig === 'GIF89a') return 'image/gif';
  }
  if (head.length >= 12 && head.subarray(0, 4).toString('ascii') === 'RIFF' && head.subarray(8, 12).toString('ascii') === 'WEBP') {
    return 'image/webp';
  }
  if (head.length >= 5 && head.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  if (head.length >= 12 && head.subarray(4, 8).toString('ascii') === 'ftyp') {
    const brand = head.subarray(8, 12).toString('ascii');
    if (['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis'].includes(brand)) return 'image/heic';
    if (['mif1', 'msf1', 'heif'].includes(brand)) return 'image/heif';
  }
  return null;
}

const EXTENSIONS: Record<string, string> = {
  'image/jpeg': '.jpg',
  'image/png': '.png',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/heic': '.heic',
  'image/heif': '.heif',
  'application/pdf': '.pdf',
  'image/svg+xml': '.svg',
  'image/x-icon': '.ico',
};

export function extensionForMime(mime: string): string {
  return EXTENSIONS[mime] ?? '';
}

/** Other spellings accepted as matching the sniffed type (kept as the user wrote them). */
const ALIASES: Record<string, readonly string[]> = {
  'image/jpeg': ['.jpg', '.jpeg', '.jpe'],
  'image/heif': ['.heif', '.heic'],
  'image/heic': ['.heic', '.heif'],
};

/**
 * File name whose extension matches the sniffed MIME (SEC-10): `poly.html` stored as PNG becomes
 * `poly.png`, a name without extension gets one. Used when storing `original_name` and again when
 * building `Content-Disposition`, so a downloaded file never opens as something else (HTML, script…).
 */
export function fileNameForMime(name: string, mime: string, fallbackBase = 'arquivo'): string {
  const ext = extensionForMime(mime);
  const clean = sanitizeFileName(name, `${fallbackBase}${ext}`);
  if (!ext) return clean;
  const allowed = ALIASES[mime] ?? [ext];
  const match = /\.[A-Za-z0-9]{1,10}$/.exec(clean);
  if (match && allowed.includes(match[0].toLowerCase())) return clean;
  const base = (match ? clean.slice(0, match.index) : clean).replace(/[.\s]+$/, '') || fallbackBase;
  return `${base.slice(0, 180 - ext.length)}${ext}`;
}

/** Strips path components and control characters from a client-provided file name. */
export function sanitizeFileName(name: string, fallback = 'arquivo'): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  // eslint-disable-next-line no-control-regex
  const cleaned = base.replace(/[\u0000-\u001f\u007f"<>|*?:]/g, '').trim().slice(0, 180);
  return cleaned.length > 0 ? cleaned : fallback;
}
