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

/** Audio types (canonical, as sniffed from the bytes): WhatsApp voice notes are OGG/Opus. */
export const AUDIO_UPLOAD_MIME = ['audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/amr'] as const;
/** Video types (canonical, as sniffed from the bytes). */
export const VIDEO_UPLOAD_MIME = ['video/mp4', 'video/3gpp'] as const;

/**
 * Chat attachments (`chat.attachment`): images, PDF, audio and video — what a patient may send
 * through WhatsApp. Other purposes keep `ALLOWED_UPLOAD_MIME`.
 */
export const CHAT_ATTACHMENT_MIME = [...ALLOWED_UPLOAD_MIME, ...AUDIO_UPLOAD_MIME, ...VIDEO_UPLOAD_MIME] as const;
export type ChatAttachmentMime = (typeof CHAT_ATTACHMENT_MIME)[number];

export function isAudioMime(mime: string): boolean {
  return mime.toLowerCase().startsWith('audio/');
}

export function isVideoMime(mime: string): boolean {
  return mime.toLowerCase().startsWith('video/');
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
export const FilePurposeSchema = z.string().max(80).regex(/^[a-z][a-z0-9_]*\.[a-z0-9_.]+$/, 'Finalidade inválida');

/**
 * Multipart fields of `POST /api/files` (send them BEFORE the file part; field name of the file:
 * `file`). `purpose` prefix must be `core` or an installed module enabled for the clinic.
 * Patients always own their uploads (`patientId` = self); staff may set `patientId`.
 */
export const FileUploadFieldsSchema = z.object({
  purpose: FilePurposeSchema,
  patientId: z.uuid().optional(),
});
export type FileUploadFields = z.infer<typeof FileUploadFieldsSchema>;
