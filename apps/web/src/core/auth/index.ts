export { AuthProvider, useAuth, useCurrentUser, usePermission } from './AuthProvider';
export type { AuthContextValue, AuthStatus } from './AuthProvider';
export { PlatformAuthProvider, usePlatformAuth } from './PlatformAuthProvider';
export type { PlatformAuthContextValue } from './PlatformAuthProvider';
export { RequireAuth, RequirePatient, RequirePermission, RequirePlatformAdmin, RequireStaff } from './guards';
export {
  LOGIN_PATH,
  PATIENT_HOME,
  PLATFORM_HOME,
  PLATFORM_LOGIN_PATH,
  STAFF_HOME,
  homePathForRole,
  isPathAllowedForRole,
  safeNextPath,
  safePlatformNext,
} from './roles';
