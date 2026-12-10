import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { type Permission, type Role, hasPermission, isStaffRole } from '@jornada/shared';
import { ACCESS_COOKIE, PLATFORM_ACCESS_COOKIE } from '../auth/cookies.js';
import type { AuthUser } from '../auth/types.js';
import { Errors } from './errors.js';

export type GuardHook = (request: FastifyRequest, reply: FastifyReply) => Promise<void>;

/**
 * Installs `request.user` / `request.userOrNull` / `request.platformAdmin` and the
 * `app.authenticate` / `app.authenticatePlatform` decorators.
 */
export function registerAuthDecorators(app: FastifyInstance): void {
  app.decorateRequest('userOrNull', null);
  app.decorateRequest('platformAdmin', null);
  app.decorateRequest('user', {
    getter(this: FastifyRequest): AuthUser {
      const u = this.userOrNull;
      if (!u) throw Errors.unauthenticated();
      return u;
    },
  });

  app.decorate('authenticate', async function authenticate(request: FastifyRequest): Promise<void> {
    if (request.userOrNull) return;
    const tenant = request.tenant; // 404 TENANT_NOT_FOUND when the Host matches no tenant
    const user = await app.core.auth.authenticateAccessToken(request.cookies[ACCESS_COOKIE], tenant.id);
    if (!user) throw Errors.unauthenticated();
    request.userOrNull = user;
  });

  app.decorate('authenticatePlatform', async function authenticatePlatform(request: FastifyRequest): Promise<void> {
    if (request.platformAdmin) return;
    const admin = await app.core.auth.authenticatePlatformToken(request.cookies[PLATFORM_ACCESS_COOKIE]);
    if (!admin) throw Errors.unauthenticated('Faça login na plataforma para continuar.');
    request.platformAdmin = admin;
  });
}

/** Hook: any authenticated tenant user (same as `app.authenticate`). */
export const requireAuth: GuardHook = async (request, reply) => {
  await request.server.authenticate(request, reply);
};

/** Hook: authenticated user with one of the roles (403 otherwise). */
export function requireRole(...roles: Role[]): GuardHook {
  return async (request, reply) => {
    await request.server.authenticate(request, reply);
    if (!roles.includes(request.user.role)) throw Errors.forbidden();
  };
}

/** Hook: authenticated user whose role grants the permission (ROLE_PERMISSIONS). */
export function requirePermission(permission: Permission): GuardHook {
  return async (request, reply) => {
    await request.server.authenticate(request, reply);
    if (!hasPermission(request.user.role, permission)) throw Errors.forbidden();
  };
}

/** Hook: any clinic team member (role ≠ patient). */
export const requireStaff: GuardHook = async (request, reply) => {
  await request.server.authenticate(request, reply);
  if (!isStaffRole(request.user.role)) throw Errors.forbidden();
};

/** Hook: authenticated patient. */
export const requirePatient: GuardHook = async (request, reply) => {
  await request.server.authenticate(request, reply);
  if (request.user.role !== 'patient') throw Errors.forbidden();
};

/** Hook: platform admin session (`jr_pat`). */
export const requirePlatformAdmin: GuardHook = async (request, reply) => {
  await request.server.authenticatePlatform(request, reply);
};
