import type { ConnectionHandler, Realtime } from './types.js';
import { rooms } from './types.js';

export interface EmittedEvent {
  room: string;
  event: string;
  payload: unknown;
}

/**
 * Wraps a Realtime and records every emit (tests). Without an inner implementation it is a no-op
 * realtime (used by CLI scripts).
 */
export interface DisconnectRecord {
  kind: 'user' | 'session' | 'tenant';
  tenantId: string;
  id: string;
}

export class RecordingRealtime implements Realtime {
  readonly emitted: EmittedEvent[] = [];
  readonly handlers: ConnectionHandler[] = [];
  readonly disconnects: DisconnectRecord[] = [];

  constructor(private readonly inner?: Realtime, private readonly record = true) {}

  toUser(tenantId: string, userId: string, event: string, payload: unknown): void {
    this.push(rooms.user(tenantId, userId), event, payload);
    this.inner?.toUser(tenantId, userId, event, payload);
  }

  toStaff(tenantId: string, event: string, payload: unknown): void {
    this.push(rooms.staff(tenantId), event, payload);
    this.inner?.toStaff(tenantId, event, payload);
  }

  toRoom(room: string, event: string, payload: unknown): void {
    this.push(room, event, payload);
    this.inner?.toRoom(room, event, payload);
  }

  onConnection(handler: ConnectionHandler): void {
    this.handlers.push(handler);
    this.inner?.onConnection(handler);
  }

  disconnectUser(tenantId: string, userId: string): void {
    if (this.record) this.disconnects.push({ kind: 'user', tenantId, id: userId });
    this.inner?.disconnectUser(tenantId, userId);
  }

  disconnectSession(tenantId: string, sessionId: string): void {
    if (this.record) this.disconnects.push({ kind: 'session', tenantId, id: sessionId });
    this.inner?.disconnectSession(tenantId, sessionId);
  }

  disconnectTenant(tenantId: string): void {
    if (this.record) this.disconnects.push({ kind: 'tenant', tenantId, id: tenantId });
    this.inner?.disconnectTenant(tenantId);
  }

  /** Events emitted to a room (optionally filtered by event name). */
  to(room: string, event?: string): EmittedEvent[] {
    return this.emitted.filter((e) => e.room === room && (!event || e.event === event));
  }

  reset(): void {
    this.emitted.length = 0;
    this.disconnects.length = 0;
  }

  private push(room: string, event: string, payload: unknown): void {
    if (this.record) this.emitted.push({ room, event, payload });
  }
}

/** Realtime that drops every event (CLI scripts). */
export function createNoopRealtime(): Realtime {
  return new RecordingRealtime(undefined, false);
}
