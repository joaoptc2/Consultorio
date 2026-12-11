/**
 * Client-side checks for exam / guidance uploads (the API re-validates by sniffing the bytes).
 */
import { DEFAULT_UPLOAD_MAX_MB, isAllowedUploadMime } from '@jornada/shared';

/** `accept` of the file chooser (images incl. HEIC + PDF). */
export const UPLOAD_ACCEPT = 'image/*,application/pdf';
/** `accept` of the camera input (photo only). */
export const CAMERA_ACCEPT = 'image/*';

export type FileProblem = 'type' | 'size' | 'empty';

const EXT_MIME: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  gif: 'image/gif',
  heic: 'image/heic',
  heif: 'image/heif',
  pdf: 'application/pdf',
};

/** MIME of a picked file; some mobile browsers leave `type` empty for HEIC — fall back to the extension. */
export function mimeOf(file: Pick<File, 'type' | 'name'>): string {
  if (file.type) return file.type.toLowerCase();
  const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
  return EXT_MIME[ext] ?? '';
}

export function validateUpload(file: Pick<File, 'type' | 'name' | 'size'>, maxMb = DEFAULT_UPLOAD_MAX_MB): FileProblem | null {
  if (file.size <= 0) return 'empty';
  if (!isAllowedUploadMime(mimeOf(file))) return 'type';
  if (file.size > maxMb * 1024 * 1024) return 'size';
  return null;
}

export function isImageMime(mime: string | null | undefined): boolean {
  return Boolean(mime && mime.toLowerCase().startsWith('image/'));
}

export function isPdfMime(mime: string | null | undefined): boolean {
  return (mime ?? '').toLowerCase() === 'application/pdf';
}

/** Browsers can only preview these images inline (HEIC usually not). */
export function isPreviewableImage(mime: string | null | undefined): boolean {
  const m = (mime ?? '').toLowerCase();
  return m === 'image/jpeg' || m === 'image/png' || m === 'image/webp' || m === 'image/gif';
}

/** How many more files an exam accepts. */
export function remainingSlots(max: number, attached: number): number {
  return Math.max(0, max - attached);
}

/** Download URL of a core file (`?download=1` → attachment). */
export function downloadUrl(url: string): string {
  return `${url}${url.includes('?') ? '&' : '?'}download=1`;
}
