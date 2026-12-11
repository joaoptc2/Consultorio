import { and, eq } from 'drizzle-orm';
import { ChangePasswordBodySchema, MeResponseSchema, OkResponseSchema, UpdateProfileBodySchema, toE164 } from '@jornada/shared';
import { auditActor } from '../audit/index.js';
import { hashPassword, verifyPassword } from '../auth/passwords.js';
import { buildMeResponse } from '../auth/service.js';
import { users } from '../db/schema.js';
import { AppError, Errors } from '../http/errors.js';
import { requireAuth } from '../http/guards.js';
import type { ZodFastifyInstance } from '../modules/types.js';
import { emitPhoneChanged, phoneColumns } from './phone.js';
import { perUserRateLimit } from '../http/rate-limit.js';

/** Own profile (`/api/me`) and password change (`/api/me/password`). */
export async function meRoutes(app: ZodFastifyInstance): Promise<void> {
  const core = app.core;

  app.get('/api/me', { onRequest: requireAuth, schema: { response: { 200: MeResponseSchema } } }, async (request) =>
    buildMeResponse(request.user, request.tenant),
  );

  app.patch(
    '/api/me',
    { onRequest: requireAuth, schema: { body: UpdateProfileBodySchema, response: { 200: MeResponseSchema } } },
    async (request) => {
      const user = request.user;
      const body = request.body;
      const patch: Partial<typeof users.$inferInsert> = {};
      if (body.name !== undefined) patch.name = body.name;
      if (body.phone !== undefined) Object.assign(patch, phoneColumns(body.phone));
      if (body.avatarFileId !== undefined) {
        if (body.avatarFileId) {
          const file = await core.files.assertCanRead(user, body.avatarFileId);
          if (!file.mime.startsWith('image/')) throw Errors.validation('A foto de perfil precisa ser uma imagem.');
        }
        patch.avatarFileId = body.avatarFileId;
      }
      if (Object.keys(patch).length === 0) return buildMeResponse(user, request.tenant);
      const [row] = await core.db
        .update(users)
        .set(patch)
        .where(and(eq(users.tenantId, user.tenantId), eq(users.id, user.id)))
        .returning();
      await core.audit.log({
        ...auditActor(request),
        action: 'profile.update',
        entity: 'user',
        entityId: user.id,
        metadata: { fields: Object.keys(patch).filter((f) => f !== 'phoneE164') },
      });
      if (patch.phoneE164 !== undefined) {
        await emitPhoneChanged(core.events, { ...user, phoneE164: toE164(user.phone) }, patch.phoneE164 ?? null, user.id);
      }
      return buildMeResponse(row!, request.tenant);
    },
  );

  app.post(
    '/api/me/password',
    {
      onRequest: requireAuth,
      config: { rateLimit: perUserRateLimit('me-password', 10, '1 minute') },
      schema: { body: ChangePasswordBodySchema, response: { 200: OkResponseSchema } },
    },
    async (request) => {
      const user = request.user;
      const [row] = await core.db
        .select({ passwordHash: users.passwordHash })
        .from(users)
        .where(and(eq(users.tenantId, user.tenantId), eq(users.id, user.id)))
        .limit(1);
      if (!row?.passwordHash || !(await verifyPassword(row.passwordHash, request.body.currentPassword))) {
        throw new AppError(400, 'INVALID_PASSWORD', 'Senha atual incorreta.');
      }
      await core.db
        .update(users)
        .set({ passwordHash: await hashPassword(request.body.newPassword) })
        .where(and(eq(users.tenantId, user.tenantId), eq(users.id, user.id)));
      await core.auth.revokeAllUserSessions(user.tenantId, user.id, user.sessionId);
      await core.audit.log({ ...auditActor(request), action: 'profile.password_change', entity: 'user', entityId: user.id });
      return { ok: true as const };
    },
  );
}
