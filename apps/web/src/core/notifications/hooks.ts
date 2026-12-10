import type { NotificationDto, NotificationListResponse, NotificationReadResponse, UnreadCountResponse } from '@jornada/shared';
import { type InfiniteData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, api } from '../api/client';
import { endpoints } from '../api/endpoints';
import { coreQueryKeys } from '../api/queryClient';
import { useAuth } from '../auth/AuthProvider';

const PAGE_SIZE = 30;
const EMPTY: NotificationListResponse = { items: [], unreadCount: 0, nextCursor: null };

/** Treats "endpoint not available yet" (404) as an empty list instead of an error. */
async function fetchPage(params: { before?: string; limit: number; unread?: boolean }): Promise<NotificationListResponse> {
  try {
    return await api.get<NotificationListResponse>(endpoints.notifications.list, {
      query: { before: params.before, limit: params.limit, unread: params.unread ? 'true' : undefined },
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 404 && error.code === 'NOT_FOUND') return EMPTY;
    throw error;
  }
}

/** In-app notifications of the current user, paginated by cursor (`GET /api/notifications`). */
export function useNotifications() {
  const { status } = useAuth();
  return useInfiniteQuery({
    queryKey: coreQueryKeys.notificationsList,
    queryFn: ({ pageParam }) => fetchPage({ before: pageParam ?? undefined, limit: PAGE_SIZE }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: status === 'authenticated',
  });
}

async function fetchUnreadCount(): Promise<number> {
  try {
    return (await api.get<UnreadCountResponse>(endpoints.notifications.unreadCount)).count;
  } catch (error) {
    if (error instanceof ApiError && error.status === 404 && error.code === 'NOT_FOUND') return 0;
    throw error;
  }
}

/**
 * Unread notifications count (bell dot / badges). Kept live by `RealtimeBridge`
 * (`notification:new` refetches, `notification:read` sets the server count).
 */
export function useUnreadNotificationsCount(): number {
  const { status } = useAuth();
  const query = useQuery({
    queryKey: coreQueryKeys.notificationsUnread,
    queryFn: fetchUnreadCount,
    enabled: status === 'authenticated',
    staleTime: 60_000,
  });
  return query.data ?? 0;
}

function patchList(data: InfiniteData<NotificationListResponse> | undefined, fn: (n: NotificationDto) => NotificationDto) {
  if (!data) return data;
  return { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.map(fn) })) };
}

function isUnreadInCache(data: InfiniteData<NotificationListResponse> | undefined, id: string): boolean {
  return Boolean(data?.pages.some((p) => p.items.some((n) => n.id === id && !n.readAt)));
}

/** Marks one notification as read (optimistic; the server's unread count wins on success). */
export function useMarkNotificationRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.post<NotificationReadResponse>(endpoints.notifications.read(id)),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: coreQueryKeys.notifications });
      const list = queryClient.getQueryData<InfiniteData<NotificationListResponse>>(coreQueryKeys.notificationsList);
      const wasUnread = isUnreadInCache(list, id);
      const now = new Date().toISOString();
      queryClient.setQueryData<InfiniteData<NotificationListResponse>>(coreQueryKeys.notificationsList, (data) =>
        patchList(data, (n) => (n.id === id && !n.readAt ? { ...n, readAt: now } : n)),
      );
      if (wasUnread) queryClient.setQueryData<number>(coreQueryKeys.notificationsUnread, (c) => Math.max(0, (c ?? 1) - 1));
    },
    onSuccess: (res) => {
      queryClient.setQueryData<number>(coreQueryKeys.notificationsUnread, res.unreadCount);
    },
    onError: () => queryClient.invalidateQueries({ queryKey: coreQueryKeys.notifications }),
  });
}

/** Marks every notification as read (optimistic). */
export function useMarkAllNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<NotificationReadResponse>(endpoints.notifications.readAll),
    onMutate: async () => {
      await queryClient.cancelQueries({ queryKey: coreQueryKeys.notifications });
      const now = new Date().toISOString();
      queryClient.setQueryData<InfiniteData<NotificationListResponse>>(coreQueryKeys.notificationsList, (data) =>
        patchList(data, (n) => (n.readAt ? n : { ...n, readAt: now })),
      );
      queryClient.setQueryData<number>(coreQueryKeys.notificationsUnread, 0);
    },
    onSuccess: (res) => {
      queryClient.setQueryData<number>(coreQueryKeys.notificationsUnread, res.unreadCount);
    },
    onError: () => queryClient.invalidateQueries({ queryKey: coreQueryKeys.notifications }),
  });
}
