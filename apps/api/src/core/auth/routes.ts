import { and, eq, isNull } from 'drizzle-orm';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import {
  LEGAL_DOCUMENT_KINDS,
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
import { type UserRow, users } from '../db/schema.js';
import { AppError, Errors } from '../http/errors.js';
import { requireAuth } from '../http/guards.js';
import { passwordChangedEmail, passwordResetEmail, resolveEmailLogoUrl } from '../mail/templates.js';
import { assertShownVersions, currentLegalDocuments, recordConsents } from '../privacy/legal.js';
import type { ZodFastifyInstance } from '../modules/types.js';
import { loadTenantTheme } from '../tenancy/theme.js';
import { findTenantUserByEmail, tenantLinkBaseUrl } from '../users/service.js';
import { ACCESS_COOKIE, REFRESH_COOKIE, clearAuthCookies, setAuthCookies } from './cookies.js';
import { LOGIN_LOCKOUT, assertNotLockedOut, recentLoginFailures, tenantAccountKey } from './lockout.js';
import { hashPassword, verifyAgainstDummy, verifyPassword } from './passwords.js';
import { PASSWORD_RESET_TTL_MS, buildMeResponse } from './service.js';

const TokenParams = z.object({ token: z.string().min(10).max(200) });

/** 10 attempts/min per account (tenant + e-mail, whatever the Host spelling or IP) — login and password recovery. */
export const loginRateLimit = { max: 10, timeWindow: '1 minute', hook: 'preHandler' as const, keyGenerator: tenantAccountKey };
/** Token endpoints (invite/reset): 20/min per IP (tokens are 256-bit random; this only curbs scanning). */
const tokenRateLimit = { max: 20, timeWindow: '1 minute', hook: 'onRequest' as const, keyGenerator: (r: FastifyRequest) => `token|${r.ip}` };

function meta(request: FastifyRequest) {
  return { userAgent: request.headers['user-agent'] ?? null, ip: request.ip };
}

/**
 * An invite only activates an account that never had a password. Older invite links of an account
 * that is already active (the team used to "re-invite" for recovery) are refused: recovery is a
 * password reset link now and never records consent (SEC-4).
 */
function assertNotActivated(user: UserRow): void {
  if (user.passwordHash) {
    throw new AppError(
      410,
      'INVITE_ACCOUNT_ACTIVE',
      'Esta conta já foi ativada. Para recuperar o acesso, use “Esqueci minha senha” ou peça um link de recuperação à clínica.',
    );
  }
}

export async function authRoutes(app: ZodFastifyInstance): Promise<void> {
  const core = app.core;

  /**
   * Tells the account owner that the password changed: in-app notification and, when SMTP is
   * configured, an e-mail (the channel a person who lost the account still reads).
   */
  async function notifyPasswordChanged(request: FastifyRequest, user: UserRow, byTeamLink: boolean): Promise<void> {
    const tenantId = user.tenantId;
    try {
      const theme = await loadTenantTheme(core.db, tenantId);
      const clinic = theme.brand.name;
      const body = byTeamLink
        ? `Sua senha foi redefinida por um link de recuperação enviado pela equipe da ${clinic}. Se não foi você, fale com a clínica.`
        : 'Sua senha foi redefinida. Se não foi você, fale com a clínica.';
      await core.notify.notify({
        tenantId,
        userIds: [user.id],
        type: byTeamLink ? 'auth.recovery_completed' : 'auth.password_reset',
        title: 'Senha redefinida',
        body,
        push: false,
        vars: { firstName: user.name.trim().split(/\s+/)[0] ?? user.name },
      });
      if (core.mail.enabled && user.email) {
        const baseUrl = await tenantLinkBaseUrl(core, request);
        const logoUrl = await resolveEmailLogoUrl(core.branding, tenantId, baseUrl);
        const mail = passwordChangedEmail({ theme, logoUrl }, { name: user.name, link: `${baseUrl}/entrar`, byTeamLink });
        await core.mail.send({ to: user.email, subject: mail.subject, fromName: mail.fromName, text: mail.text, html: mail.html });
      }
    } catch (err) {
      request.log.error({ err, userId: user.id }, 'failed to notify password change');
    }
  }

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
      const normalizedEmail = email.trim().toLowerCase();
      const scope = {
        tenantId: tenant.id,
        action: 'auth.login_failed',
        accountId: user?.id ?? null,
        email: normalizedEmail,
        lastLoginAt: user?.lastLoginAt ?? null,
      };
      // Per-account lockout (unknown e-mails lock the same way: no account enumeration).
      await assertNotLockedOut(core.db, scope);
      const fail = async (entry: { entityId?: string; reason: string }) => {
        await core.audit.log({
          ...auditActor(request),
          action: 'auth.login_failed',
          entity: entry.entityId ? 'user' : null,
          entityId: entry.entityId ?? null,
          metadata: { email: normalizedEmail, reason: entry.reason },
        });
        const { count: failures } = await recentLoginFailures(core.db, scope);
        if (failures === LOGIN_LOCKOUT.maxFailures) {
          await core.audit.log({
            ...auditActor(request),
            action: 'auth.login_locked',
            entity: entry.entityId ? 'user' : null,
            entityId: entry.entityId ?? null,
            metadata: { email: normalizedEmail, failures, windowMinutes: LOGIN_LOCKOUT.windowMs / 60_000 },
          });
        }
        throw invalid;
      };
      if (!user || !user.passwordHash) {
        await verifyAgainstDummy(password);
        return fail({ reason: 'unknown_or_invited' });
      }
      const ok = await verifyPassword(user.passwordHash, password);
      if (!ok) return fail({ entityId: user.id, reason: 'wrong_password' });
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
      assertNotActivated(user);
      const theme = await loadTenantTheme(core.db, tenant.id);
      const requiresConsent = user.role === 'patient';
      const documents = requiresConsent ? (await currentLegalDocuments(core.db, tenant.id)).map((d) => ({ kind: d.kind, version: d.version })) : [];
      return {
        name: user.name,
        email: user.email,
        role: user.role as Role,
        tenantName: theme.brand.name,
        expiresAt: expiresAt.toISOString(),
        requiresConsent,
        documents,
        phoneE164: user.phoneE164 ?? null,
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
      assertNotActivated(found.user);
      const isPatient = found.user.role === 'patient';
      if (isPatient && request.body.acceptTerms !== true) {
        throw Errors.validation('Para continuar, aceite os termos de uso e a política de privacidade.', [
          { path: 'acceptTerms', message: 'Obrigatório' },
        ]);
      }
      const documents = isPatient ? await currentLegalDocuments(core.db, tenant.id) : [];
      if (isPatient) assertShownVersions(documents, request.body.documents, LEGAL_DOCUMENT_KINDS);
      const passwordHash = await hashPassword(request.body.password);
      if (!(await core.auth.consumeUserToken(found.tokenId))) {
        throw new AppError(404, 'INVITE_INVALID', 'Convite inválido ou já utilizado.');
      }
      const now = new Date();
      // Only a never-activated account gets here (assertNotActivated + the password_hash guard below),
      // so the consent recorded is the patient's own first acceptance — never a recovery.
      const [user] = await core.db
        .update(users)
        .set({ passwordHash, status: 'active', lastLoginAt: now })
        .where(and(eq(users.id, found.user.id), eq(users.tenantId, tenant.id), isNull(users.passwordHash)))
        .returning();
      if (!user) throw new AppError(404, 'INVITE_INVALID', 'Convite inválido ou já utilizado.');
      const consents = isPatient
        ? await recordConsents(core.db, {
            tenantId: tenant.id,
            userId: user.id,
            documents,
            channel: 'invite',
            ip: request.ip,
            userAgent: request.headers['user-agent'] ?? null,
          })
        : [];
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
        metadata: isPatient
          ? { consent: true, documents: consents.map((c) => ({ kind: c.documentKind, version: c.documentVersion, textSha256: c.textSha256 })) }
          : {},
      });
      if (found.user.status === 'invited') {
        await core.events.emit('user.activated', { tenantId: tenant.id, userId: user!.id, role: user!.role });
      }
      // Optional module fields of the invite page (e.g. WhatsApp opt-in): only modules installed and
      // enabled for the clinic; each listener validates its own value.
      const extensions: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(request.body.extensions ?? {})) {
        if (core.registry.has(key) && (await core.modules.isEnabled(tenant.id, key))) extensions[key] = value;
      }
      await core.events.emit('user.invite.accepted', {
        tenantId: tenant.id,
        userId: user!.id,
        role: user!.role,
        extensions,
        ip: request.ip,
        userAgent: request.headers['user-agent'] ?? null,
        at: now.toISOString(),
      });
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
        const baseUrl = await tenantLinkBaseUrl(core, request);
        const link = `${baseUrl}/redefinir-senha/${token}`;
        try {
          const theme = await loadTenantTheme(core.db, tenant.id);
          const logoUrl = await resolveEmailLogoUrl(core.branding, tenant.id, baseUrl);
          const mail = passwordResetEmail({ theme, logoUrl }, { name: user.name, link, validMinutes: Math.round(PASSWORD_RESET_TTL_MS / 60_000) });
          await core.mail.send({ to: user.email, subject: mail.subject, fromName: mail.fromName, text: mail.text, html: mail.html });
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
      // `createdBy` = a team member issued this link ("re-invite" of an active account, SEC-4).
      const issuedBy = found.createdBy;
      await core.audit.log({
        tenantId: tenant.id,
        actorType: 'user',
        actorId: found.user.id,
        action: issuedBy ? 'auth.recovery_completed' : 'auth.password_reset',
        entity: 'user',
        entityId: found.user.id,
        ip: request.ip,
        metadata: issuedBy ? { issuedBy } : {},
      });
      await notifyPasswordChanged(request, found.user, issuedBy !== null);
      clearAuthCookies(reply, core.env);
      return { ok: true as const };
    },
  );

}
