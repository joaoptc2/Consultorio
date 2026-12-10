import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { ModuleKey } from '@jornada/shared';
import { createModuleContext } from '../context.js';
import { Errors } from '../http/errors.js';

/** preHandler-style guard: session + module enabled for the request tenant (403 MODULE_DISABLED). */
export function moduleGuard(key: ModuleKey) {
  return async function guard(request: FastifyRequest, reply: FastifyReply): Promise<void> {
    await request.server.authenticate(request, reply);
    const enabled = await request.server.core.modules.isEnabled(request.user.tenantId, key);
    if (!enabled) throw Errors.moduleDisabled();
  };
}

/**
 * Mounts every installed module: `routes` under `/api/m/<key>` (guarded) and `publicRoutes` under
 * `/api/m/<key>/public` (unguarded: no session, no tenant from Host, no CSRF).
 */
export async function mountModules(app: FastifyInstance): Promise<void> {
  const core = app.core;
  for (const def of core.registry.ordered) {
    const ctx = createModuleContext(core, def.key);
    if (def.routes) {
      const routes = def.routes;
      await app.register(
        async (scope) => {
          scope.addHook('onRequest', moduleGuard(def.key));
          await routes(scope.withTypeProvider<ZodTypeProvider>(), ctx);
        },
        { prefix: `/api/m/${def.key}` },
      );
    }
    if (def.publicRoutes) {
      const publicRoutes = def.publicRoutes;
      await app.register(
        async (scope) => {
          await publicRoutes(scope.withTypeProvider<ZodTypeProvider>(), ctx);
        },
        { prefix: `/api/m/${def.key}/public` },
      );
    }
  }
}
