import type { Role } from '@jornada/shared';
import type { Socket } from 'socket.io';

/** Authenticated socket user (from the `jr_at` cookie + Host). Available as `socket.data.user`. */
export interface RealtimeUser {
  id: string;
  tenantId: string;
  role: Role;
  name: string;
  /** Session of the handshake (revoking it closes the socket). */
  sessionId?: string;
}

export type ConnectionHandler = (socket: Socket, user: RealtimeUser) => void | Promise<void>;

export const rooms = {
  /** Every socket of one user. */
  user: (tenantId: string, userId: string): string => `t:${tenantId}:u:${userId}`,
  /** Every socket of a staff member (admin/doctor/staff) of the tenant. */
  staff: (tenantId: string): string => `t:${tenantId}:staff`,
  /** Every socket opened with one session (logout of that device). */
  session: (tenantId: string, sessionId: string): string => `t:${tenantId}:s:${sessionId}`,
};

export interface Realtime {
  toUser(tenantId: string, userId: string, event: string, payload: unknown): void;
  toStaff(tenantId: string, event: string, payload: unknown): void;
  toRoom(room: string, event: string, payload: unknown): void;
  /** Registers a handler run for every authenticated connection (modules: in `onReady`). */
  onConnection(handler: ConnectionHandler): void;
  /** Closes every socket of a user (account disabled, sessions revoked). */
  disconnectUser(tenantId: string, userId: string): void;
  /** Closes the sockets opened with one session (logout, revoked session). */
  disconnectSession(tenantId: string, sessionId: string): void;
  /** Closes every socket of a tenant (clinic suspended). */
  disconnectTenant(tenantId: string): void;
}
