import { type Permission, type Role, hasPermission, isStaffRole } from '@jornada/shared';

export const PATIENT_HOME = '/';
export const STAFF_HOME = '/painel';
export const PLATFORM_HOME = '/plataforma';
export const LOGIN_PATH = '/entrar';
export const PLATFORM_LOGIN_PATH = '/plataforma/entrar';

/** Landing route of a role: patient → "/", team → "/painel". */
export function homePathForRole(role: Role): string {
  return isStaffRole(role) ? STAFF_HOME : PATIENT_HOME;
}

/** Whether `path` belongs to the area of `role` (used to validate `?next=`). */
export function isPathAllowedForRole(path: string, role: Role): boolean {
  if (path.startsWith('/plataforma')) return false;
  const staffArea = path === STAFF_HOME || path.startsWith(`${STAFF_HOME}/`);
  return isStaffRole(role) ? staffArea : !staffArea;
}

/**
 * Sanitizes a `?next=` redirect: same-origin absolute path only (no `//host`, no scheme), within
 * the role's area; otherwise the role home.
 */
export function safeNextPath(next: string | null | undefined, role: Role): string {
  if (next && next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') && !/^\/(entrar|convite|recuperar-senha|redefinir-senha)\b/.test(next)) {
    if (isPathAllowedForRole(next, role)) return next;
  }
  return homePathForRole(role);
}

/** Platform `?next=`: only paths under /plataforma (excluding the login page). */
export function safePlatformNext(next: string | null | undefined): string {
  if (next && next.startsWith('/plataforma') && !next.startsWith('/plataforma/entrar') && !next.includes('//')) return next;
  return PLATFORM_HOME;
}

export { hasPermission, isStaffRole };
export type { Permission, Role };
