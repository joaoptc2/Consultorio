import { and, asc, eq, inArray, isNotNull, lt, ne } from 'drizzle-orm';
import type { ModuleContext, PatientDataInput } from '../../core/modules/types.js';
import { chatConversations, chatMessages } from './schema.js';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

/** Bodies of deleted messages are erased this many days after the deletion (retention job). */
export const CHAT_DELETED_BODY_RETENTION_DAYS = 30;

/** LGPD export: the patient's conversation(s) with the team (deleted messages without their text). */
export async function exportChatPatientData(ctx: ModuleContext, { tenantId, patientId }: PatientDataInput): Promise<Record<string, unknown>> {
  const conversations = await ctx.db
    .select()
    .from(chatConversations)
    .where(and(eq(chatConversations.tenantId, tenantId), eq(chatConversations.patientId, patientId)));
  const ids = conversations.map((c) => c.id);
  const messages = ids.length
    ? await ctx.db
        .select()
        .from(chatMessages)
        .where(and(eq(chatMessages.tenantId, tenantId), inArray(chatMessages.conversationId, ids)))
        .orderBy(asc(chatMessages.createdAt))
    : [];
  return {
    conversations: conversations.map((c) => ({
      id: c.id,
      channel: c.channel,
      status: c.status,
      createdAt: iso(c.createdAt),
      messages: messages
        .filter((m) => m.conversationId === c.id)
        .map((m) => ({
          at: iso(m.createdAt),
          from: m.senderType === 'patient' ? 'patient' : m.senderType,
          kind: m.kind,
          channel: m.channel,
          text: m.deletedAt ? null : m.body,
          editedAt: iso(m.editedAt),
          deletedAt: iso(m.deletedAt),
        })),
    })),
  };
}

/** Erases the text of the patient's deleted messages right away (the rest is clinical record). */
export async function anonymizeChatPatient(ctx: ModuleContext, { tenantId, patientId }: PatientDataInput): Promise<void> {
  const conversations = await ctx.db
    .select({ id: chatConversations.id })
    .from(chatConversations)
    .where(and(eq(chatConversations.tenantId, tenantId), eq(chatConversations.patientId, patientId)));
  if (conversations.length === 0) return;
  await ctx.db
    .update(chatMessages)
    .set({ body: '' })
    .where(
      and(
        eq(chatMessages.tenantId, tenantId),
        inArray(
          chatMessages.conversationId,
          conversations.map((c) => c.id),
        ),
        isNotNull(chatMessages.deletedAt),
      ),
    );
}

/** Retention: a deleted message keeps its text only for `CHAT_DELETED_BODY_RETENTION_DAYS` (moderation window). */
export async function purgeChatExpiredData(ctx: ModuleContext, now: Date): Promise<Record<string, number>> {
  const cut = new Date(now.getTime() - CHAT_DELETED_BODY_RETENTION_DAYS * 86_400_000);
  const rows = await ctx.db
    .update(chatMessages)
    .set({ body: '' })
    .where(and(isNotNull(chatMessages.deletedAt), lt(chatMessages.deletedAt, cut), ne(chatMessages.body, '')))
    .returning({ id: chatMessages.id });
  return { deletedMessageBodies: rows.length };
}
