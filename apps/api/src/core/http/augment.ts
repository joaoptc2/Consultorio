import type { AuthUser, PlatformAdminContext } from '../auth/types.js';
import type { CoreContext } from '../context.js';
import type { TenantContext } from '../tenancy/types.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** Core services (db, env, events, jobs, notify, ...). */
    core: CoreContext;
    /** Hook: requires a valid tenant session (cookie `jr_at`) and sets `request.user`; 401 otherwise. */
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    /** Hook: requires a platform admin session (cookie `jr_pat`) and sets `request.platformAdmin`. */
    authenticatePlatform: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
  }
  interface FastifyRequest {
    /**
     * Tenant resolved from the Host header. Accessing it when no tenant matched throws
     * 404 TENANT_NOT_FOUND (it is always set on tenant-scoped `/api/*` routes).
     */
    readonly tenant: TenantContext;
    /** Tenant resolved from Host, or null (platform/internal/module public routes, unknown hosts). */
    tenantOrNull: TenantContext | null;
    /** Authenticated user. Accessing it before `authenticate` ran (or without session) throws 401. */
    readonly user: AuthUser;
    /** Authenticated user or null. */
    userOrNull: AuthUser | null;
    /** Authenticated platform admin or null (set by `requirePlatformAdmin`). */
    platformAdmin: PlatformAdminContext | null;
  }
  interface FastifyReply {
    /** Per-response CSP nonce for inline `<script>` tags (e.g. `window.__BOOTSTRAP__`). */
    scriptNonce: string;
  }
}

export {};
