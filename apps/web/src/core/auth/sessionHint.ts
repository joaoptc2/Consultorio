import { PLATFORM_SESSION_HINT_COOKIE, SESSION_HINT_COOKIE } from '@jornada/shared';

/** Whether a (non-httpOnly) cookie with this name is present. */
function hasCookie(name: string): boolean {
  if (typeof document === 'undefined') return true;
  return document.cookie.split(';').some((part) => part.trim().startsWith(`${name}=`));
}

/**
 * The API sets a JS-readable `jr_s` / `jr_ps` flag next to the httpOnly session cookies. Without it
 * there is certainly no session, so the app shows the login without asking `/me` (no 401 noise and
 * one round-trip less for anonymous visits). With it, `/me` (and refresh) decide as usual.
 */
export function mayHaveSession(scope: 'tenant' | 'platform'): boolean {
  return hasCookie(scope === 'tenant' ? SESSION_HINT_COOKIE : PLATFORM_SESSION_HINT_COOKIE);
}
