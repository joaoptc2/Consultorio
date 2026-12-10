import { and, asc, eq, sql } from 'drizzle-orm';
import type { ChatQuickReply, ChatQuickReplyCreateBody, ChatQuickReplyUpdateBody } from '@jornada/shared';
import type { Db } from '../../core/db/client.js';
import { AppError, Errors } from '../../core/http/errors.js';
import { type ChatQuickReplyRow, chatQuickReplies } from './schema.js';

/** Max quick replies per clinic (they are chips above the composer). */
export const MAX_QUICK_REPLIES = 100;

export function quickReplyToDto(row: ChatQuickReplyRow): ChatQuickReply {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    order: row.order,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export async function listQuickReplies(db: Db, tenantId: string): Promise<ChatQuickReply[]> {
  const rows = await db
    .select()
    .from(chatQuickReplies)
    .where(eq(chatQuickReplies.tenantId, tenantId))
    .orderBy(asc(chatQuickReplies.order), asc(chatQuickReplies.createdAt), asc(chatQuickReplies.id));
  return rows.map(quickReplyToDto);
}

async function findQuickReply(db: Db, tenantId: string, id: string): Promise<ChatQuickReplyRow> {
  const [row] = await db
    .select()
    .from(chatQuickReplies)
    .where(and(eq(chatQuickReplies.tenantId, tenantId), eq(chatQuickReplies.id, id)))
    .limit(1);
  if (!row) throw Errors.notFound('Resposta rápida não encontrada.');
  return row;
}

/** Appends a quick reply at the end of the list. */
export async function createQuickReply(db: Db, tenantId: string, createdBy: string | null, input: ChatQuickReplyCreateBody): Promise<ChatQuickReply> {
  const [stats] = await db
    .select({ n: sql<number>`count(*)::int`, max: sql<number>`coalesce(max(${chatQuickReplies.order}), -1)::int` })
    .from(chatQuickReplies)
    .where(eq(chatQuickReplies.tenantId, tenantId));
  if ((stats?.n ?? 0) >= MAX_QUICK_REPLIES) {
    throw new AppError(409, 'QUICK_REPLY_LIMIT', `Limite de ${MAX_QUICK_REPLIES} respostas rápidas atingido.`);
  }
  const [row] = await db
    .insert(chatQuickReplies)
    .values({ tenantId, title: input.title, body: input.body, order: (stats?.max ?? -1) + 1, createdBy })
    .returning();
  return quickReplyToDto(row!);
}

export async function updateQuickReply(db: Db, tenantId: string, id: string, patch: ChatQuickReplyUpdateBody): Promise<ChatQuickReply> {
  await findQuickReply(db, tenantId, id);
  const set: Partial<typeof chatQuickReplies.$inferInsert> = {};
  if (patch.title !== undefined) set.title = patch.title;
  if (patch.body !== undefined) set.body = patch.body;
  const [row] = await db
    .update(chatQuickReplies)
    .set(set)
    .where(and(eq(chatQuickReplies.tenantId, tenantId), eq(chatQuickReplies.id, id)))
    .returning();
  return quickReplyToDto(row!);
}

export async function deleteQuickReply(db: Db, tenantId: string, id: string): Promise<ChatQuickReplyRow> {
  const row = await findQuickReply(db, tenantId, id);
  await db.delete(chatQuickReplies).where(and(eq(chatQuickReplies.tenantId, tenantId), eq(chatQuickReplies.id, id)));
  return row;
}

/** `ids` must list every quick reply of the clinic exactly once (400 otherwise). */
export async function reorderQuickReplies(db: Db, tenantId: string, ids: string[]): Promise<ChatQuickReply[]> {
  const current = await listQuickReplies(db, tenantId);
  const known = new Set(current.map((r) => r.id));
  if (ids.length !== known.size || new Set(ids).size !== ids.length || ids.some((id) => !known.has(id))) {
    throw Errors.validation('Envie todas as respostas rápidas da clínica, cada uma uma vez.', [
      { path: 'body.ids', message: 'Lista incompleta ou com itens desconhecidos' },
    ]);
  }
  await db.transaction(async (tx) => {
    for (const [order, id] of ids.entries()) {
      await tx
        .update(chatQuickReplies)
        .set({ order })
        .where(and(eq(chatQuickReplies.tenantId, tenantId), eq(chatQuickReplies.id, id)));
    }
  });
  return listQuickReplies(db, tenantId);
}
