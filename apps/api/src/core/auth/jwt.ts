import { SignJWT, errors as joseErrors, jwtVerify } from 'jose';
import { RoleSchema } from '@jornada/shared';
import type { AccessTokenClaims, PlatformTokenClaims } from './types.js';

export const ACCESS_TOKEN_TTL_SECONDS = 15 * 60;
export const REFRESH_TOKEN_TTL_SECONDS = 30 * 24 * 60 * 60;
export const PLATFORM_REFRESH_TTL_SECONDS = 7 * 24 * 60 * 60;

const ISSUER = 'jornada';
const TENANT_AUDIENCE = 'tenant';
const PLATFORM_AUDIENCE = 'platform';

/** HS256 signer/verifier for access tokens (tenant users and platform admins use different audiences). */
export class TokenService {
  private readonly key: Uint8Array;

  constructor(secret: string) {
    this.key = new TextEncoder().encode(secret);
  }

  async signAccess(claims: AccessTokenClaims): Promise<string> {
    return new SignJWT({ tid: claims.tid, role: claims.role, sid: claims.sid })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(claims.sub)
      .setIssuer(ISSUER)
      .setAudience(TENANT_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
      .sign(this.key);
  }

  /** Verified claims, or null when invalid/expired/wrong audience. */
  async verifyAccess(token: string): Promise<AccessTokenClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        issuer: ISSUER,
        audience: TENANT_AUDIENCE,
        algorithms: ['HS256'],
      });
      const role = RoleSchema.safeParse(payload.role);
      if (!payload.sub || typeof payload.tid !== 'string' || typeof payload.sid !== 'string' || !role.success) return null;
      return { sub: payload.sub, tid: payload.tid, sid: payload.sid, role: role.data };
    } catch (err) {
      if (err instanceof joseErrors.JOSEError) return null;
      throw err;
    }
  }

  async signPlatform(claims: PlatformTokenClaims): Promise<string> {
    return new SignJWT({ sid: claims.sid })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setSubject(claims.sub)
      .setIssuer(ISSUER)
      .setAudience(PLATFORM_AUDIENCE)
      .setIssuedAt()
      .setExpirationTime(`${ACCESS_TOKEN_TTL_SECONDS}s`)
      .sign(this.key);
  }

  async verifyPlatform(token: string): Promise<PlatformTokenClaims | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, {
        issuer: ISSUER,
        audience: PLATFORM_AUDIENCE,
        algorithms: ['HS256'],
      });
      if (!payload.sub || typeof payload.sid !== 'string') return null;
      return { sub: payload.sub, sid: payload.sid };
    } catch (err) {
      if (err instanceof joseErrors.JOSEError) return null;
      throw err;
    }
  }

  /** Generic short-lived signed payload (e.g. OAuth `state`), with its own audience. */
  async signPayload(payload: Record<string, unknown>, audience: string, ttlSeconds: number): Promise<string> {
    return new SignJWT(payload)
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer(ISSUER)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime(`${ttlSeconds}s`)
      .sign(this.key);
  }

  async verifyPayload<T extends Record<string, unknown>>(token: string, audience: string): Promise<T | null> {
    try {
      const { payload } = await jwtVerify(token, this.key, { issuer: ISSUER, audience, algorithms: ['HS256'] });
      return payload as T;
    } catch (err) {
      if (err instanceof joseErrors.JOSEError) return null;
      throw err;
    }
  }
}
