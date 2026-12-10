import type { PlatformAdminDto, PlatformMeResponse } from '@jornada/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ReactNode, createContext, useCallback, useContext, useEffect, useMemo } from 'react';
import { ApiError, api } from '../api/client';
import { endpoints } from '../api/endpoints';
import { coreQueryKeys } from '../api/queryClient';
import type { AuthStatus } from './AuthProvider';
import { PLATFORM_LOGIN_PATH } from './roles';
import { mayHaveSession } from './sessionHint';

export interface PlatformAuthContextValue {
  status: AuthStatus;
  admin: PlatformAdminDto | null;
  login: (email: string, password: string) => Promise<PlatformMeResponse>;
  /** Ends the platform session and does a full navigation to `/plataforma/entrar`. */
  logout: () => Promise<void>;
}

const PlatformAuthContext = createContext<PlatformAuthContextValue | null>(null);

async function fetchPlatformMe(): Promise<PlatformMeResponse | null> {
  if (!mayHaveSession('platform')) return null;
  try {
    return await api.get<PlatformMeResponse>(endpoints.platformAuth.me);
  } catch (error) {
    // 401: not logged in; 404: platform API not served on this host (PLATFORM_HOST mismatch).
    if (error instanceof ApiError && (error.status === 401 || error.status === 403 || error.status === 404)) return null;
    throw error;
  }
}

/** Platform admin session (cookies `jr_pat`/`jr_prt`). Mounted only under `/plataforma`. */
export function PlatformAuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: coreQueryKeys.platformMe,
    queryFn: fetchPlatformMe,
    staleTime: 5 * 60_000,
    retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
  });

  useEffect(
    () =>
      api.onUnauthenticated((scope) => {
        if (scope === 'platform' && queryClient.getQueryData(coreQueryKeys.platformMe)) {
          queryClient.setQueryData(coreQueryKeys.platformMe, null);
          queryClient.removeQueries({ predicate: (q) => q.queryKey[0] === 'platform' && q.queryKey[1] !== 'me' });
        }
      }),
    [queryClient],
  );

  const login = useCallback(
    async (email: string, password: string) => {
      const result = await api.post<PlatformMeResponse>(endpoints.platformAuth.login, { email, password });
      queryClient.setQueryData(coreQueryKeys.platformMe, result);
      return result;
    },
    [queryClient],
  );

  const logout = useCallback(async () => {
    try {
      await api.post(endpoints.platformAuth.logout, undefined, { skipRefresh: true });
    } catch {
      // clear locally anyway
    }
    // Full navigation drops every cached platform datum (tenants, admins) from memory.
    queryClient.cancelQueries().catch(() => undefined);
    window.location.replace(PLATFORM_LOGIN_PATH);
  }, [queryClient]);

  const value = useMemo<PlatformAuthContextValue>(
    () => ({
      status: query.data ? 'authenticated' : query.isPending ? 'loading' : query.isError ? 'error' : 'anonymous',
      admin: query.data?.admin ?? null,
      login,
      logout,
    }),
    [query.isPending, query.isError, query.data, login, logout],
  );

  return <PlatformAuthContext.Provider value={value}>{children}</PlatformAuthContext.Provider>;
}

export function usePlatformAuth(): PlatformAuthContextValue {
  const value = useContext(PlatformAuthContext);
  if (!value) throw new Error('usePlatformAuth must be used inside <PlatformAuthProvider>');
  return value;
}
