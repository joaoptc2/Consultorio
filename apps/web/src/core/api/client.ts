import { CSRF_HEADER, CSRF_HEADER_VALUE, endpoints } from './endpoints';

/** Error thrown by the API client. `status` 0 means network failure (offline, DNS, CORS…). */
export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }

  /** Field errors of a VALIDATION_ERROR (`details: [{ path, message }]`) as `{ [path]: message }`. */
  get fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {};
    if (Array.isArray(this.details)) {
      for (const issue of this.details as unknown[]) {
        if (issue && typeof issue === 'object' && 'path' in issue && 'message' in issue) {
          const { path, message } = issue as { path: unknown; message: unknown };
          if (typeof path === 'string' && typeof message === 'string') {
            // "body.email" → "email"
            const key = path.replace(/^(body|querystring|params)\./, '');
            out[key] ??= message;
          }
        }
      }
    }
    return out;
  }
}

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError;
}

/** Fallback messages when the API does not send one (pt-BR). */
const NETWORK_MESSAGE = 'Sem conexão com o servidor. Verifique sua internet e tente novamente.';
const GENERIC_MESSAGE = 'Algo deu errado. Tente novamente em instantes.';

export type QueryValue = string | number | boolean | null | undefined;
export type QueryParams = Record<string, QueryValue | QueryValue[]>;

export interface RequestOptions {
  query?: QueryParams;
  headers?: Record<string, string>;
  signal?: AbortSignal;
  /** Do not try to refresh the session on 401 (default: auto). */
  skipRefresh?: boolean;
}

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
type Scope = 'tenant' | 'platform';

/** Endpoints whose 401 must not trigger a refresh (they ARE the auth flow). */
const NO_REFRESH_RE =
  /^\/api\/(?:auth\/(?:login|refresh|logout|invite|forgot-password|reset-password)|platform\/auth\/(?:login|refresh|logout))(?:[/?]|$)/;

function scopeOf(path: string): Scope {
  return path.startsWith('/api/platform') ? 'platform' : 'tenant';
}

export function buildUrl(path: string, query?: QueryParams): string {
  if (!query) return path;
  const params = new URLSearchParams();
  for (const [key, raw] of Object.entries(query)) {
    const values = Array.isArray(raw) ? raw : [raw];
    for (const value of values) {
      if (value === undefined || value === null || value === '') continue;
      params.append(key, String(value));
    }
  }
  const qs = params.toString();
  if (!qs) return path;
  return `${path}${path.includes('?') ? '&' : '?'}${qs}`;
}

/** Parses an error response into an ApiError (`{ error: { code, message, details } }`). */
export async function errorFromResponse(response: Response): Promise<ApiError> {
  let code = statusCode(response.status);
  let message = GENERIC_MESSAGE;
  let details: unknown;
  try {
    const body = (await response.json()) as { error?: { code?: unknown; message?: unknown; details?: unknown } };
    if (body?.error) {
      if (typeof body.error.code === 'string') code = body.error.code;
      if (typeof body.error.message === 'string' && body.error.message) message = body.error.message;
      details = body.error.details;
    }
  } catch {
    // Non-JSON error (proxy, HTML…): keep the generic message.
  }
  return new ApiError(response.status, code, message, details);
}

function statusCode(status: number): string {
  if (status === 400) return 'BAD_REQUEST';
  if (status === 401) return 'UNAUTHENTICATED';
  if (status === 403) return 'FORBIDDEN';
  if (status === 404) return 'NOT_FOUND';
  if (status === 409) return 'CONFLICT';
  if (status === 413) return 'PAYLOAD_TOO_LARGE';
  if (status === 429) return 'RATE_LIMITED';
  if (status === 503) return 'SERVICE_UNAVAILABLE';
  return status >= 500 ? 'INTERNAL_ERROR' : 'HTTP_ERROR';
}

type UnauthenticatedListener = (scope: Scope) => void;

/**
 * Fetch client for the Jornada API.
 * - same-origin cookies (`credentials: 'include'`), JSON in/out;
 * - `X-Requested-With: jornada` on every mutation (CSRF contract);
 * - on 401, refreshes the session once (single-flight per scope: tenant → `/api/auth/refresh`,
 *   platform → `/api/platform/auth/refresh`) and retries the request; if the refresh fails,
 *   notifies `onUnauthenticated` listeners (AuthProvider clears the user → guards redirect).
 */
export class ApiClient {
  private readonly refreshing = new Map<Scope, Promise<boolean>>();
  private readonly listeners = new Set<UnauthenticatedListener>();

  constructor(private readonly fetchImpl: typeof fetch = (...args) => globalThis.fetch(...args)) {}

  get<T>(path: string, options?: RequestOptions): Promise<T> {
    return this.request<T>('GET', path, undefined, options);
  }

  post<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
    return this.request<T>('POST', path, body, options);
  }

  put<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
    return this.request<T>('PUT', path, body, options);
  }

  patch<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
    return this.request<T>('PATCH', path, body, options);
  }

  del<T>(path: string, body?: unknown, options?: RequestOptions): Promise<T> {
    return this.request<T>('DELETE', path, body, options);
  }

  /** Subscribes to "session could not be refreshed" events. Returns the unsubscribe function. */
  onUnauthenticated(listener: UnauthenticatedListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  async request<T>(method: Method, path: string, body?: unknown, options: RequestOptions = {}): Promise<T> {
    const response = await this.send(method, path, body, options);
    if (response.ok) return parseBody<T>(response);

    if (response.status === 401 && !options.skipRefresh && !NO_REFRESH_RE.test(path)) {
      const scope = scopeOf(path);
      const refreshed = await this.refresh(scope);
      if (refreshed) {
        const retry = await this.send(method, path, body, options);
        if (retry.ok) return parseBody<T>(retry);
        if (retry.status === 401) this.emitUnauthenticated(scope);
        throw await errorFromResponse(retry);
      }
      this.emitUnauthenticated(scope);
    }
    throw await errorFromResponse(response);
  }

  /**
   * Refreshes the session of a scope. Concurrent callers share the same in-flight request.
   * Resolves true when new cookies were issued.
   */
  refresh(scope: Scope): Promise<boolean> {
    const inflight = this.refreshing.get(scope);
    if (inflight) return inflight;
    const url = scope === 'platform' ? endpoints.platformAuth.refresh : endpoints.auth.refresh;
    const promise = this.fetchImpl(url, {
      method: 'POST',
      credentials: 'include',
      headers: { Accept: 'application/json', [CSRF_HEADER]: CSRF_HEADER_VALUE },
    })
      .then((r) => r.ok)
      .catch(() => false)
      .finally(() => {
        this.refreshing.delete(scope);
      });
    this.refreshing.set(scope, promise);
    return promise;
  }

  private emitUnauthenticated(scope: Scope): void {
    for (const listener of this.listeners) {
      try {
        listener(scope);
      } catch {
        // listeners must not break the request flow
      }
    }
  }

  private async send(method: Method, path: string, body: unknown, options: RequestOptions): Promise<Response> {
    const headers: Record<string, string> = { Accept: 'application/json', ...options.headers };
    const init: RequestInit = { method, credentials: 'include', headers, signal: options.signal };
    if (method !== 'GET') headers[CSRF_HEADER] = CSRF_HEADER_VALUE;
    if (body !== undefined) {
      if (body instanceof FormData || body instanceof Blob || body instanceof URLSearchParams) {
        init.body = body;
      } else {
        headers['Content-Type'] = 'application/json';
        init.body = JSON.stringify(body);
      }
    }
    try {
      return await this.fetchImpl(buildUrl(path, options.query), init);
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw error;
      throw new ApiError(0, 'NETWORK_ERROR', NETWORK_MESSAGE);
    }
  }
}

async function parseBody<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  const type = response.headers.get('content-type') ?? '';
  if (type.includes('application/json')) return (await response.json()) as T;
  const text = await response.text();
  return (text ? text : undefined) as T;
}

/** Shared client instance used by the whole app (`api.get/post/put/patch/del`). */
export const api = new ApiClient();

/** User-facing message for any error (ApiError message, or a generic pt-BR fallback). */
export function errorMessage(error: unknown, fallback = GENERIC_MESSAGE): string {
  if (isApiError(error)) return error.message || fallback;
  return fallback;
}
