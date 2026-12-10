import type { Role } from '@jornada/shared';

/** `request.user` — the authenticated tenant user (fresh from the database on every request). */
export interface AuthUser {
  id: string;
  tenantId: string;
  role: Role;
  name: string;
  email: string;
  jobTitle: string | null;
  phone: string | null;
  isProfessional: boolean;
  color: string | null;
  avatarFileId: string | null;
  /** Current session id (JWT `sid`). */
  sessionId: string;
}

/** `request.platformAdmin` */
export interface PlatformAdminContext {
  id: string;
  email: string;
  name: string;
  sessionId: string;
}

/** Access token payload (tenant users). */
export interface AccessTokenClaims {
  sub: string;
  tid: string;
  role: Role;
  sid: string;
}

/** Access token payload (platform admins, `aud: "platform"`). */
export interface PlatformTokenClaims {
  sub: string;
  sid: string;
}
