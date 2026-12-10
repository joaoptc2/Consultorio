import { z } from 'zod';
import { safeEqual } from '../crypto/index.js';
import type { ZodFastifyInstance } from '../modules/types.js';
import { normalizeHost } from '../tenancy/resolver.js';

const TlsAskQuery = z.object({
  domain: z.string().max(300).optional(),
  token: z.string().max(300).optional(),
});

/**
 * Internal endpoints (never exposed publicly — Caddy answers 404 for `/internal/*`).
 *
 * `GET /internal/tls-ask?domain=<d>[&token=<TLS_ASK_TOKEN>]` — Caddy on-demand TLS check:
 * 200 when the domain is registered in `tenant_domains` or equals PLATFORM_HOST, 404 otherwise.
 * When TLS_ASK_TOKEN is set, a missing/wrong `token` answers 403.
 */
export async function internalRoutes(app: ZodFastifyInstance): Promise<void> {
  const core = app.core;

  app.get('/internal/tls-ask', { schema: { querystring: TlsAskQuery } }, async (request, reply) => {
    reply.header('cache-control', 'no-store');
    reply.type('text/plain; charset=utf-8');
    const expected = core.env.TLS_ASK_TOKEN;
    if (expected && !safeEqual(request.query.token ?? '', expected)) {
      return reply.code(403).send('forbidden');
    }
    const domain = normalizeHost(request.query.domain ?? '');
    if (!domain) return reply.code(404).send('unknown domain');
    if (core.env.PLATFORM_HOST && domain === core.env.PLATFORM_HOST) return reply.code(200).send('ok');
    const known = await core.tenants.isKnownDomain(domain);
    return known ? reply.code(200).send('ok') : reply.code(404).send('unknown domain');
  });
}
