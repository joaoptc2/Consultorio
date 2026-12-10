import type { FastifyInstance, FastifyRequest } from 'fastify';
import { Errors } from '../http/errors.js';
import { normalizeHost } from './resolver.js';
import type { TenantContext } from './types.js';

/** Paths that never need a tenant (no Host resolution at all). */
const NO_TENANT_RE = [/^\/api\/health(?:[/?]|$)/, /^\/api\/m\/[^/]+\/public(?:[/?]|$)/, /^\/internal(?:[/?]|$)/];
/** API paths resolved when possible but not required to have a tenant. */
const OPTIONAL_TENANT_API_RE = [/^\/api\/platform(?:[/?]|$)/];
/** API paths that also answer on PLATFORM_HOST when it is not a clinic domain. */
const PLATFORM_HOST_API_RE = [/^\/api\/public\/bootstrap$/];

/**
 * Path of a request URL (query string removed), percent-decoded the same way the router
 * (find-my-way) decodes it before matching — so `/%61pi/auth/logout` is seen as `/api/auth/logout`
 * by the CSRF, tenancy and SPA checks. An encoded slash (`%2F`) stays encoded, exactly as in routing
 * (it never separates segments). Malformed escapes leave the path untouched.
 */
export function pathOf(url: string): string {
  const q = url.indexOf('?');
  const raw = q === -1 ? url : url.slice(0, q);
  if (!raw.includes('%')) return raw;
  try {
    return raw
      .split('/')
      .map((segment) => decodeURIComponent(segment).replace(/\//g, '%2F'))
      .join('/');
  } catch {
    return raw;
  }
}

export function isTenantRequiredPath(path: string): boolean {
  if (!path.startsWith('/api/') && path !== '/api') return false;
  if (NO_TENANT_RE.some((re) => re.test(path))) return false;
  if (OPTIONAL_TENANT_API_RE.some((re) => re.test(path))) return false;
  return true;
}

/**
 * Resolves `request.tenant` from the Host header for every request (except health, internal and
 * module public routes). Tenant-scoped `/api/*` routes get 404 TENANT_NOT_FOUND for unknown hosts
 * and 403 TENANT_SUSPENDED for suspended tenants. Non-API paths (SPA, manifest, icons) only get
 * `request.tenantOrNull` (null when unknown or suspended) and decide themselves.
 * When PLATFORM_HOST is set, `/api/platform/*` only answers on that host.
 */
export function registerTenancy(app: FastifyInstance): void {
  app.decorateRequest('tenantOrNull', null);
  app.decorateRequest('tenant', {
    getter(this: FastifyRequest): TenantContext {
      const t = this.tenantOrNull;
      if (!t) throw Errors.tenantNotFound();
      return t;
    },
  });

  app.addHook('onRequest', async (request) => {
    const path = pathOf(request.url);
    if (NO_TENANT_RE.some((re) => re.test(path))) return;

    const platformHost = app.core.env.PLATFORM_HOST;
    if (platformHost && path.startsWith('/api/platform') && normalizeHost(request.host) !== platformHost) {
      throw Errors.notFound();
    }

    const resolved = await app.core.tenants.resolve(request.host);
    if (resolved && resolved.status === 'active') {
      request.tenantOrNull = { id: resolved.id, slug: resolved.slug, name: resolved.name, timezone: resolved.timezone };
      return;
    }
    if (isTenantRequiredPath(path)) {
      if (!resolved && platformHost && normalizeHost(request.host) === platformHost && PLATFORM_HOST_API_RE.some((re) => re.test(path))) {
        return;
      }
      throw resolved ? Errors.tenantSuspended() : Errors.tenantNotFound();
    }
  });
}
