import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { BootstrapResponseSchema } from '@jornada/shared';
import { AppError } from '../http/errors.js';
import type { ZodFastifyInstance } from '../modules/types.js';
import { buildBootstrap } from './service.js';

/** `GET /api/health` and `GET /api/public/bootstrap`. */
export async function publicRoutes(app: ZodFastifyInstance): Promise<void> {
  const core = app.core;

  app.get('/api/health', { schema: { response: { 200: z.object({ ok: z.literal(true) }) } } }, async (_request, reply) => {
    try {
      await core.db.execute(sql`select 1`);
    } catch (err) {
      app.log.error({ err }, 'health check: database unavailable');
      throw new AppError(503, 'SERVICE_UNAVAILABLE', 'Banco de dados indisponível.');
    }
    reply.header('cache-control', 'no-store');
    return { ok: true as const };
  });

  app.get('/api/public/bootstrap', { schema: { response: { 200: BootstrapResponseSchema } } }, async (request, reply) => {
    const payload = await buildBootstrap(core, request.tenant);
    reply.header('cache-control', 'no-cache');
    return payload;
  });
}
