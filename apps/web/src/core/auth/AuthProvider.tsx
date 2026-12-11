import { type AuthUserDto, type MeResponse, type Permission, type Role, isStaffRole } from '@jornada/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo } from 'react';
import { ApiError, api } from '../api/client';
import { endpoints } from '../api/endpoints';
import { coreQueryKeys } from '../api/queryClient';
import { clearAppCaches } from '../pwa/caches';
import { releaseDevicePush } from '../pwa/pushDevice';
import { disconnectSocket } from '../realtime/socket';
import { useTenantOrNull } from '../tenant/TenantProvider';
import { LOGIN_PATH } from './roles';
import { mayHaveSession } from './sessionHint';

/**
 * `error`: the session could not be checked (offline / server down) and nothing is cached —
 * guards show a retry screen instead of sending a possibly logged-in user to the login page.
 */
export type AuthStatus = 'loading' | 'authenticated' | 'anonymous' | 'error';

export interface AuthContextValue {
  status: AuthStatus;
  /** Logged-in tenant user (null while loading / anonymous). */
  user: AuthUserDto | null;
  role: Role | null;
  permissions: readonly Permission[];
  isStaff: boolean;
  isPatient: boolean;
  /** Permission check (from `/api/auth/me` permissions). */
  can: (permission: Permission) => boolean;
  /** POST /api/auth/login → MeResponse (throws ApiError). Does not navigate. */
  login: (email: string, password: string) => Promise<MeResponse>;
  /**
   * Ends the session: unsubscribes this device from push (server + browser), POST /api/auth/logout,
   * disconnects the socket, clears SW runtime caches and does a full navigation to `/entrar` (wipes
   * all in-memory data). The promise never settles in the browser.
   */
  logout: () => Promise<void>;
  /** Replaces the cached session (after invite accept / profile update, which return MeResponse). */
  setSession: (me: MeResponse) => void;
  /** Re-fetches `/api/auth/me`. */
  refetch: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

async function fetchMe(): Promise<MeResponse | null> {
  if (!mayHaveSession('tenant')) return null;
  try {
    return await api.get<MeResponse>(endpoints.auth.me);
  } catch (error) {
    if (error instanceof ApiError && (error.status === 401 || error.status === 403)) return null;
    throw error;
  }
}

/** Removes every cached query except the session itself (PHI must not survive a user switch). */
function purgeUserData(queryClient: ReturnType<typeof useQueryClient>) {
  void queryClient.cancelQueries({ predicate: (q) => q.queryKey[0] !== 'auth' });
  queryClient.removeQueries({ predicate: (q) => q.queryKey[0] !== 'auth' && q.queryKey[0] !== 'bootstrap' });
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const tenant = useTenantOrNull();

  const query = useQuery({
    queryKey: coreQueryKeys.me,
    queryFn: fetchMe,
    enabled: tenant !== null,
    staleTime: 5 * 60_000,
    retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
  });

  // Session could not be refreshed (expired/revoked): drop the user → guards redirect to /entrar.
  useEffect(
    () =>
      api.onUnauthenticated((scope) => {
        if (scope !== 'tenant') return;
        if (queryClient.getQueryData(coreQueryKeys.me)) {
          queryClient.setQueryData(coreQueryKeys.me, null);
          purgeUserData(queryClient);
          disconnectSocket();
        }
      }),
    [queryClient],
  );

  const me = query.data ?? null;

  const login = useCallback(
    async (email: string, password: string) => {
      const result = await api.post<MeResponse>(endpoints.auth.login, { email, password });
      purgeUserData(queryClient);
      queryClient.setQueryData(coreQueryKeys.me, result);
      return result;
    },
    [queryClient],
  );

  const logout = useCallback(async () => {
    // Before the session ends (the DELETE needs it): this device stops receiving the user's pushes.
    await releaseDevicePush();
    try {
      await api.post(endpoints.auth.logout, undefined, { skipRefresh: true });
    } catch {
      // Even if the request fails (offline), clear everything locally.
    }
    disconnectSocket();
    await clearAppCaches();
    // Full navigation: drops every in-memory trace of the session (query cache, module state) —
    // important on shared devices — and lands on a clean login (no `?next=` back to private pages).
    queryClient.cancelQueries().catch(() => undefined);
    window.location.replace(LOGIN_PATH);
  }, [queryClient]);

  const setSession = useCallback(
    (next: MeResponse) => {
      const previous = queryClient.getQueryData<MeResponse | null>(coreQueryKeys.me);
      if (previous?.user.id !== next.user.id) purgeUserData(queryClient);
      queryClient.setQueryData(coreQueryKeys.me, next);
    },
    [queryClient],
  );

  const refetchQuery = query.refetch;
  const refetch = useCallback(async () => {
    await refetchQuery();
  }, [refetchQuery]);

  const value = useMemo<AuthContextValue>(() => {
    const status: AuthStatus =
      tenant === null ? 'anonymous' : me ? 'authenticated' : query.isPending ? 'loading' : query.isError ? 'error' : 'anonymous';
    const permissions = me?.permissions ?? [];
    const role = me?.user.role ?? null;
    return {
      status,
      user: me?.user ?? null,
      role,
      permissions,
      isStaff: role !== null && isStaffRole(role),
      isPatient: role === 'patient',
      can: (permission) => permissions.includes(permission),
      login,
      logout,
      setSession,
      refetch,
    };
  }, [tenant, query.isPending, query.isError, me, login, logout, setSession, refetch]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Tenant session: `{ status, user, role, can(), login(), logout(), setSession() }`. */
export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>');
  return value;
}

/** Logged-in user (throws when anonymous — use inside guarded areas only). */
export function useCurrentUser(): AuthUserDto {
  const { user } = useAuth();
  if (!user) throw new Error('useCurrentUser called without an authenticated user');
  return user;
}

/** `usePermission('agenda.manage')` → boolean. */
export function usePermission(permission: Permission): boolean {
  return useAuth().can(permission);
}
