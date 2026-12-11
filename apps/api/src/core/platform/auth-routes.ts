import { eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { OkResponseSchema, PlatformLoginBodySchema, PlatformMeResponseSchema } from '@jornada/shared';
import { LOGIN_LOCKOUT, assertNotLockedOut, platformAccountKey, recentLoginFailures } from '../auth/lockout.js';

/** 10 attempts/min per platform account (e-mail only: the Host does not matter on /api/platform). */
const platformLoginRateLimit = { max: 10, timeWindow: '1 minute', hook: 'preHandler' as const, keyGenerator: platformAccountKey };
import {
  PLATFORM_ACCESS_COOKIE,
  PLATFORM_REFRESH_COOKIE,
  clearPlatformCookies,
  setPlatformCookies,
} from '../auth/cookies.js';
import { verifyAgainstDummy, verifyPassword } from '../auth/passwords.js';
import { platformAdmins } from '../db/schema.js';
import { AppError, Errors } from '../http/errors.js';
import { requirePlatformAdmin } from '../http/guards.js';
import type { ZodFastifyInstance } from '../modules/types.js';
import { platformAdminToDto } from './service.js';

function meta(request: FastifyRequest) {
  return { userAgent: request.headers['user-agent'] ?? null, ip: request.ip };
}

/** Platform admin authentication (`/api/platform/auth/*`, cookies `jr_pat` / `jr_prt`, aud "platform"). */
export async function platformAuthRoutes(app: ZodFastifyInstance): Promise<void> {
  const core = app.core;

  app.post(
    '/api/platform/auth/login',
    { config: { rateLimit: platformLoginRateLimit }, schema: { body: PlatformLoginBodySchema, response: { 200: PlatformMeResponseSchema } } },
    async (request, reply) => {
      const { email, password } = request.body;
      const normalizedEmail = email.trim().toLowerCase();
      const [admin] = await core.db.select().from(platformAdmins).where(eq(platformAdmins.email, email)).limit(1);
      const scope = { tenantId: null, action: 'platform.login_failed', accountId: admin?.id ?? null, email: normalizedEmail, lastLoginAt: admin?.lastLoginAt ?? null };
      await assertNotLockedOut(core.db, scope);
      const fail = async (): Promise<never> => {
        await core.audit.log({
          tenantId: null,
          actorType: admin ? 'platform_admin' : 'anonymous',
          actorId: admin?.id ?? null,
          action: 'platform.login_failed',
          entity: admin ? 'platform_admin' : null,
          entityId: admin?.id ?? null,
          ip: request.ip,
          metadata: { email: normalizedEmail },
        });
        const { count: failures } = await recentLoginFailures(core.db, scope);
        if (failures === LOGIN_LOCKOUT.maxFailures) {
          await core.audit.log({
            tenantId: null,
            actorType: 'anonymous',
            action: 'platform.login_locked',
            entity: admin ? 'platform_admin' : null,
            entityId: admin?.id ?? null,
            ip: request.ip,
            metadata: { email: normalizedEmail, failures },
          });
        }
        throw new AppError(401, 'INVALID_CREDENTIALS', 'E-mail ou senha incorretos.');
      };
      if (!admin) {
        await verifyAgainstDummy(password);
        return fail();
      }
      if (!(await verifyPassword(admin.passwordHash, password))) return fail();
      const session = await core.auth.createPlatformSession(admin, meta(request));
      await core.db.update(platformAdmins).set({ lastLoginAt: new Date() }).where(eq(platformAdmins.id, admin.id));
      await core.audit.log({ tenantId: null, actorType: 'platform_admin', actorId: admin.id, action: 'platform.login', ip: request.ip });
      setPlatformCookies(reply, core.env, session.accessToken, session.refreshToken);
      return { admin: platformAdminToDto(admin) };
    },
  );

  app.post('/api/platform/auth/refresh', { schema: { response: { 200: PlatformMeResponseSchema } } }, async (request, reply) => {
    const result = await core.auth.refreshPlatformSession(request.cookies[PLATFORM_REFRESH_COOKIE], meta(request));
    if (!result) {
      clearPlatformCookies(reply, core.env);
      throw Errors.unauthenticated('Sua sessão expirou. Entre novamente.');
    }
    setPlatformCookies(reply, core.env, result.accessToken, result.refreshToken ?? undefined);
    return { admin: platformAdminToDto(result.admin) };
  });

  app.post('/api/platform/auth/logout', { schema: { response: { 200: OkResponseSchema } } }, async (request, reply) => {
    const admin = await core.auth.authenticatePlatformToken(request.cookies[PLATFORM_ACCESS_COOKIE]);
    if (admin) {
      await core.auth.revokeSession(admin.sessionId);
      await core.audit.log({ tenantId: null, actorType: 'platform_admin', actorId: admin.id, action: 'platform.logout', ip: request.ip });
    } else {
      await core.auth.revokeByRefreshToken(request.cookies[PLATFORM_REFRESH_COOKIE]);
    }
    clearPlatformCookies(reply, core.env);
    return { ok: true as const };
  });

  app.get(
    '/api/platform/auth/me',
    { onRequest: requirePlatformAdmin, schema: { response: { 200: PlatformMeResponseSchema } } },
    async (request) => ({ admin: platformAdminToDto(request.platformAdmin!) }),
  );
}
