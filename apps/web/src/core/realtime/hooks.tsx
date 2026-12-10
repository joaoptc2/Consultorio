import { NOTIFICATION_READ_SOCKET_EVENT, NOTIFICATION_SOCKET_EVENT, type NotificationReadEvent } from '@jornada/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { coreQueryKeys } from '../api/queryClient';
import { useAuth } from '../auth/AuthProvider';
import { connectSocket, disconnectSocket, getSocket } from './socket';

/** Bumps every time the socket is (re)created so subscribers re-attach to the new instance. */
let generation = 0;
const generationListeners = new Set<() => void>();
function bumpGeneration() {
  generation += 1;
  for (const l of generationListeners) l();
}
function subscribeGeneration(listener: () => void) {
  generationListeners.add(listener);
  return () => generationListeners.delete(listener);
}

/**
 * Subscribes to a Socket.IO event while the component is mounted. The handler can change on every
 * render (the latest one is always called).
 *
 * ```ts
 * useSocketEvent<ChatMessageDto>('chat:message', (msg) => queryClient.invalidateQueries({ queryKey: ['chat'] }));
 * ```
 */
export function useSocketEvent<T = unknown>(event: string, handler: (payload: T) => void): void {
  const ref = useRef(handler);
  ref.current = handler;
  const gen = useSyncExternalStore(subscribeGeneration, () => generation, () => generation);
  useEffect(() => {
    const socket = getSocket();
    const listener = (payload: T) => ref.current(payload);
    socket.on(event, listener);
    return () => {
      socket.off(event, listener);
    };
  }, [event, gen]);
}

/** Connection state of the shared socket. */
export function useSocketConnected(): boolean {
  const [connected, setConnected] = useState(false);
  const gen = useSyncExternalStore(subscribeGeneration, () => generation, () => generation);
  useEffect(() => {
    const socket = getSocket();
    const on = () => setConnected(true);
    const off = () => setConnected(false);
    setConnected(socket.connected);
    socket.on('connect', on);
    socket.on('disconnect', off);
    return () => {
      socket.off('connect', on);
      socket.off('disconnect', off);
    };
  }, [gen]);
  return connected;
}

/** Emits an event on the shared socket (no-op when disconnected — Socket.IO buffers until connected). */
export function emitSocket(event: string, payload?: unknown): void {
  getSocket().emit(event, payload);
}

/**
 * Connects the socket while a tenant user is authenticated, disconnects otherwise, and keeps the
 * notifications queries fresh (`notification:new`, `notification:read`). Mounted once inside AuthProvider.
 */
export function RealtimeBridge() {
  const { status, user } = useAuth();
  const queryClient = useQueryClient();
  const userId = user?.id ?? null;

  useEffect(() => {
    if (status !== 'authenticated' || !userId) return;
    bumpGeneration();
    connectSocket();
    return () => {
      disconnectSocket();
      bumpGeneration();
    };
  }, [status, userId]);

  useSocketEvent(NOTIFICATION_SOCKET_EVENT, () => {
    void queryClient.invalidateQueries({ queryKey: coreQueryKeys.notifications });
  });

  // Read on another tab/device: adopt the server count and refresh the list.
  useSocketEvent<NotificationReadEvent>(NOTIFICATION_READ_SOCKET_EVENT, (event) => {
    if (typeof event?.unreadCount === 'number') queryClient.setQueryData<number>(coreQueryKeys.notificationsUnread, event.unreadCount);
    void queryClient.invalidateQueries({ queryKey: coreQueryKeys.notificationsList });
  });

  // Re-sync data after the app comes back from background (missed socket events).
  useEffect(() => {
    if (status !== 'authenticated') return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void queryClient.invalidateQueries({ queryKey: coreQueryKeys.notifications });
        connectSocket();
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [status, queryClient]);

  return null;
}
