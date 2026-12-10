import { describe, expect, it, vi } from 'vitest';
import { ApiClient, ApiError } from './client';

type Handler = (url: string, init: RequestInit) => Response | Promise<Response>;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function setup(handler: Handler) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  });
  const client = new ApiClient(fetchMock as unknown as typeof fetch);
  return { client, calls, fetchMock };
}

const unauthenticated = () => json(401, { error: { code: 'UNAUTHENTICATED', message: 'Sessão expirada' } });

describe('ApiClient', () => {
  it('sends JSON with credentials and the CSRF header only on mutations', async () => {
    const { client, calls } = setup(() => json(200, { ok: true }));
    await client.get('/api/me');
    await client.post('/api/me/password', { a: 1 });

    expect(calls[0]!.init.credentials).toBe('include');
    expect((calls[0]!.init.headers as Record<string, string>)['X-Requested-With']).toBeUndefined();
    const postHeaders = calls[1]!.init.headers as Record<string, string>;
    expect(postHeaders['X-Requested-With']).toBe('jornada');
    expect(postHeaders['Content-Type']).toBe('application/json');
    expect(calls[1]!.init.body).toBe(JSON.stringify({ a: 1 }));
  });

  it('serializes query params, skipping empty values', async () => {
    const { client, calls } = setup(() => json(200, {}));
    await client.get('/api/patients', { query: { q: 'ana maria', page: 2, status: undefined, empty: '', tags: ['a', 'b'] } });
    expect(calls[0]!.url).toBe('/api/patients?q=ana+maria&page=2&tags=a&tags=b');
  });

  it('refreshes the session once on 401 and retries the request', async () => {
    let meCalls = 0;
    const { client, calls } = setup((url) => {
      if (url === '/api/auth/refresh') return json(200, { ok: true });
      meCalls += 1;
      return meCalls === 1 ? unauthenticated() : json(200, { user: { id: 'u1' } });
    });
    const result = await client.get<{ user: { id: string } }>('/api/auth/me');
    expect(result.user.id).toBe('u1');
    expect(calls.map((c) => c.url)).toEqual(['/api/auth/me', '/api/auth/refresh', '/api/auth/me']);
    const refreshInit = calls[1]!.init;
    expect(refreshInit.method).toBe('POST');
    expect((refreshInit.headers as Record<string, string>)['X-Requested-With']).toBe('jornada');
  });

  it('shares a single in-flight refresh between concurrent 401s (single-flight)', async () => {
    let refreshed = false;
    let resolveRefresh: (r: Response) => void = () => undefined;
    const { client, calls } = setup((url) => {
      if (url === '/api/auth/refresh') {
        return new Promise<Response>((resolve) => {
          resolveRefresh = (r) => {
            refreshed = true;
            resolve(r);
          };
        });
      }
      return refreshed ? json(200, { url }) : unauthenticated();
    });

    const pending = Promise.all([client.get('/api/a'), client.get('/api/b'), client.post('/api/c')]);
    await vi.waitFor(() => expect(calls.filter((c) => c.url === '/api/auth/refresh')).toHaveLength(1));
    resolveRefresh(json(200, { ok: true }));
    const results = await pending;

    expect(results).toEqual([{ url: '/api/a' }, { url: '/api/b' }, { url: '/api/c' }]);
    expect(calls.filter((c) => c.url === '/api/auth/refresh')).toHaveLength(1);
  });

  it('throws the original 401 and notifies listeners when the refresh fails', async () => {
    const { client, calls } = setup((url) => (url === '/api/auth/refresh' ? json(401, {}) : unauthenticated()));
    const listener = vi.fn();
    client.onUnauthenticated(listener);

    const error = await client.get('/api/me').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).status).toBe(401);
    expect((error as ApiError).code).toBe('UNAUTHENTICATED');
    expect(listener).toHaveBeenCalledWith('tenant');
    expect(calls.map((c) => c.url)).toEqual(['/api/me', '/api/auth/refresh']);
  });

  it('uses the platform refresh endpoint for /api/platform requests', async () => {
    let first = true;
    const { client, calls } = setup((url) => {
      if (url === '/api/platform/auth/refresh') return json(200, { admin: {} });
      if (first) {
        first = false;
        return unauthenticated();
      }
      return json(200, { items: [] });
    });
    await client.get('/api/platform/tenants');
    expect(calls.map((c) => c.url)).toEqual(['/api/platform/tenants', '/api/platform/auth/refresh', '/api/platform/tenants']);
  });

  it('never refreshes for the auth endpoints themselves', async () => {
    const { client, calls } = setup(() => json(401, { error: { code: 'INVALID_CREDENTIALS', message: 'E-mail ou senha incorretos.' } }));
    const error = (await client.post('/api/auth/login', { email: 'a@b.c', password: 'x' }).catch((e: unknown) => e)) as ApiError;
    expect(error.code).toBe('INVALID_CREDENTIALS');
    expect(error.message).toBe('E-mail ou senha incorretos.');
    expect(calls).toHaveLength(1);
  });

  it('does not refresh when skipRefresh is set', async () => {
    const { client, calls } = setup(() => unauthenticated());
    await expect(client.get('/api/public/bootstrap', { skipRefresh: true })).rejects.toBeInstanceOf(ApiError);
    expect(calls).toHaveLength(1);
  });

  it('parses API errors with details and exposes field errors', async () => {
    const { client } = setup(() =>
      json(400, {
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Verifique os dados informados.',
          details: [{ path: 'body.email', message: 'E-mail inválido' }],
        },
      }),
    );
    const error = (await client.post('/api/patients', {}).catch((e: unknown) => e)) as ApiError;
    expect(error.status).toBe(400);
    expect(error.code).toBe('VALIDATION_ERROR');
    expect(error.fieldErrors).toEqual({ email: 'E-mail inválido' });
  });

  it('maps network failures to ApiError status 0', async () => {
    const client = new ApiClient((async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch);
    const error = (await client.get('/api/me').catch((e: unknown) => e)) as ApiError;
    expect(error.status).toBe(0);
    expect(error.code).toBe('NETWORK_ERROR');
  });
});
