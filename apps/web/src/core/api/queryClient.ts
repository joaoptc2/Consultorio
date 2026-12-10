import { MutationCache, QueryCache, QueryClient } from '@tanstack/react-query';
import { isApiError } from './client';

/** Never retry client errors (4xx); retry network/5xx up to twice. */
function shouldRetry(failureCount: number, error: unknown): boolean {
  if (isApiError(error) && error.status >= 400 && error.status < 500) return false;
  return failureCount < 2;
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    queryCache: new QueryCache(),
    mutationCache: new MutationCache(),
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        gcTime: 5 * 60_000,
        retry: shouldRetry,
        refetchOnWindowFocus: true,
        refetchOnReconnect: true,
      },
      mutations: {
        retry: false,
      },
    },
  });
}

/** App-wide QueryClient (also used by logout to clear every cached query). */
export const queryClient = createQueryClient();

/** Query keys owned by the core. Modules use their own key prefix (`['journey', ...]`). */
export const coreQueryKeys = {
  bootstrap: ['bootstrap'] as const,
  me: ['auth', 'me'] as const,
  platformMe: ['platform', 'me'] as const,
  notifications: ['notifications'] as const,
  notificationsList: ['notifications', 'list'] as const,
  notificationsUnread: ['notifications', 'unread'] as const,
};
