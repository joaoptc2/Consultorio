import type { Readable } from 'node:stream';
import type { MultipartFile } from '@fastify/multipart';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { FileDtoSchema, FileUploadFieldsSchema, IdParamsSchema, isModuleKey, isStaffRole } from '@jornada/shared';
import { auditActor, auditPatientRead } from '../audit/index.js';
import type { FileRow } from '../db/schema.js';
import { AppError, Errors } from '../http/errors.js';
import { etagMatches } from '../http/host.js';
import { requireAuth } from '../http/guards.js';
import type { ZodFastifyInstance } from '../modules/types.js';
import { getPatient } from '../patients/service.js';
import { fileNameForMime } from './mime.js';
import { perUserRateLimit } from '../http/rate-limit.js';

const DownloadQuery = z.object({ download: z.enum(['1', 'true', '0', 'false']).optional() });

/** Purposes no tenant user may upload (owned by the platform branding flow). */
const RESERVED_PURPOSE_PREFIXES = new Set(['branding', 'platform']);

/** RFC 6266 Content-Disposition with an ASCII fallback and the UTF-8 name. */
export function contentDisposition(type: 'inline' | 'attachment', fileName: string): string {
  const ascii = fileName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7e]/g, '_')
    .replace(/["\\]/g, '_');
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(fileName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}

/**
 * Single byte range of a `Range` header (RFC 9110 §14): `bytes=start-end`, `bytes=start-` or
 * `bytes=-suffix`. Multiple ranges, other units or a stale `If-Range` → null (full response);
 * a range outside the file → `unsatisfiable` (416).
 */
export function parseRange(
  header: string | undefined,
  size: number,
  ifRange?: string | string[],
  etag?: string,
): { start: number; end: number } | null | 'unsatisfiable' {
  if (!header || size <= 0) return null;
  if (typeof ifRange === 'string' && ifRange !== etag) return null;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return null;
  let start: number;
  let end: number;
  if (m[1] === '') {
    const suffix = Number(m[2]);
    if (suffix === 0) return 'unsatisfiable';
    start = Math.max(0, size - suffix);
    end = size - 1;
  } else {
    start = Number(m[1]);
    end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1);
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) return 'unsatisfiable';
  return { start, end };
}

function isMultipartRequest(request: FastifyRequest): boolean {
  return (request.headers['content-type'] ?? '').toLowerCase().startsWith('multipart/form-data');
}

/**
 * Core files HTTP API:
 * - `POST /api/files` (multipart: fields `purpose`, `patientId?`, then the file part) → 201 FileDto
 * - `GET /api/files/:id` → bytes (access-checked, `Content-Disposition`, `Cache-Control: private`)
 * - `GET /api/files/:id/meta` → FileDto
 */
export async function fileRoutes(app: ZodFastifyInstance): Promise<void> {
  const core = app.core;

  /** Allowed types of a purpose declared by its module (`filePurposes`), or the default (images + PDF). */
  function allowedMimesFor(purpose: string): readonly string[] | undefined {
    const prefix = purpose.split('.')[0]!;
    if (!core.registry.has(prefix)) return undefined;
    return core.registry.get(prefix)?.filePurposes?.[purpose]?.allowedMimes;
  }

  async function resolveOwnership(request: FastifyRequest, fields: Record<string, string>): Promise<{ purpose: string; patientId: string | null }> {
    const parsed = FileUploadFieldsSchema.safeParse({ purpose: fields.purpose, patientId: fields.patientId || undefined });
    if (!parsed.success) {
      throw Errors.validation(
        'Verifique os dados informados.',
        parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      );
    }
    const { purpose } = parsed.data;
    const user = request.user;
    const prefix = purpose.split('.')[0]!;
    if (RESERVED_PURPOSE_PREFIXES.has(prefix)) throw Errors.forbidden('Finalidade de arquivo não permitida.');
    if (prefix !== 'core') {
      if (!isModuleKey(prefix) || !core.registry.has(prefix)) {
        throw Errors.validation('Finalidade inválida.', [{ path: 'purpose', message: 'Finalidade inválida' }]);
      }
      if (!(await core.modules.isEnabled(user.tenantId, prefix))) throw Errors.moduleDisabled();
    }
    if (!isStaffRole(user.role)) return { purpose, patientId: user.id };
    if (!parsed.data.patientId) return { purpose, patientId: null };
    const patient = await getPatient(core.db, user.tenantId, parsed.data.patientId);
    if (!patient) throw Errors.notFound('Paciente não encontrado.');
    return { purpose, patientId: patient.user.id };
  }

  app.post(
    '/api/files',
    {
      onRequest: requireAuth,
      config: { rateLimit: perUserRateLimit('files-upload', 60, '1 minute') },
      schema: { response: { 201: FileDtoSchema } },
    },
    async (request, reply) => {
      if (!isMultipartRequest(request)) {
        throw new AppError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Envie o arquivo como multipart/form-data.');
      }
      const user = request.user;
      const fields: Record<string, string> = {};
      let saved: FileRow | null = null;
      let buffered: { data: Buffer; filename: string; mime: string } | null = null;

      try {
        for await (const part of request.parts()) {
          if (part.type === 'field') {
            if (typeof part.value === 'string' && ['purpose', 'patientId'].includes(part.fieldname)) fields[part.fieldname] = part.value;
            continue;
          }
          const filePart = part as MultipartFile;
          if (saved || buffered) {
            filePart.file.resume();
            throw Errors.validation('Envie um arquivo por vez.');
          }
          if (fields.purpose) {
            const owner = await resolveOwnership(request, fields).catch((err: unknown) => {
              filePart.file.resume(); // drain the upload before answering the error
              throw err;
            });
            saved = await core.files.save({
              tenantId: user.tenantId,
              uploadedBy: user.id,
              patientId: owner.patientId,
              purpose: owner.purpose,
              originalName: filePart.filename,
              mime: filePart.mimetype,
              data: filePart.file as Readable,
              allowedMimes: allowedMimesFor(owner.purpose),
            });
          } else {
            // Fields after the file: keep the bytes in memory (bounded by UPLOAD_MAX_MB) until we know the purpose.
            buffered = { data: await filePart.toBuffer(), filename: filePart.filename, mime: filePart.mimetype };
          }
        }

        if (!saved && buffered) {
          const owner = await resolveOwnership(request, fields);
          saved = await core.files.save({
            tenantId: user.tenantId,
            uploadedBy: user.id,
            patientId: owner.patientId,
            purpose: owner.purpose,
            originalName: buffered.filename,
            mime: buffered.mime,
            data: buffered.data,
            allowedMimes: allowedMimesFor(owner.purpose),
          });
        }
        if (!saved) throw Errors.validation('Nenhum arquivo enviado.', [{ path: 'file', message: 'Obrigatório' }]);
      } catch (err) {
        // A later part failed (second file, bad field): do not keep a half-accepted upload.
        if (saved) await core.files.delete(user.tenantId, (saved as FileRow).id).catch(() => {});
        throw err;
      }

      if (saved.patientId && isStaffRole(user.role)) {
        await core.audit.log({
          ...auditActor(request),
          action: 'file.upload',
          entity: 'file',
          entityId: saved.id,
          metadata: { purpose: saved.purpose, patientId: saved.patientId },
        });
      }
      return reply.code(201).send(core.files.toDto(saved));
    },
  );

  app.get(
    '/api/files/:id/meta',
    { onRequest: requireAuth, schema: { params: IdParamsSchema, response: { 200: FileDtoSchema } } },
    async (request) => {
      const file = await core.files.assertCanRead(request.user, request.params.id);
      if (file.patientId) {
        await auditPatientRead(core.audit, request, {
          action: 'file.meta',
          entity: 'file',
          entityId: file.id,
          patientId: file.patientId,
          metadata: { purpose: file.purpose },
        });
      }
      return core.files.toDto(file);
    },
  );

  app.get(
    '/api/files/:id',
    { onRequest: requireAuth, schema: { params: IdParamsSchema, querystring: DownloadQuery } },
    async (request, reply) => {
      const user = request.user;
      const file = await core.files.assertCanRead(user, request.params.id);
      const etag = `"${(file.sha256 ?? file.id).slice(0, 32)}"`;
      reply.header('cache-control', 'private, no-cache');
      reply.header('etag', etag);
      reply.header('vary', 'Cookie');
      if (etagMatches(request, etag)) return reply.code(304).send();

      const range = parseRange(request.headers.range, file.size, request.headers['if-range'], etag);
      if (range === 'unsatisfiable') {
        reply.header('content-range', `bytes */${file.size}`);
        throw new AppError(416, 'RANGE_NOT_SATISFIABLE', 'Intervalo inválido.');
      }
      const { stream } = await core.files.open(user.tenantId, file.id, range ?? undefined);
      // Audio/video players fetch many ranges: audit the download once (whole file or first range).
      if (file.patientId && isStaffRole(user.role) && request.method === 'GET' && (!range || range.start === 0)) {
        await core.audit.log({
          ...auditActor(request),
          action: 'file.download',
          entity: 'file',
          entityId: file.id,
          metadata: { purpose: file.purpose, patientId: file.patientId },
        });
      }
      const download = request.query.download === '1' || request.query.download === 'true';
      reply.header('content-type', file.mime);
      reply.header('accept-ranges', 'bytes');
      if (range) {
        reply.code(206);
        reply.header('content-range', `bytes ${range.start}-${range.end}/${file.size}`);
        reply.header('content-length', String(range.end - range.start + 1));
      } else {
        reply.header('content-length', String(file.size));
      }
      reply.header('content-disposition', contentDisposition(download ? 'attachment' : 'inline', fileNameForMime(file.originalName, file.mime)));
      // Files may be previewed in an <iframe>/<img> of the app itself, never run anything.
      reply.header(
        'content-security-policy',
        file.mime === 'application/pdf'
          ? "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; object-src 'self'; frame-ancestors 'self'"
          : /^(audio|video)\//.test(file.mime)
            ? "default-src 'none'; media-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'self'; sandbox"
            : "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; frame-ancestors 'self'; sandbox",
      );
      reply.header('x-frame-options', 'SAMEORIGIN');
      return reply.send(stream);
    },
  );
}
