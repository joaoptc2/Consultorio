import { and, eq, gt, inArray, isNull, ne, or } from 'drizzle-orm';
import { type AuthUserDto, type MeResponse, type Role, permissionsForRole } from '@jornada/shared';
import { randomToken, sha256 } from '../crypto/index.js';
import type { Db } from '../db/client.js';
import { type PlatformAdminRow, type UserRow, platformAdmins, sessions, tenants, userTokens, users } from '../db/schema.js';
import { AppError } from '../http/errors.js';
import type { TenantContext } from '../tenancy/types.js';
import { PLATFORM_REFRESH_TTL_SECONDS, REFRESH_TOKEN_TTL_SECONDS, type TokenService } from './jwt.js';
import type { AuthUser, PlatformAdminContext } from './types.js';

/** Grace window in which a just-rotated refresh token still yields an access token (parallel tabs). */
const REFRESH_GRACE_MS = 30_000;

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

export type UserTokenKind = 'invite' | 'password_reset';

export interface SessionMeta {
  userAgent?: string | null;
  ip?: string | null;
}

export interface RevokedSession {
  id: string;
  tenantId: string | null;
  userId: string | null;
}

export interface SessionsRevokedEvent {
  sessions: RevokedSession[];
  /** Set by `revokeAllUserSessions` (also covers data bound to no session, e.g. legacy push subscriptions). */
  allOfUser?: { tenantId: string; userId: string; exceptSessionId: string | null };
}

export type SessionsRevokedListener = (event: SessionsRevokedEvent) => void | Promise<void>;

export interface IssuedSession {
  sessionId: string;
  accessToken: string;
  refreshToken: string;
}

export interface RefreshResult {
  accessToken: string;
  /** Null when the request used a just-rotated token inside the grace window (keep the cookie the browser already has). */
  refreshToken: string | null;
  userId: string;
}

export function toAuthUser(row: UserRow, sessionId: string): AuthUser {
  return {
    id: row.id,
    tenantId: row.tenantId,
    role: row.role as Role,
    name: row.name,
    email: row.email,
    jobTitle: row.jobTitle,
    phone: row.phone,
    isProfessional: row.isProfessional,
    color: row.color,
    avatarFileId: row.avatarFileId,
    sessionId,
  };
}

export function avatarUrl(fileId: string | null): string | null {
  return fileId ? `/api/files/${fileId}` : null;
}

export function toAuthUserDto(user: Omit<AuthUser, 'sessionId'> | UserRow): AuthUserDto {
  return {
    id: user.id,
    tenantId: user.tenantId,
    role: user.role as Role,
    name: user.name,
    email: user.email,
    phone: user.phone,
    jobTitle: user.jobTitle,
    avatarUrl: avatarUrl(user.avatarFileId),
    isProfessional: user.isProfessional,
    color: user.color,
  };
}

export function buildMeResponse(user: Omit<AuthUser, 'sessionId'> | UserRow, tenant: TenantContext): MeResponse {
  return {
    user: toAuthUserDto(user),
    permissions: permissionsForRole(user.role as Role),
    tenant: { id: tenant.id, slug: tenant.slug, name: tenant.name, timezone: tenant.timezone },
  };
}

/**
 * Sessions (refresh token rotation with reuse detection), access-token verification and
 * one-time user tokens (invite / password reset).
 */
export class AuthService {
  constructor(
    private readonly db: Db,
    readonly tokens: TokenService,
  ) {}

  // ------------------------------------------------------------------ tenant users

  async createUserSession(user: { id: string; tenantId: string; role: Role }, meta: SessionMeta = {}): Promise<IssuedSession> {
    const refreshToken = randomToken(32);
    const [session] = await this.db
      .insert(sessions)
      .values({
        tenantId: user.tenantId,
        userId: user.id,
        refreshHash: sha256(refreshToken),
        userAgent: meta.userAgent?.slice(0, 500) ?? null,
        ip: meta.ip ?? null,
        expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_SECONDS * 1000),
      })
      .returning({ id: sessions.id });
    const accessToken = await this.tokens.signAccess({ sub: user.id, tid: user.tenantId, role: user.role, sid: session!.id });
    return { sessionId: session!.id, accessToken, refreshToken };
  }

  /** Validates an access token for the request tenant and loads the user (null = unauthenticated). */
  async authenticateAccessToken(token: string | undefined, tenantId: string): Promise<AuthUser | null> {
    if (!token) return null;
    const claims = await this.tokens.verifyAccess(token);
    if (!claims || claims.tid !== tenantId) return null;
    const [row] = await this.db
      .select({ user: users, revokedAt: sessions.revokedAt, expiresAt: sessions.expiresAt })
      .from(users)
      .innerJoin(sessions, and(eq(sessions.id, claims.sid), eq(sessions.userId, users.id)))
      .where(and(eq(users.id, claims.sub), eq(users.tenantId, tenantId)))
      .limit(1);
    if (!row || row.revokedAt || row.expiresAt <= new Date() || row.user.status !== 'active') return null;
    return toAuthUser(row.user, claims.sid);
  }

  /** Rotates a tenant refresh token. Null = invalid/expired/reused (caller answers 401). */
  async refreshUserSession(refreshToken: string | undefined, tenantId: string, meta: SessionMeta = {}): Promise<RefreshResult | null> {
    if (!refreshToken || refreshToken.length > 200) return null;
    const hash = sha256(refreshToken);
    const now = new Date();

    const [current] = await this.db
      .select({ session: sessions, user: users })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.refreshHash, hash), eq(sessions.tenantId, tenantId)))
      .limit(1);

    if (current) {
      if (current.session.revokedAt || current.session.expiresAt <= now || current.user.status !== 'active') return null;
      const nextToken = randomToken(32);
      const updated = await this.db
        .update(sessions)
        .set({
          refreshHash: sha256(nextToken),
          previousRefreshHash: hash,
          rotatedAt: now,
          lastUsedAt: now,
          ...(meta.ip ? { ip: meta.ip } : {}),
        })
        .where(and(eq(sessions.id, current.session.id), eq(sessions.refreshHash, hash)))
        .returning({ id: sessions.id });
      if (updated.length === 1) {
        const accessToken = await this.tokens.signAccess({
          sub: current.user.id,
          tid: tenantId,
          role: current.user.role as Role,
          sid: current.session.id,
        });
        return { accessToken, refreshToken: nextToken, userId: current.user.id };
      }
      // Lost a race with a concurrent refresh: fall through to the grace check below.
    }

    const [previous] = await this.db
      .select({ session: sessions, user: users })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(and(eq(sessions.previousRefreshHash, hash), eq(sessions.tenantId, tenantId)))
      .limit(1);
    if (!previous) return null;
    const s = previous.session;
    if (s.revokedAt || s.expiresAt <= now || previous.user.status !== 'active') return null;
    if (s.rotatedAt && now.getTime() - s.rotatedAt.getTime() <= REFRESH_GRACE_MS) {
      const accessToken = await this.tokens.signAccess({
        sub: previous.user.id,
        tid: tenantId,
        role: previous.user.role as Role,
        sid: s.id,
      });
      return { accessToken, refreshToken: null, userId: previous.user.id };
    }
    // An old refresh token was replayed after the grace window: treat as theft, kill the session.
    await this.revokeSession(s.id);
    return null;
  }

  async revokeSession(sessionId: string): Promise<void> {
    const revoked = await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(eq(sessions.id, sessionId), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id, tenantId: sessions.tenantId, userId: sessions.userId });
    await this.emitRevoked({ sessions: revoked });
  }

  /** Revokes the session that owns this refresh token (logout without a valid access token). */
  async revokeByRefreshToken(refreshToken: string | undefined): Promise<void> {
    if (!refreshToken || refreshToken.length > 200) return;
    const hash = sha256(refreshToken);
    const revoked = await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(and(or(eq(sessions.refreshHash, hash), eq(sessions.previousRefreshHash, hash)), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id, tenantId: sessions.tenantId, userId: sessions.userId });
    await this.emitRevoked({ sessions: revoked });
  }

  /**
   * Revokes every session of a user (optionally keeping the current one: password change). Used on
   * disable, password change/reset, invite re-acceptance and role change.
   */
  async revokeAllUserSessions(tenantId: string, userId: string, exceptSessionId?: string): Promise<void> {
    const revoked = await this.db
      .update(sessions)
      .set({ revokedAt: new Date() })
      .where(
        and(
          eq(sessions.tenantId, tenantId),
          eq(sessions.userId, userId),
          isNull(sessions.revokedAt),
          ...(exceptSessionId ? [ne(sessions.id, exceptSessionId)] : []),
        ),
      )
      .returning({ id: sessions.id, tenantId: sessions.tenantId, userId: sessions.userId });
    await this.emitRevoked({ sessions: revoked, allOfUser: { tenantId, userId, exceptSessionId: exceptSessionId ?? null } });
  }

  private readonly revokeListeners: SessionsRevokedListener[] = [];

  /**
   * Registers a listener for revoked sessions (the core closes their sockets and deletes their push
   * subscriptions). Listeners must not throw; errors are swallowed so revocation always completes.
   */
  onSessionsRevoked(listener: SessionsRevokedListener): void {
    this.revokeListeners.push(listener);
  }

  private async emitRevoked(event: SessionsRevokedEvent): Promise<void> {
    if (event.sessions.length === 0 && !event.allOfUser) return;
    for (const listener of this.revokeListeners) {
      try {
        await listener(event);
      } catch {
        // Revocation itself already happened; listeners log their own failures.
      }
    }
  }

  /** Ids of the given sessions that are still valid (not revoked/expired, active user and tenant). */
  async validSessionIds(sessionIds: string[]): Promise<Set<string>> {
    if (sessionIds.length === 0) return new Set();
    const rows = await this.db
      .select({ id: sessions.id })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .innerJoin(tenants, eq(tenants.id, users.tenantId))
      .where(
        and(
          inArray(sessions.id, sessionIds),
          isNull(sessions.revokedAt),
          gt(sessions.expiresAt, new Date()),
          eq(users.status, 'active'),
          eq(tenants.status, 'active'),
        ),
      );
    return new Set(rows.map((r) => r.id));
  }

  // ------------------------------------------------------------------ platform admins

  async createPlatformSession(admin: { id: string }, meta: SessionMeta = {}): Promise<IssuedSession> {
    const refreshToken = randomToken(32);
    const [session] = await this.db
      .insert(sessions)
      .values({
        tenantId: null,
        platformAdminId: admin.id,
        refreshHash: sha256(refreshToken),
        userAgent: meta.userAgent?.slice(0, 500) ?? null,
        ip: meta.ip ?? null,
        expiresAt: new Date(Date.now() + PLATFORM_REFRESH_TTL_SECONDS * 1000),
      })
      .returning({ id: sessions.id });
    const accessToken = await this.tokens.signPlatform({ sub: admin.id, sid: session!.id });
    return { sessionId: session!.id, accessToken, refreshToken };
  }

  async authenticatePlatformToken(token: string | undefined): Promise<PlatformAdminContext | null> {
    if (!token) return null;
    const claims = await this.tokens.verifyPlatform(token);
    if (!claims) return null;
    const [row] = await this.db
      .select({ admin: platformAdmins, revokedAt: sessions.revokedAt, expiresAt: sessions.expiresAt })
      .from(platformAdmins)
      .innerJoin(sessions, and(eq(sessions.id, claims.sid), eq(sessions.platformAdminId, platformAdmins.id)))
      .where(eq(platformAdmins.id, claims.sub))
      .limit(1);
    if (!row || row.revokedAt || row.expiresAt <= new Date()) return null;
    return { id: row.admin.id, email: row.admin.email, name: row.admin.name, sessionId: claims.sid };
  }

  async refreshPlatformSession(refreshToken: string | undefined, meta: SessionMeta = {}): Promise<(RefreshResult & { admin: PlatformAdminRow }) | null> {
    if (!refreshToken || refreshToken.length > 200) return null;
    const hash = sha256(refreshToken);
    const now = new Date();
    const [current] = await this.db
      .select({ session: sessions, admin: platformAdmins })
      .from(sessions)
      .innerJoin(platformAdmins, eq(platformAdmins.id, sessions.platformAdminId))
      .where(eq(sessions.refreshHash, hash))
      .limit(1);
    if (current) {
      if (current.session.revokedAt || current.session.expiresAt <= now) return null;
      const nextToken = randomToken(32);
      const updated = await this.db
        .update(sessions)
        .set({ refreshHash: sha256(nextToken), previousRefreshHash: hash, rotatedAt: now, lastUsedAt: now, ...(meta.ip ? { ip: meta.ip } : {}) })
        .where(and(eq(sessions.id, current.session.id), eq(sessions.refreshHash, hash)))
        .returning({ id: sessions.id });
      if (updated.length === 1) {
        const accessToken = await this.tokens.signPlatform({ sub: current.admin.id, sid: current.session.id });
        return { accessToken, refreshToken: nextToken, userId: current.admin.id, admin: current.admin };
      }
    }
    const [previous] = await this.db
      .select({ session: sessions, admin: platformAdmins })
      .from(sessions)
      .innerJoin(platformAdmins, eq(platformAdmins.id, sessions.platformAdminId))
      .where(eq(sessions.previousRefreshHash, hash))
      .limit(1);
    if (!previous) return null;
    const s = previous.session;
    if (s.revokedAt || s.expiresAt <= now) return null;
    if (s.rotatedAt && now.getTime() - s.rotatedAt.getTime() <= REFRESH_GRACE_MS) {
      const accessToken = await this.tokens.signPlatform({ sub: previous.admin.id, sid: s.id });
      return { accessToken, refreshToken: null, userId: previous.admin.id, admin: previous.admin };
    }
    await this.revokeSession(s.id);
    return null;
  }

  // ------------------------------------------------------------------ one-time tokens

  /**
   * Creates an invite/password-reset token (only its SHA-256 is stored). Previous unused tokens of
   * the same kind for the user are invalidated.
   */
  async createUserToken(input: {
    tenantId: string;
    userId: string;
    kind: UserTokenKind;
    createdBy?: string | null;
    ttlMs?: number;
  }): Promise<{ token: string; expiresAt: Date }> {
    const token = randomToken(32);
    const expiresAt = new Date(Date.now() + (input.ttlMs ?? (input.kind === 'invite' ? INVITE_TTL_MS : PASSWORD_RESET_TTL_MS)));
    await this.db.transaction(async (tx) => {
      await tx
        .update(userTokens)
        .set({ usedAt: new Date() })
        .where(
          and(
            eq(userTokens.tenantId, input.tenantId),
            eq(userTokens.userId, input.userId),
            eq(userTokens.kind, input.kind),
            isNull(userTokens.usedAt),
          ),
        );
      await tx.insert(userTokens).values({
        tenantId: input.tenantId,
        userId: input.userId,
        kind: input.kind,
        tokenHash: sha256(token),
        expiresAt,
        createdBy: input.createdBy ?? null,
      });
    });
    return { token, expiresAt };
  }

  /**
   * Finds a usable token of the tenant. Throws 404 INVITE_INVALID (unknown/used/other tenant or
   * disabled user) or 410 INVITE_EXPIRED.
   */
  async findUserToken(
    tenantId: string,
    token: string,
    kind: UserTokenKind,
  ): Promise<{ tokenId: string; expiresAt: Date; user: UserRow; createdBy: string | null }> {
    const invalid = new AppError(
      404,
      'INVITE_INVALID',
      kind === 'invite' ? 'Convite inválido ou já utilizado.' : 'Link de redefinição inválido ou já utilizado.',
    );
    if (!token || token.length > 200) throw invalid;
    const [row] = await this.db
      .select({ token: userTokens, user: users })
      .from(userTokens)
      .innerJoin(users, eq(users.id, userTokens.userId))
      .where(and(eq(userTokens.tokenHash, sha256(token)), eq(userTokens.tenantId, tenantId), eq(userTokens.kind, kind)))
      .limit(1);
    if (!row || row.token.usedAt || row.user.status === 'disabled') throw invalid;
    if (row.token.expiresAt <= new Date()) {
      throw new AppError(
        410,
        'INVITE_EXPIRED',
        kind === 'invite' ? 'Este convite expirou. Peça um novo convite à clínica.' : 'Este link expirou. Solicite uma nova redefinição.',
      );
    }
    return { tokenId: row.token.id, expiresAt: row.token.expiresAt, user: row.user, createdBy: row.token.createdBy };
  }

  /** Marks a token as used (atomic: returns false when it was already consumed). */
  async consumeUserToken(tokenId: string): Promise<boolean> {
    const rows = await this.db
      .update(userTokens)
      .set({ usedAt: new Date() })
      .where(and(eq(userTokens.id, tokenId), isNull(userTokens.usedAt), gt(userTokens.expiresAt, new Date())))
      .returning({ id: userTokens.id });
    return rows.length === 1;
  }
}
