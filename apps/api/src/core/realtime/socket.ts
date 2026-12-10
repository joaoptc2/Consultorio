import type { Server as HttpServer, IncomingMessage } from 'node:http';
import type { FastifyBaseLogger } from 'fastify';
import { Server, type Socket } from 'socket.io';
import { isStaffRole } from '@jornada/shared';
import { type ConnectionHandler, type Realtime, type RealtimeUser, rooms } from './types.js';

export type SocketAuthenticator = (req: IncomingMessage) => Promise<RealtimeUser | null>;

/**
 * Socket.IO server on the same HTTP server (`/socket.io`). The handshake is authenticated by the
 * `jr_at` cookie + Host (tenant). Sockets join `t:<tenant>:u:<user>` and, for staff,
 * `t:<tenant>:staff`. Cross-origin handshakes are rejected.
 */
export class SocketRealtime implements Realtime {
  private io: Server | null = null;
  private readonly handlers: ConnectionHandler[] = [];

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

  async close(): Promise<void> {
    const io = this.io;
    this.io = null;
    if (io) {
      io.disconnectSockets(true);
      // Do not let socket.io close the shared HTTP server (Fastify owns it).
      io.engine.close();
    }
  }
}
