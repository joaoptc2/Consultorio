import { type Socket, io } from 'socket.io-client';
import { api } from '../api/client';

/**
 * Socket.IO singleton (same origin, `/socket.io`, cookie-authenticated handshake). Connected by
 * `RealtimeBridge` once the user is authenticated and disconnected on logout.
 */
let socket: Socket | null = null;
let authRetries: number[] = [];

function create(): Socket {
  const s = io({
    path: '/socket.io',
    withCredentials: true,
    autoConnect: false,
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 1000,
    reconnectionDelayMax: 15_000,
    timeout: 20_000,
  });

  // The handshake is authenticated by the access-token cookie (15 min). When it is rejected
  // (expired token), refresh the session and reconnect — at most 3 times per minute.
  s.on('connect_error', (err: Error) => {
    if (err.message !== 'UNAUTHENTICATED') return;
    const now = Date.now();
    authRetries = authRetries.filter((t) => now - t < 60_000);
    if (authRetries.length >= 3) return;
    authRetries.push(now);
    void api.refresh('tenant').then((ok) => {
      if (ok && socket === s && !s.connected) s.connect();
    });
  });
  return s;
}

/** The shared socket (created lazily, not connected). */
export function getSocket(): Socket {
  socket ??= create();
  return socket;
}

export function connectSocket(): void {
  const s = getSocket();
  if (!s.connected && !s.active) s.connect();
}

export function disconnectSocket(): void {
  if (!socket) return;
  socket.removeAllListeners();
  socket.disconnect();
  socket = null;
  authRetries = [];
}
