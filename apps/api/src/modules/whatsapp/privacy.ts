import { and, asc, eq, inArray, isNotNull, lt, or, sql } from 'drizzle-orm';
import type { ModuleContext, PatientDataInput } from '../../core/modules/types.js';
import { whatsappContacts, whatsappMessages, whatsappOptIns, whatsappUnmatched } from './schema.js';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const DAY_MS = 86_400_000;
/** Resolved (linked/ignored) queue entries are deleted after this many days. */
export const UNMATCHED_RETENTION_DAYS = 90;
/** Open queue entries nobody handled are closed (ignored) after this many days. */
export const UNMATCHED_OPEN_MAX_DAYS = 90;
/** Content of unmatched messages kept after the entry is resolved. */
export const UNMATCHED_CONTENT_DAYS = 30;
/** Raw provider error details kept on message rows. */
export const ERROR_DETAIL_DAYS = 90;

/** LGPD export: contact, consent history, delivery metadata (no message bodies — those are in the chat export). */
export async function exportWhatsAppPatientData(ctx: ModuleContext, { tenantId, patientId }: PatientDataInput): Promise<Record<string, unknown>> {
  const [contact] = await ctx.db
    .select()
    .from(whatsappContacts)
    .where(and(eq(whatsappContacts.tenantId, tenantId), eq(whatsappContacts.patientId, patientId)))
    .limit(1);
  const consents = await ctx.db
    .select()
    .from(whatsappOptIns)
    .where(and(eq(whatsappOptIns.tenantId, tenantId), eq(whatsappOptIns.patientId, patientId)))
    .orderBy(asc(whatsappOptIns.createdAt));
  const messages = await ctx.db
    .select()
    .from(whatsappMessages)
    .where(and(eq(whatsappMessages.tenantId, tenantId), eq(whatsappMessages.patientId, patientId)))
    .orderBy(asc(whatsappMessages.createdAt))
    .limit(10_000);
  return {
    contact: contact
      ? {
          waId: contact.waId,
          phoneE164: contact.phoneE164,
          profileName: contact.profileName,
          lastInboundAt: iso(contact.lastInboundAt),
          lastOutboundAt: iso(contact.lastOutboundAt),
          createdAt: iso(contact.createdAt),
        }
      : null,
    consents: consents.map((c) => ({
      action: c.action,
      source: c.source,
      phoneE164: c.phoneE164,
      textVersion: c.textVersion,
      textSha256: c.textSha256,
      method: c.method,
      ip: c.ip,
      userAgent: c.userAgent,
      createdAt: iso(c.createdAt),
    })),
    messages: messages.map((m) => ({
      direction: m.direction,
      type: m.type,
      templateKey: m.templateKey,
      status: m.status,
      errorCode: m.errorCode,
      pricingCategory: m.pricingCategory,
      chatMessageId: m.chatMessageId,
      receivedAt: iso(m.receivedAt),
      sentAt: iso(m.sentAt),
      deliveredAt: iso(m.deliveredAt),
      readAt: iso(m.readAt),
      failedAt: iso(m.failedAt),
      createdAt: iso(m.createdAt),
    })),
    templatesSent: messages.filter((m) => m.direction === 'out' && m.templateKey).map((m) => ({ key: m.templateKey, status: m.status, sentAt: iso(m.sentAt) })),
  };
}

/**
 * LGPD anonymization: erases the WhatsApp identity (wa_id, business-scoped id, number, profile name)
 * of the contact and the number/IP/user agent/notes of the consent records (dates, versions and
 * hashes stay as proof). With no number left nothing can be sent. Chat messages stay (clinical record).
 */
export async function anonymizeWhatsAppPatient(ctx: ModuleContext, { tenantId, patientId }: PatientDataInput): Promise<void> {
  await ctx.db
    .update(whatsappContacts)
    .set({ waId: null, bsuid: null, phoneE164: null, profileName: null })
    .where(and(eq(whatsappContacts.tenantId, tenantId), eq(whatsappContacts.patientId, patientId)));
  await ctx.db
    .update(whatsappOptIns)
    .set({ phoneE164: null, ip: null, userAgent: null, note: null })
    .where(and(eq(whatsappOptIns.tenantId, tenantId), eq(whatsappOptIns.patientId, patientId)));
  await ctx.db
    .update(whatsappMessages)
    .set({ content: null, errorDetail: null })
    .where(and(eq(whatsappMessages.tenantId, tenantId), eq(whatsappMessages.patientId, patientId)));
  await ctx.db
    .update(whatsappUnmatched)
    .set({ waId: null, bsuid: null, profileName: null, preview: null })
    .where(and(eq(whatsappUnmatched.tenantId, tenantId), eq(whatsappUnmatched.linkedPatientId, patientId)));
}

/**
 * Daily retention: open queue entries nobody handled for 90 days are closed; content of unmatched
 * messages 30 days after the entry was resolved; resolved entries after 90 days; raw error details
 * after 90 days.
 */
export async function purgeWhatsAppExpiredData(ctx: ModuleContext, now: Date): Promise<Record<string, number>> {
  const { db } = ctx;
  const stale = await db
    .update(whatsappUnmatched)
    .set({ status: 'ignored', resolvedAt: now })
    .where(and(eq(whatsappUnmatched.status, 'open'), lt(whatsappUnmatched.lastMessageAt, new Date(now.getTime() - UNMATCHED_OPEN_MAX_DAYS * DAY_MS))))
    .returning({ id: whatsappUnmatched.id });
  const resolvedBefore = (days: number) =>
    db
      .select({ id: whatsappUnmatched.id })
      .from(whatsappUnmatched)
      .where(and(inArray(whatsappUnmatched.status, ['linked', 'ignored']), lt(whatsappUnmatched.resolvedAt, new Date(now.getTime() - days * DAY_MS))));
  const contentIds = (await resolvedBefore(UNMATCHED_CONTENT_DAYS)).map((r) => r.id);
  let contentPurged = 0;
  if (contentIds.length > 0) {
    const rows = await db
      .update(whatsappMessages)
      .set({ content: null })
      .where(and(inArray(whatsappMessages.unmatchedId, contentIds), isNotNull(whatsappMessages.content)))
      .returning({ id: whatsappMessages.id });
    contentPurged = rows.length;
    await db.update(whatsappUnmatched).set({ preview: null }).where(and(inArray(whatsappUnmatched.id, contentIds), isNotNull(whatsappUnmatched.preview)));
  }
  const deleteIds = (await resolvedBefore(UNMATCHED_RETENTION_DAYS)).map((r) => r.id);
  let unmatchedDeleted = 0;
  if (deleteIds.length > 0) {
    // Messages never linked to a patient go with the entry; linked ones keep their metadata.
    await db.delete(whatsappMessages).where(and(inArray(whatsappMessages.unmatchedId, deleteIds), sql`${whatsappMessages.patientId} is null`));
    const rows = await db.delete(whatsappUnmatched).where(inArray(whatsappUnmatched.id, deleteIds)).returning({ id: whatsappUnmatched.id });
    unmatchedDeleted = rows.length;
  }
  const errors = await db
    .update(whatsappMessages)
    .set({ errorDetail: null })
    .where(and(isNotNull(whatsappMessages.errorDetail), lt(whatsappMessages.createdAt, new Date(now.getTime() - ERROR_DETAIL_DAYS * DAY_MS))))
    .returning({ id: whatsappMessages.id });
  // Content of rows never tied to an entry or patient (e.g. dropped messages) does not outlive a day.
  const orphan = await db
    .update(whatsappMessages)
    .set({ content: null })
    .where(
      and(
        isNotNull(whatsappMessages.content),
        or(sql`${whatsappMessages.unmatchedId} is null`, sql`${whatsappMessages.patientId} is not null`),
        lt(whatsappMessages.createdAt, new Date(now.getTime() - DAY_MS)),
      ),
    )
    .returning({ id: whatsappMessages.id });
  return {
    unmatchedClosed: stale.length,
    unmatchedContentPurged: contentPurged + orphan.length,
    unmatchedDeleted,
    errorDetailsPurged: errors.length,
  };
}
