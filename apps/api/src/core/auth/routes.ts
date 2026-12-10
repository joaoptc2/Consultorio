import { and, eq } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  AcceptInviteBodySchema,
  ForgotPasswordBodySchema,
  InviteViewSchema,
  LoginBodySchema,
  MeResponseSchema,
  OkResponseSchema,
  ResetPasswordBodySchema,
  ResetTokenViewSchema,
  type Role,
} from '@jornada/shared';
import { auditActor } from '../audit/index.js';
import { patientProfiles, users } from '../db/schema.js';
import { AppError, Errors } from '../http/errors.js';
import { requireAuth } from '../http/guards.js';
import { renderEmailHtml } from '../mail/index.js';
import type { ZodFastifyInstance } from '../modules/types.js';
import { loadTenantTheme, themeCopy } from '../tenancy/theme.js';
import { findTenantUserByEmail, requestBaseUrl } from '../users/service.js';
import { ACCESS_COOKIE, REFRESH_COOKIE, clearAuthCookies, setAuthCookies } from './cookies.js';
import { hashPassword, verifyAgainstDummy, verifyPassword } from './passwords.js';
import { buildMeResponse } from './service.js';

const TokenParams = z.object({ token: z.string().min(10).max(200) });

function emailKey(request: FastifyRequest): string {
  const body = request.body as { email?: unknown } | undefined;
  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase().slice(0, 254) : '';
  return `${request.host}|${request.ip}|${email}`;
}

/** 10 attempts/min per IP + e-mail (+ host) — login and password recovery. */
export const loginRateLimit = { max: 10, timeWindow: '1 minute', hook: 'preHandler' as const, keyGenerator: emailKey };
/** Token endpoints (invite/reset): 20/min per IP. */
const tokenRateLimit = { max: 20, timeWindow: '1 minute', hook: 'onRequest' as const, keyGenerator: (r: FastifyRequest) => `${r.host}|${r.ip}` };

function meta(request: FastifyRequest) {
  return { userAgent: request.headers['user-agent'] ?? null, ip: request.ip };
}

export async function authRoutes(app: ZodFastifyInstance): Promise<void> {
  const core = app.core;

  app.post(
    '/api/auth/login',
    {
      config: { rateLimit: loginRateLimit },
      schema: { body: LoginBodySchema, response: { 200: MeResponseSchema } },
    },
    async (request, reply) => {
      const tenant = request.tenant;
      const { email, password } = request.body;
      const user = await findTenantUserByEmail(core, tenant.id, email);
      const invalid = new AppError(401, 'INVALID_CREDENTIALS', 'E-mail ou senha incorretos.');
      if (!user || !user.passwordHash) {
        await verifyAgainstDummy(password);
        await core.audit.log({ ...auditActor(request), action: 'auth.login_failed', metadata: { email, reason: 'unknown_or_invited' } });
        throw invalid;
      }
      const ok = await verifyPassword(user.passwordHash, password);
      if (!ok) {
        await core.audit.log({
          ...auditActor(request),
          action: 'auth.login_failed',
          entity: 'user',
          entityId: user.id,
          metadata: { reason: 'wrong_password' },
        });
        throw invalid;
      }
      if (user.status !== 'active') {
        throw new AppError(403, 'ACCOUNT_DISABLED', 'Seu acesso está desativado. Fale com a clínica.');
      }
      const session = await core.auth.createUserSession({ id: user.id, tenantId: tenant.id, role: user.role as Role }, meta(request));
      await core.db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id));
      await core.audit.log({
        tenantId: tenant.id,
        actorType: 'user',
        actorId: user.id,
        action: 'auth.login',
        entity: 'user',
        entityId: user.id,
        ip: request.ip,
        metadata: { userAgent: request.headers['user-agent']?.slice(0, 200) ?? null },
      });
      setAuthCookies(reply, core.env, session.accessToken, session.refreshToken);
      return buildMeResponse(user, tenant);
    },
  );

  app.post('/api/auth/refresh', { schema: { response: { 200: OkResponseSchema } } }, async (request, reply) => {
    const tenant = request.tenant;
    const result = await core.auth.refreshUserSession(request.cookies[REFRESH_COOKIE], tenant.id, meta(request));
    if (!result) {
      clearAuthCookies(reply, core.env);
      throw Errors.unauthenticated('Sua sessão expirou. Entre novamente.');
    }
    setAuthCookies(reply, core.env, result.accessToken, result.refreshToken ?? undefined);
    return { ok: true as const };
  });

  app.post('/api/auth/logout', { schema: { response: { 200: OkResponseSchema } } }, async (request, reply) => {
    const tenant = request.tenantOrNull;
    let revoked = false;
    if (tenant) {
      const user = await core.auth.authenticateAccessToken(request.cookies[ACCESS_COOKIE], tenant.id);
      if (user) {
        await core.auth.revokeSession(user.sessionId);
        await core.audit.log({ tenantId: tenant.id, actorType: 'user', actorId: user.id, action: 'auth.logout', ip: request.ip });
        revoked = true;
      }
    }
    if (!revoked) await core.auth.revokeByRefreshToken(request.cookies[REFRESH_COOKIE]);
    clearAuthCookies(reply, core.env);
    return { ok: true as const };
  });

  app.get('/api/auth/me', { onRequest: requireAuth, schema: { response: { 200: MeResponseSchema } } }, async (request) => {
    return buildMeResponse(request.user, request.tenant);
  });

  // ------------------------------------------------------------------ invites

  app.get(
    '/api/auth/invite/:token',
    { config: { rateLimit: tokenRateLimit }, schema: { params: TokenParams, response: { 200: InviteViewSchema } } },
    async (request) => {
      const tenant = request.tenant;
      const { user, expiresAt } = await core.auth.findUserToken(tenant.id, request.params.token, 'invite');
      const theme = await loadTenantTheme(core.db, tenant.id);
      return {
        name: user.name,
        email: user.email,
        role: user.role as Role,
        tenantName: theme.brand.name,
        expiresAt: expiresAt.toISOString(),
        requiresConsent: user.role === 'patient',
      };
    },
  );

  app.post(
    '/api/auth/invite/:token/accept',
    {
      config: { rateLimit: tokenRateLimit },
      schema: { params: TokenParams, body: AcceptInviteBodySchema, response: { 200: MeResponseSchema } },
    },
    async (request, reply) => {
      const tenant = request.tenant;
      const found = await core.auth.findUserToken(tenant.id, request.params.token, 'invite');
      const isPatient = found.user.role === 'patient';
      if (isPatient && request.body.acceptTerms !== true) {
        throw Errors.validation('Para continuar, aceite os termos de uso e a política de privacidade.', [
          { path: 'acceptTerms', message: 'Obrigatório' },
        ]);
      }
      const passwordHash = await hashPassword(request.body.password);
      if (!(await core.auth.consumeUserToken(found.tokenId))) {
        throw new AppError(404, 'INVITE_INVALID', 'Convite inválido ou já utilizado.');
      }
      const now = new Date();
      const [user] = await core.db
        .update(users)
        .set({ passwordHash, status: 'active', lastLoginAt: now })
        .where(and(eq(users.id, found.user.id), eq(users.tenantId, tenant.id)))
        .returning();
      if (isPatient) {
        await core.db
          .insert(patientProfiles)
          .values({ userId: user!.id, tenantId: tenant.id, consentAt: now })
          .onConflictDoUpdate({ target: patientProfiles.userId, set: { consentAt: now } });
      }
      // A new password invalidates every previous session of the account.
      await core.auth.revokeAllUserSessions(tenant.id, user!.id);
      const session = await core.auth.createUserSession({ id: user!.id, tenantId: tenant.id, role: user!.role as Role }, meta(request));
      await core.audit.log({
        tenantId: tenant.id,
        actorType: 'user',
        actorId: user!.id,
        action: 'auth.invite_accepted',
        entity: 'user',
        entityId: user!.id,
        ip: request.ip,
        metadata: isPatient ? { consent: true } : {},
      });
      if (found.user.status === 'invited') {
        await core.events.emit('user.activated', { tenantId: tenant.id, userId: user!.id, role: user!.role });
      }
      setAuthCookies(reply, core.env, session.accessToken, session.refreshToken);
      return buildMeResponse(user!, tenant);
    },
  );

  // ------------------------------------------------------------------ password reset

  app.post(
    '/api/auth/forgot-password',
    { config: { rateLimit: { ...loginRateLimit, max: 5 } }, schema: { body: ForgotPasswordBodySchema, response: { 200: OkResponseSchema } } },
    async (request) => {
      const tenant = request.tenant;
      const user = await findTenantUserByEmail(core, tenant.id, request.body.email);
      if (user && user.status === 'active' && user.passwordHash && core.mail.enabled) {
        const { token } = await core.auth.createUserToken({ tenantId: tenant.id, userId: user.id, kind: 'password_reset' });
        const link = `${requestBaseUrl(request)}/redefinir-senha/${token}`;
        const theme = await loadTenantTheme(core.db, tenant.id);
        const vars = { firstName: user.name.split(/\s+/)[0] ?? user.name, name: user.name, clinic: theme.brand.name, link };
        const subject = themeCopy(theme, 'reset.email.subject', 'Redefinição de senha — {clinic}', vars);
        const intro = 'Recebemos um pedido para redefinir a sua senha. Clique no botão abaixo para criar uma nova senha.';
        const footer = 'O link é válido por 1 hora. Se você não pediu a redefinição, ignore este e-mail — sua senha continua a mesma.';
        try {
          await core.mail.send({
            to: user.email,
            subject,
            fromName: theme.brand.name,
            text: `Olá, ${vars.firstName}!\n\n${intro}\n\n${link}\n\n${footer}`,
            html: renderEmailHtml({ title: `Olá, ${vars.firstName}!`, paragraphs: [intro], action: { label: 'Redefinir senha', url: link }, footer }),
          });
          await core.audit.log({ tenantId: tenant.id, actorType: 'anonymous', action: 'auth.password_reset_requested', entity: 'user', entityId: user.id, ip: request.ip });
        } catch (err) {
          request.log.error({ err }, 'failed to send password reset e-mail');
        }
      }
      // Same answer whether or not the account exists (no user enumeration).
      return { ok: true as const };
    },
  );

  app.get(
    '/api/auth/reset-password/:token',
    { config: { rateLimit: tokenRateLimit }, schema: { params: TokenParams, response: { 200: ResetTokenViewSchema } } },
    async (request) => {
      const { user, expiresAt } = await core.auth.findUserToken(request.tenant.id, request.params.token, 'password_reset');
      return { name: user.name, email: user.email, expiresAt: expiresAt.toISOString() };
    },
  );

  app.post(
    '/api/auth/reset-password',
    { config: { rateLimit: tokenRateLimit }, schema: { body: ResetPasswordBodySchema, response: { 200: OkResponseSchema } } },
    async (request, reply) => {
      const tenant = request.tenant;
      const found = await core.auth.findUserToken(tenant.id, request.body.token, 'password_reset');
      const passwordHash = await hashPassword(request.body.password);
      if (!(await core.auth.consumeUserToken(found.tokenId))) {
        throw new AppError(404, 'INVITE_INVALID', 'Link de redefinição inválido ou já utilizado.');
      }
      await core.db
        .update(users)
        .set({ passwordHash })
        .where(and(eq(users.id, found.user.id), eq(users.tenantId, tenant.id)));
      await core.auth.revokeAllUserSessions(tenant.id, found.user.id);
      await core.audit.log({
        tenantId: tenant.id,
        actorType: 'user',
        actorId: found.user.id,
        action: 'auth.password_reset',
        entity: 'user',
        entityId: found.user.id,
        ip: request.ip,
      });
      clearAuthCookies(reply, core.env);
      return { ok: true as const };
    },
  );

}
