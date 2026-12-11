/**
 * Domain events (in-process). Modules extend this interface via declaration merging:
 *
 * ```ts
 * declare module '../../core/events/types.js' {
 *   interface DomainEvents {
 *     'agenda.appointment.changed': { tenantId: string; appointmentId: string; ... };
 *   }
 * }
 * ```
 * Every payload carries `tenantId`. Listeners of a module must check
 * `ctx.modules.isEnabled(payload.tenantId, '<key>')` before acting.
 */
export interface DomainEvents {
  'patient.created': { tenantId: string; patientId: string; createdBy: string | null };
  'patient.updated': { tenantId: string; patientId: string; updatedBy: string | null };
  'patient.disabled': { tenantId: string; patientId: string; disabledBy: string | null };
  'staff.created': { tenantId: string; userId: string; createdBy: string | null };
  'staff.updated': { tenantId: string; userId: string; updatedBy: string | null };
  'user.activated': { tenantId: string; userId: string; role: string };
  /**
   * An invite was accepted (password created). `extensions` carries the optional fields modules
   * added to the invite page (web slot `auth.invite.fields`), keyed by module key — each module
   * validates its own entry. `ip`/`userAgent` serve as consent evidence.
   */
  'user.invite.accepted': {
    tenantId: string;
    userId: string;
    role: string;
    extensions: Record<string, unknown>;
    ip: string | null;
    userAgent: string | null;
    at: string;
  };
  /** `users.phone_e164` changed on an update (not on creation). `changedBy` = acting user. */
  'user.phone.changed': {
    tenantId: string;
    userId: string;
    role: string;
    phoneE164: string | null;
    previousPhoneE164: string | null;
    changedBy: string | null;
  };
  'tenant.module.changed': { tenantId: string; moduleKey: string; enabled: boolean };
}

export type DomainEventName = keyof DomainEvents;
export type DomainEventHandler<K extends DomainEventName> = (payload: DomainEvents[K]) => void | Promise<void>;
