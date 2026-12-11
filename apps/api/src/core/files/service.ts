import { createHash, randomUUID } from 'node:crypto';
import { type Readable, Transform, type TransformCallback } from 'node:stream';
import { and, eq } from 'drizzle-orm';
import { ALLOWED_UPLOAD_MIME, type FileDto, isStaffRole } from '@jornada/shared';
import type { AuthUser } from '../auth/types.js';
import type { Db } from '../db/client.js';
import { type FileRow, files } from '../db/schema.js';
import { AppError, Errors } from '../http/errors.js';
import { SNIFF_HEAD_BYTES, extensionForMime, fileNameForMime, sniffMime } from './mime.js';
import type { FileStorage } from './storage.js';

export interface SaveFileInput {
  tenantId: string;
  /** Uploader (user id) — null for system-generated files (e.g. generated icons). */
  uploadedBy: string | null;
  /** Patient the file belongs to (enables patient read access). */
  patientId?: string | null;
  /** `<module>.<thing>` e.g. `journey.exam`, `chat.attachment`, `core.avatar`, `branding.logo`. */
  purpose: string;
  originalName: string;
  /** Client-declared MIME (informative only; the real type is sniffed from the bytes). */
  mime?: string;
  data: Buffer | Readable;
  /** Allowed MIME types (default: images + PDF). */
  allowedMimes?: readonly string[];
  /** Max size in bytes (default UPLOAD_MAX_MB). */
  maxBytes?: number;
  /** Custom type detection (e.g. SVG for branding). Defaults to magic-number sniffing. */
  detectMime?: (head: Buffer, declaredMime: string | undefined) => string | null;
}

export interface OpenedFile {
  file: FileRow;
  stream: Readable;
}

/** Inclusive byte range of a partial read (`Range: bytes=start-end`). */
export interface ByteRange {
  start: number;
  end: number;
}

export interface FilesService {
  /** Validates (size + sniffed type), stores bytes and inserts the `files` row. */
  save(input: SaveFileInput): Promise<FileRow>;
  /** File row of the tenant, or null. */
  get(tenantId: string, fileId: string): Promise<FileRow | null>;
  /** File row + byte stream (404 when missing), optionally a byte range. Does NOT check permissions — use assertCanRead first. */
  open(tenantId: string, fileId: string, range?: ByteRange): Promise<OpenedFile>;
  /** Access rule: staff read any file of their tenant; patients read files they uploaded or whose patient_id is them. */
  canRead(user: AuthUser, file: FileRow): boolean;
  /** Returns the file if `user` may read it; throws 404 (missing / other tenant) or 403. */
  assertCanRead(user: AuthUser, fileId: string): Promise<FileRow>;
  delete(tenantId: string, fileId: string): Promise<void>;
  /** DTO with the authenticated download URL `/api/files/:id`. */
  toDto(file: FileRow): FileDto;
}

const HEAD_BYTES = SNIFF_HEAD_BYTES;

class LimitedHashingStream extends Transform {
  readonly hash = createHash('sha256');
  head = Buffer.alloc(0);
  bytes = 0;
  constructor(private readonly maxBytes: number) {
    super();
  }
  override _transform(chunk: Buffer, _enc: BufferEncoding, cb: TransformCallback): void {
    this.bytes += chunk.length;
    if (this.bytes > this.maxBytes) {
      cb(new AppError(413, 'PAYLOAD_TOO_LARGE', 'Arquivo grande demais.'));
      return;
    }
    if (this.head.length < HEAD_BYTES) this.head = Buffer.concat([this.head, chunk.subarray(0, HEAD_BYTES - this.head.length)]);
    this.hash.update(chunk);
    cb(null, chunk);
  }
}

export class DefaultFilesService implements FilesService {
  constructor(
    private readonly db: Db,
    private readonly storage: FileStorage,
    private readonly defaults: { maxBytes: number },
  ) {}

  async save(input: SaveFileInput): Promise<FileRow> {
    const maxBytes = input.maxBytes ?? this.defaults.maxBytes;
    const allowed = input.allowedMimes ?? ALLOWED_UPLOAD_MIME;
    const detect = input.detectMime ?? ((head: Buffer, declared: string | undefined) => sniffMime(head, declared));
    const id = randomUUID();
    const now = new Date();
    const keyBase = `${input.tenantId}/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${id}`;

    let mime: string | null;
    let size: number;
    let sha: string;
    let storageKey: string;

    if (Buffer.isBuffer(input.data)) {
      if (input.data.length === 0) throw Errors.validation('Arquivo vazio.');
      if (input.data.length > maxBytes) throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'Arquivo grande demais.');
      mime = detect(input.data.subarray(0, HEAD_BYTES), input.mime);
      this.assertAllowed(mime, allowed);
      size = input.data.length;
      sha = createHash('sha256').update(input.data).digest('hex');
      storageKey = `${keyBase}${extensionForMime(mime!)}`;
      await this.storage.put(storageKey, input.data);
    } else {
      // Stream to a temporary key, then validate the sniffed type before committing the row.
      const counter = new LimitedHashingStream(maxBytes);
      const tmpKey = `${keyBase}.upload`;
      const source = input.data;
      source.on('error', (err) => counter.destroy(err));
      try {
        await this.storage.put(tmpKey, source.pipe(counter));
      } catch (err) {
        await this.storage.delete(tmpKey).catch(() => {});
        if (err instanceof AppError) throw err;
        const code = (err as { code?: string }).code;
        if (code === 'FST_REQ_FILE_TOO_LARGE') throw new AppError(413, 'PAYLOAD_TOO_LARGE', 'Arquivo grande demais.');
        throw err;
      }
      if (counter.bytes === 0) {
        await this.storage.delete(tmpKey);
        throw Errors.validation('Arquivo vazio.');
      }
      mime = detect(counter.head, input.mime);
      if (!mime || !allowed.includes(mime)) {
        await this.storage.delete(tmpKey);
        this.assertAllowed(mime, allowed);
      }
      size = counter.bytes;
      sha = counter.hash.digest('hex');
      storageKey = `${keyBase}${extensionForMime(mime!)}`;
      await this.storage.move(tmpKey, storageKey);
    }

    try {
      const [row] = await this.db
        .insert(files)
        .values({
          id,
          tenantId: input.tenantId,
          uploadedBy: input.uploadedBy,
          patientId: input.patientId ?? null,
          purpose: input.purpose,
          storageKey,
          originalName: fileNameForMime(input.originalName, mime!),
          mime: mime!,
          size,
          sha256: sha,
        })
        .returning();
      return row!;
    } catch (err) {
      await this.storage.delete(storageKey).catch(() => {});
      throw err;
    }
  }

  private assertAllowed(mime: string | null, allowed: readonly string[]): asserts mime is string {
    if (!mime || !allowed.includes(mime)) {
      const media = allowed.some((m) => m.startsWith('audio/') || m.startsWith('video/'));
      throw new AppError(
        415,
        'UNSUPPORTED_MEDIA_TYPE',
        media ? 'Tipo de arquivo não permitido. Envie uma imagem, PDF, áudio ou vídeo.' : 'Tipo de arquivo não permitido. Envie uma imagem ou PDF.',
      );
    }
  }

  async get(tenantId: string, fileId: string): Promise<FileRow | null> {
    const [row] = await this.db
      .select()
      .from(files)
      .where(and(eq(files.tenantId, tenantId), eq(files.id, fileId)))
      .limit(1);
    return row ?? null;
  }

  async open(tenantId: string, fileId: string, range?: ByteRange): Promise<OpenedFile> {
    const file = await this.get(tenantId, fileId);
    if (!file) throw Errors.notFound('Arquivo não encontrado.');
    try {
      const stream = await this.storage.get(file.storageKey, range);
      return { file, stream };
    } catch {
      throw Errors.notFound('Arquivo não encontrado.');
    }
  }

  canRead(user: AuthUser, file: FileRow): boolean {
    if (file.tenantId !== user.tenantId) return false;
    if (isStaffRole(user.role)) return true;
    return file.uploadedBy === user.id || file.patientId === user.id;
  }

  async assertCanRead(user: AuthUser, fileId: string): Promise<FileRow> {
    const file = await this.get(user.tenantId, fileId);
    if (!file) throw Errors.notFound('Arquivo não encontrado.');
    if (!this.canRead(user, file)) throw Errors.forbidden('Você não tem acesso a este arquivo.');
    return file;
  }

  async delete(tenantId: string, fileId: string): Promise<void> {
    const file = await this.get(tenantId, fileId);
    if (!file) return;
    await this.db.delete(files).where(and(eq(files.tenantId, tenantId), eq(files.id, fileId)));
    await this.storage.delete(file.storageKey).catch(() => {});
  }

  toDto(file: FileRow): FileDto {
    return {
      id: file.id,
      originalName: file.originalName,
      mime: file.mime,
      size: file.size,
      purpose: file.purpose,
      patientId: file.patientId,
      uploadedBy: file.uploadedBy,
      createdAt: file.createdAt.toISOString(),
      url: `/api/files/${file.id}`,
    };
  }
}
