import { and, eq } from 'drizzle-orm';
import type { Role } from '@jornada/shared';
import { users } from '../../core/db/schema.js';
import type { DomainEvents } from '../../core/events/types.js';
import { AppError } from '../../core/http/errors.js';
import type { ModuleContext } from '../../core/modules/types.js';
import type { AppointmentService } from './appointments.js';

/**
 * Quick-reply payloads of the agenda reminder template (created by an external channel module such
 * as `whatsapp` from the `agenda.reminder.sent` event): `agenda.confirm:<appointmentId>` and
 * `agenda.reschedule:<appointmentId>`.
 */
export const AGENDA_BUTTON_PAYLOADS = {
  confirm: (appointmentId: string) => `agenda.confirm:${appointmentId}`,
  reschedule: (appointmentId: string) => `agenda.reschedule:${appointmentId}`,
} as const;

const PAYLOAD_RE = /^agenda\.(confirm|reschedule):([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;

/** Text of the reschedule request created from the “Preciso remarcar” button. */
export const WHATSAPP_RESCHEDULE_MESSAGE = 'Pedido de remarcação pelo WhatsApp.';

export type ButtonReplyOutcome = 'confirmed' | 'reschedule_requested' | 'ignored';

/**
 * `whatsapp.button.reply` listener: applies the patient rules of the app (`confirm` /
 * `requestReschedule`, same status, time and `patientCanReschedule` checks) for an appointment of
 * THAT patient in THAT tenant. Ignored when the payload is not the agenda's, the agenda is disabled,
 * the patient is unknown/disabled or the rules refuse it (logged, never thrown to the emitter).
 */
export async function handleAgendaButtonReply(
  ctx: ModuleContext,
  appointments: AppointmentService,
  event: DomainEvents['whatsapp.button.reply'],
  now = new Date(),
): Promise<ButtonReplyOutcome> {
  const match = PAYLOAD_RE.exec(event.payload.trim());
  if (!match) return 'ignored';
  const action = match[1]!.toLowerCase() as 'confirm' | 'reschedule';
  const appointmentId = match[2]!.toLowerCase();
  const { tenantId } = event;
  if (!(await ctx.modules.isEnabled(tenantId, 'agenda'))) return 'ignored';

  const [patient] = await ctx.db
    .select({ id: users.id, name: users.name, role: users.role, status: users.status })
    .from(users)
    .where(and(eq(users.tenantId, tenantId), eq(users.id, event.patientId), eq(users.role, 'patient')))
    .limit(1);
  if (!patient || patient.status === 'disabled') return 'ignored';

  const actor = { id: patient.id, role: patient.role as Role, name: patient.name };
  const audit = { tenantId, actorType: 'user' as const, actorId: patient.id, ip: null };
  try {
    if (action === 'confirm') {
      await appointments.confirm(tenantId, actor, appointmentId, audit, now, { via: 'whatsapp' });
      return 'confirmed';
    }
    await appointments.requestReschedule(tenantId, actor, appointmentId, { message: WHATSAPP_RESCHEDULE_MESSAGE, preferredPeriods: null }, audit, now, {
      via: 'whatsapp',
    });
    return 'reschedule_requested';
  } catch (err) {
    if (err instanceof AppError && err.statusCode < 500) {
      ctx.logger.info({ tenantId, appointmentId, action, code: err.code }, 'agenda: button reply refused');
      return 'ignored';
    }
    ctx.logger.error({ err, tenantId, appointmentId, action }, 'agenda: button reply failed');
    return 'ignored';
  }
}
