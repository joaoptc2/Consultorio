import { createHmac } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';

/**
 * OAuth `state` of the Google connect flow: a short-lived HS256 JWT signed with a key derived from
 * JWT_SECRET (never the session key itself). It carries who started the flow and where to send the
 * browser back; the nonce is single-use (its hash is stored in `agenda_oauth_states`).
 */
export interface GoogleOAuthState {
  tenantId: string;
  userId: string;
  /** Origin (`https://clinica.exemplo.com.br`) of the tenant the flow started from. */
  returnBase: string;
  nonce: string;
  /** Session that started the flow: only that session can finish it (SEC-9). */
  sessionId: string;
}

export const OAUTH_STATE_TTL_SECONDS = 10 * 60;
const AUDIENCE = 'jornada:agenda:google-oauth';
const ISSUER = 'jornada';

function stateKey(jwtSecret: string): Uint8Array {
  return new Uint8Array(createHmac('sha256', jwtSecret).update('agenda.google.oauth-state').digest());
}

export async function signOAuthState(state: GoogleOAuthState, jwtSecret: string, now = new Date()): Promise<string> {
  const iat = Math.floor(now.getTime() / 1000);
  return new SignJWT({ tid: state.tenantId, rb: state.returnBase, nonce: state.nonce, sid: state.sessionId })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(state.userId)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt(iat)
    .setExpirationTime(iat + OAUTH_STATE_TTL_SECONDS)
    .sign(stateKey(jwtSecret));
}

/** Verified state, or null when the token is malformed, tampered, expired or for another audience. */
export async function verifyOAuthState(token: string, jwtSecret: string, now = new Date()): Promise<GoogleOAuthState | null> {
  if (!token || token.length > 4096) return null;
  try {
    const { payload } = await jwtVerify(token, stateKey(jwtSecret), {
      algorithms: ['HS256'],
      issuer: ISSUER,
      audience: AUDIENCE,
      currentDate: now,
    });
    const { tid, rb, nonce, sub, sid } = payload as Record<string, unknown>;
    if (typeof tid !== 'string' || typeof rb !== 'string' || typeof nonce !== 'string' || typeof sub !== 'string' || typeof sid !== 'string') return null;
    return { tenantId: tid, userId: sub, returnBase: rb, nonce, sessionId: sid };
  } catch {
    return null;
  }
}
