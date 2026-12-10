import { z } from 'zod';
import { IsoDateTime } from './common.js';

/** MIME types accepted for uploads (images and PDF). */
export const ALLOWED_UPLOAD_MIME = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
  'application/pdf',
] as const;
export type AllowedUploadMime = (typeof ALLOWED_UPLOAD_MIME)[number];

export function isAllowedUploadMime(mime: string): mime is AllowedUploadMime {
  return (ALLOWED_UPLOAD_MIME as readonly string[]).includes(mime.toLowerCase());
}

export const DEFAULT_UPLOAD_MAX_MB = 15;

export const FileDtoSchema = z.object({
  id: z.uuid(),
  originalName: z.string(),
  mime: z.string(),
  size: z.number().int(),
  purpose: z.string(),
  patientId: z.uuid().nullable(),
  uploadedBy: z.uuid().nullable(),
  createdAt: IsoDateTime,
  /** Authenticated download URL (`/api/files/:id`). */
  url: z.string(),
});
export type FileDto = z.infer<typeof FileDtoSchema>;

/** File purpose: `<module>.<thing>` (e.g. `journey.exam`, `chat.attachment`, `core.avatar`). */
export const FilePurposeSchema = z.string().regex(/^[a-z][a-z0-9_]*\.[a-z0-9_.]+$/, 'Finalidade inválida');
