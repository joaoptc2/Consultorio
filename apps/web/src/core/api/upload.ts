import type { FileDto } from '@jornada/shared';
import { ApiError, api } from './client';
import { CSRF_HEADER, CSRF_HEADER_VALUE, endpoints } from './endpoints';

export interface UploadProgress {
  loaded: number;
  total: number;
  /** 0–100 (integer). */
  percent: number;
}

export interface UploadOptions {
  /** `<module>.<thing>` (e.g. `journey.exam`, `chat.attachment`, `core.avatar`). */
  purpose: string;
  /** Patient the file belongs to (staff uploading on behalf of a patient). */
  patientId?: string;
  /** Extra multipart fields. */
  fields?: Record<string, string>;
  onProgress?: (progress: UploadProgress) => void;
  signal?: AbortSignal;
  /** Endpoint (default `POST /api/files`). */
  url?: string;
}

interface XhrResult {
  status: number;
  body: unknown;
}

function sendXhr(url: string, form: FormData, options: UploadOptions): Promise<XhrResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.withCredentials = true;
    xhr.setRequestHeader(CSRF_HEADER, CSRF_HEADER_VALUE);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.responseType = 'text';

    xhr.upload.onprogress = (event) => {
      if (!options.onProgress) return;
      const total = event.lengthComputable ? event.total : 0;
      options.onProgress({
        loaded: event.loaded,
        total,
        percent: total > 0 ? Math.min(100, Math.round((event.loaded / total) * 100)) : 0,
      });
    };
    xhr.onload = () => {
      let body: unknown = null;
      try {
        body = xhr.responseText ? (JSON.parse(xhr.responseText) as unknown) : null;
      } catch {
        body = null;
      }
      resolve({ status: xhr.status, body });
    };
    xhr.onerror = () => reject(new ApiError(0, 'NETWORK_ERROR', 'Falha no envio. Verifique sua internet e tente novamente.'));
    xhr.onabort = () => reject(new DOMException('Upload cancelado', 'AbortError'));

    if (options.signal) {
      if (options.signal.aborted) {
        xhr.abort();
        return;
      }
      options.signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }
    xhr.send(form);
  });
}

function toError(result: XhrResult): ApiError {
  const err = (result.body as { error?: { code?: string; message?: string; details?: unknown } } | null)?.error;
  if (result.status === 413) {
    return new ApiError(413, err?.code ?? 'PAYLOAD_TOO_LARGE', err?.message ?? 'Arquivo muito grande.', err?.details);
  }
  return new ApiError(
    result.status,
    err?.code ?? 'UPLOAD_FAILED',
    err?.message ?? 'Não foi possível enviar o arquivo. Tente novamente.',
    err?.details,
  );
}

/** Accepts `FileDto`, `{ file: FileDto }` or `{ files: FileDto[] }` responses. */
function pickFile(body: unknown): FileDto {
  if (body && typeof body === 'object') {
    const b = body as { file?: unknown; files?: unknown; id?: unknown };
    if (b.file && typeof b.file === 'object') return b.file as FileDto;
    if (Array.isArray(b.files) && b.files[0]) return b.files[0] as FileDto;
    if (typeof b.id === 'string') return b as FileDto;
  }
  throw new ApiError(500, 'UPLOAD_FAILED', 'Resposta inesperada do servidor ao enviar o arquivo.');
}

/**
 * Uploads one file (multipart, field `file`) with progress, via XMLHttpRequest (fetch has no
 * upload progress). Retries once after refreshing the session on 401.
 *
 * ```ts
 * const file = await uploadFile(blob, { purpose: 'journey.exam', onProgress: (p) => setPct(p.percent) });
 * ```
 */
export async function uploadFile(file: File | Blob, options: UploadOptions): Promise<FileDto> {
  const url = options.url ?? endpoints.files.upload;
  const build = () => {
    const form = new FormData();
    // Text fields first: the API reads them before streaming the file.
    form.append('purpose', options.purpose);
    if (options.patientId) form.append('patientId', options.patientId);
    for (const [k, v] of Object.entries(options.fields ?? {})) form.append(k, v);
    const name = file instanceof File ? file.name : 'arquivo';
    form.append('file', file, name);
    return form;
  };

  let result = await sendXhr(url, build(), options);
  if (result.status === 401 && (await api.refresh(url.startsWith('/api/platform') ? 'platform' : 'tenant'))) {
    result = await sendXhr(url, build(), options);
  }
  if (result.status >= 200 && result.status < 300) return pickFile(result.body);
  throw toError(result);
}

/** Uploads several files sequentially, reporting overall progress. */
export async function uploadFiles(
  files: (File | Blob)[],
  options: Omit<UploadOptions, 'onProgress'> & { onProgress?: (progress: UploadProgress & { index: number }) => void },
): Promise<FileDto[]> {
  const out: FileDto[] = [];
  const totalBytes = files.reduce((sum, f) => sum + f.size, 0) || 1;
  let done = 0;
  for (const [index, file] of files.entries()) {
    const dto = await uploadFile(file, {
      ...options,
      onProgress: (p) => {
        const loaded = done + p.loaded;
        options.onProgress?.({ index, loaded, total: totalBytes, percent: Math.min(100, Math.round((loaded / totalBytes) * 100)) });
      },
    });
    done += file.size;
    out.push(dto);
  }
  return out;
}
