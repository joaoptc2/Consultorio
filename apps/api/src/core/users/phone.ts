import { brPhoneVariants, toE164 } from '@jornada/shared';
import type { EventBus } from '../events/bus.js';

/**
 * Columns to write whenever `users.phone` is written: the phone as stored today plus its E.164
 * form (`users.phone_e164`, used to find patients by phone — e.g. WhatsApp inbound matching).
 * Every create/update path of users must spread this instead of setting `phone` alone.
 *
 * ```ts
 * await db.update(users).set({ ...phoneColumns(body.phone) })
 * ```
 */
export function phoneColumns(phone: string | null | undefined): { phone: string | null; phoneE164: string | null } {
  const value = phone?.trim() ? phone.trim() : null;
  return { phone: value, phoneE164: toE164(value) };
}

/**
 * E.164 forms that identify the same line (Brazilian mobiles with and without the 9th digit), for
 * lookups on `users.phone_e164`. Empty when the input is not a usable number.
 */
export function phoneLookupKeys(phone: string | null | undefined): string[] {
  const e164 = toE164(phone);
  return e164 ? brPhoneVariants(e164) : [];
}

/**
 * Domain event `user.phone.changed` after an update of `users.phone` that changed its E.164 form
 * (e.g. the whatsapp module invalidates a previous opt-in). Not emitted on creation.
 */
export async function emitPhoneChanged(
  events: EventBus,
  user: { id: string; tenantId: string; role: string; phoneE164?: string | null },
  phoneE164: string | null,
  changedBy: string | null,
): Promise<void> {
  const previous = user.phoneE164 ?? null;
  if (previous === phoneE164) return;
  await events.emit('user.phone.changed', {
    tenantId: user.tenantId,
    userId: user.id,
    role: user.role,
    phoneE164,
    previousPhoneE164: previous,
    changedBy,
  });
}
