/** Bytes of the upload head given to `sniffMime` (enough for every signature below). */
export const SNIFF_HEAD_BYTES = 16;

/** ISO base media (`ftyp`) brands of plain MP4 files (video unless the client declared audio). */
const MP4_BRANDS = new Set(['isom', 'iso2', 'iso3', 'iso4', 'iso5', 'iso6', 'mp41', 'mp42', 'avc1', 'dash', 'M4V ', 'M4VH', 'M4VP', 'MSNV', 'f4v ', 'mmp4']);
const M4A_BRANDS = new Set(['M4A ', 'M4B ', 'M4P ', 'F4A ', 'F4B ']);

/**
 * Detects the real type of an upload from its first bytes (never trust the client's Content-Type).
 * Returns the canonical MIME or null when the content is not a known image/PDF/audio/video. Which
 * types a purpose accepts is decided by the caller (`allowedMimes`); `declaredMime` only settles the
 * audio-vs-video ambiguity of generic MP4 containers (`audio/*` declared → `audio/mp4`).
 */
export function sniffMime(head: Buffer, declaredMime?: string | null): string | null {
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
    if (M4A_BRANDS.has(brand)) return 'audio/mp4';
    if (brand.startsWith('3gp') || brand.startsWith('3g2') || brand.startsWith('3ge') || brand.startsWith('3gs')) return 'video/3gpp';
    if (MP4_BRANDS.has(brand)) return (declaredMime ?? '').toLowerCase().startsWith('audio/') ? 'audio/mp4' : 'video/mp4';
    return null;
  }
  // Audio.
  if (head.length >= 4 && head.subarray(0, 4).toString('ascii') === 'OggS') return 'audio/ogg';
  if (head.length >= 9 && head.subarray(0, 9).toString('ascii') === '#!AMR-WB\n') return 'audio/amr-wb';
  if (head.length >= 6 && head.subarray(0, 6).toString('ascii') === '#!AMR\n') return 'audio/amr';
  if (head.length >= 3 && head.subarray(0, 3).toString('ascii') === 'ID3') return 'audio/mpeg';
  if (head.length >= 2 && head[0] === 0xff) {
    const b1 = head[1]!;
    // ADTS (raw AAC): sync 0xFFF, layer 00.
    if ((b1 & 0xf6) === 0xf0) return 'audio/aac';
    // MPEG audio frame (MP3 without ID3): sync 0xFFE, version ≠ reserved, layer ≠ reserved.
    if ((b1 & 0xe0) === 0xe0 && (b1 & 0x18) !== 0x08 && (b1 & 0x06) !== 0x00) return 'audio/mpeg';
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
  'audio/ogg': '.ogg',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/aac': '.aac',
  'audio/amr': '.amr',
  'audio/amr-wb': '.awb',
  'video/mp4': '.mp4',
  'video/3gpp': '.3gp',
};

export function extensionForMime(mime: string): string {
  return EXTENSIONS[mime] ?? '';
}

/** Other spellings accepted as matching the sniffed type (kept as the user wrote them). */
const ALIASES: Record<string, readonly string[]> = {
  'image/jpeg': ['.jpg', '.jpeg', '.jpe'],
  'image/heif': ['.heif', '.heic'],
  'image/heic': ['.heic', '.heif'],
  'audio/ogg': ['.ogg', '.oga', '.opus'],
  'audio/mpeg': ['.mp3', '.mpga', '.mpeg'],
  'audio/mp4': ['.m4a', '.mp4', '.m4b'],
  'audio/aac': ['.aac'],
  'audio/amr': ['.amr'],
  'video/mp4': ['.mp4', '.m4v'],
  'video/3gpp': ['.3gp', '.3gpp', '.3g2'],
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
