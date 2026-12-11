import type { Server as HttpServer, IncomingMessage } from 'node:http';
import type { FastifyBaseLogger } from 'fastify';
import { Server, type Socket } from 'socket.io';
import { isStaffRole } from '@jornada/shared';
import { type ConnectionHandler, type Realtime, type RealtimeUser, rooms } from './types.js';

export type SocketAuthenticator = (req: IncomingMessage) => Promise<RealtimeUser | null>;
/** Given the sessions of the connected sockets, returns those that are still valid. */
export type SessionValidator = (sessionIds: string[]) => Promise<Set<string>>;

/**
 * Socket.IO server on the same HTTP server (`/socket.io`). The handshake is authenticated by the
 * `jr_at` cookie + Host (tenant). Sockets join `t:<tenant>:u:<user>`, `t:<tenant>:s:<session>` and,
 * for staff, `t:<tenant>:staff`. Cross-origin handshakes are rejected.
 *
 * Revocation: the core closes the sockets of a session/user/tenant as soon as it is revoked
 * (logout, disabled account, password change/reset, suspended clinic) and, as a safety net,
 * `startRevalidation` re-checks every connected session periodically (revoked or expired session,
 * inactive user or tenant → socket closed).
 */
export class SocketRealtime implements Realtime {
  private io: Server | null = null;
  private readonly handlers: ConnectionHandler[] = [];
  private revalidateTimer: NodeJS.Timeout | null = null;

  constructor(private readonly logger: FastifyBaseLogger) {}

  get server(): Server | null {
    return this.io;
  }

  attach(httpServer: HttpServer, authenticate: SocketAuthenticator): Server {
    if (this.io) return this.io;
    const io = new Server(httpServer, {
      path: '/socket.io',
      serveClient: false,
      transports: ['websocket', 'polling'],
      pingInterval: 25_000,
      pingTimeout: 20_000,
      maxHttpBufferSize: 64 * 1024,
      allowRequest: (req, callback) => {
        const origin = req.headers.origin;
        const host = (req.headers['x-forwarded-host'] as string | undefined) ?? req.headers.host;
        if (origin && host) {
          try {
            if (new URL(origin).host !== host.split(',')[0]!.trim()) return callback('origin not allowed', false);
          } catch {
            return callback('invalid origin', false);
          }
        }
        callback(null, true);
      },
    });
    io.use((socket, next) => {
      authenticate(socket.request)
        .then((user) => {
          if (!user) return next(new Error('UNAUTHENTICATED'));
          socket.data.user = user;
          next();
        })
        .catch((err: unknown) => {
          this.logger.warn({ err }, 'socket authentication failed');
          next(new Error('UNAUTHENTICATED'));
        });
    });
    io.on('connection', (socket: Socket) => {
      const user = socket.data.user as RealtimeUser;
      void socket.join(rooms.user(user.tenantId, user.id));
      if (user.sessionId) void socket.join(rooms.session(user.tenantId, user.sessionId));
      if (isStaffRole(user.role)) void socket.join(rooms.staff(user.tenantId));
      for (const handler of this.handlers) {
        Promise.resolve(handler(socket, user)).catch((err: unknown) =>
          this.logger.error({ err }, 'realtime connection handler failed'),
        );
      }
    });
    this.io = io;
    return io;
  }

  toUser(tenantId: string, userId: string, event: string, payload: unknown): void {
    this.io?.to(rooms.user(tenantId, userId)).emit(event, payload);
  }

  toStaff(tenantId: string, event: string, payload: unknown): void {
    this.io?.to(rooms.staff(tenantId)).emit(event, payload);
  }

  toRoom(room: string, event: string, payload: unknown): void {
    this.io?.to(room).emit(event, payload);
  }

  onConnection(handler: ConnectionHandler): void {
    this.handlers.push(handler);
  }

  /** Disconnects every socket of a user (logout / disable). */
  disconnectUser(tenantId: string, userId: string): void {
    this.io?.in(rooms.user(tenantId, userId)).disconnectSockets(true);
  }

  disconnectSession(tenantId: string, sessionId: string): void {
    this.io?.in(rooms.session(tenantId, sessionId)).disconnectSockets(true);
  }

  disconnectTenant(tenantId: string): void {
    if (!this.io) return;
    for (const socket of this.io.of('/').sockets.values()) {
      if ((socket.data.user as RealtimeUser | undefined)?.tenantId === tenantId) socket.disconnect(true);
    }
  }

  /**
   * Periodically re-validates the session of every connected socket and closes the sockets whose
   * session is no longer valid (safety net for revocations that did not go through the core, e.g.
   * a session expiring or a change made by another process).
   */
  startRevalidation(intervalMs: number, validate: SessionValidator): void {
    this.stopRevalidation();
    this.revalidateTimer = setInterval(() => {
      void this.revalidate(validate).catch((err: unknown) => this.logger.warn({ err }, 'socket revalidation failed'));
    }, intervalMs);
    this.revalidateTimer.unref();
  }

  stopRevalidation(): void {
    if (this.revalidateTimer) clearInterval(this.revalidateTimer);
    this.revalidateTimer = null;
  }

  /** One revalidation pass (exposed for tests). Returns how many sockets were closed. */
  async revalidate(validate: SessionValidator): Promise<number> {
    if (!this.io) return 0;
    const sockets = [...this.io.of('/').sockets.values()];
    const ids = [...new Set(sockets.map((s) => (s.data.user as RealtimeUser | undefined)?.sessionId).filter((id): id is string => Boolean(id)))];
    const valid = ids.length > 0 ? await validate(ids) : new Set<string>();
    let closed = 0;
    for (const socket of sockets) {
      const sid = (socket.data.user as RealtimeUser | undefined)?.sessionId;
      if (!sid || !valid.has(sid)) {
        socket.disconnect(true);
        closed += 1;
      }
    }
    return closed;
  }

  async close(): Promise<void> {
    this.stopRevalidation();
    const io = this.io;
    this.io = null;
    if (io) {
      io.disconnectSockets(true);
      // Do not let socket.io close the shared HTTP server (Fastify owns it).
      io.engine.close();
    }
  }
}
