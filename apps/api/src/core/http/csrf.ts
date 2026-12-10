import type { FastifyInstance } from 'fastify';
import { AppError } from './errors.js';
import { pathOf } from '../tenancy/plugin.js';

export const CSRF_HEADER = 'x-requested-with';
export const CSRF_HEADER_VALUE = 'jornada';

const MUTATING = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const EXEMPT_RE = /^\/api\/m\/[^/]+\/public(?:\/|$)/;

/**
 * CSRF defense: every mutating `/api/*` request must carry `X-Requested-With: jornada` (a custom
 * header cannot be sent cross-site without a CORS preflight, which we never allow). Module public
 * routes (`/api/m/<key>/public/*`, webhooks/callbacks) are exempt.
 */
export function registerCsrf(app: FastifyInstance): void {
  app.addHook('onRequest', async (request) => {
    if (!MUTATING.has(request.method)) return;
    const path = pathOf(request.url);
    if (!path.startsWith('/api/') || EXEMPT_RE.test(path)) return;
    if (request.headers[CSRF_HEADER] !== CSRF_HEADER_VALUE) {
      throw new AppError(403, 'CSRF_REJECTED', 'Requisição bloqueada por segurança. Recarregue a página e tente novamente.');
    }
  });
}
