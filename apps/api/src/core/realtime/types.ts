import type { Role } from '@jornada/shared';
import type { Socket } from 'socket.io';

/** Authenticated socket user (from the `jr_at` cookie + Host). Available as `socket.data.user`. */
export interface RealtimeUser {
  id: string;
  tenantId: string;
  role: Role;
  name: string;
}

export type ConnectionHandler = (socket: Socket, user: RealtimeUser) => void | Promise<void>;

export const rooms = {
  /** Every socket of one user. */
  user: (tenantId: string, userId: string): string => `t:${tenantId}:u:${userId}`,
  /** Every socket of a staff member (admin/doctor/staff) of the tenant. */
  staff: (tenantId: string): string => `t:${tenantId}:staff`,
};

export interface Realtime {
  toUser(tenantId: string, userId: string, event: string, payload: unknown): void;
  toStaff(tenantId: string, event: string, payload: unknown): void;
  toRoom(room: string, event: string, payload: unknown): void;
  /** Registers a handler run for every authenticated connection (modules: in `onReady`). */
  onConnection(handler: ConnectionHandler): void;
}
