/**
 * Tables of the "chat" module (prefix `chat_`). Import core tables for foreign keys from
 * '../../core/db/schema.js' but export ONLY this module's tables. Generate migrations with:
 *   DRIZZLE_SCOPE=chat pnpm --filter @jornada/api db:generate
 */
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import { files, tenants, users } from '../../core/db/schema.js';

const ts = (name: string) => timestamp(name, { withTimezone: true, mode: 'date' });

/**
 * One conversation per patient (unique per tenant), answered by the clinic team. The `last_*`
 * columns are denormalized from `chat_messages` for the inbox (ordering, preview, unread/awaiting
 * filters) and are maintained by the service in the same transaction as each message.
 */
export const chatConversations = pgTable(
  'chat_conversations',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    patientId: uuid('patient_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** `app` (future: `whatsapp`) — channel of the latest patient contact. */
    channel: text('channel').notNull().default('app'),
    /** `open` | `closed` */
    status: text('status').notNull().default('open'),
    /** Staff member the conversation was forwarded to (“Encaminhar ao médico”). */
    assignedTo: uuid('assigned_to').references(() => users.id, { onDelete: 'set null' }),
    assignedAt: ts('assigned_at'),
    lastMessageAt: ts('last_message_at'),
    lastMessagePreview: text('last_message_preview'),
    /** `patient` | `staff` | `system` */
    lastMessageSenderType: text('last_message_sender_type'),
    /** Latest (not deleted) patient message — unread / awaiting reply. */
    lastPatientMessageAt: ts('last_patient_message_at'),
    /** Latest (not deleted) staff message — awaiting reply (system messages never count as a reply). */
    lastStaffMessageAt: ts('last_staff_message_at'),
    patientLastReadAt: ts('patient_last_read_at'),
    staffLastReadAt: ts('staff_last_read_at'),
    /** Last out-of-hours auto reply (sent at most once every 12h). */
    autoReplyAt: ts('auto_reply_at'),
    closedAt: ts('closed_at'),
    closedBy: uuid('closed_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index('chat_conversations_tenant_idx').on(t.tenantId),
    uniqueIndex('chat_conversations_tenant_patient_uq').on(t.tenantId, t.patientId),
    index('chat_conversations_tenant_last_message_idx').on(t.tenantId, t.lastMessageAt.desc(), t.id.desc()),
    index('chat_conversations_tenant_assigned_idx').on(t.tenantId, t.assignedTo),
    check('chat_conversations_status_ck', sql`${t.status} in ('open', 'closed')`),
  ],
);

export const chatMessages = pgTable(
  'chat_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    conversationId: uuid('conversation_id')
      .notNull()
      .references(() => chatConversations.id, { onDelete: 'cascade' }),
    /** `patient` | `staff` | `system` */
    senderType: text('sender_type').notNull(),
    /** Author (null for system messages; set null if the user is deleted). */
    senderId: uuid('sender_id').references(() => users.id, { onDelete: 'set null' }),
    /** Plain text (rendered as text by the web), up to 4000 characters. */
    body: text('body').notNull().default(''),
    /** `message` | `auto_reply` */
    kind: text('kind').notNull().default('message'),
    /** `app` (future: `whatsapp`). */
    channel: text('channel').notNull().default('app'),
    /** Id of the message in the external channel (WhatsApp `wamid`), when any. Unique per tenant + channel. */
    externalId: text('external_id'),
    /**
     * Delivery through the external channel (`channel` ≠ `app`), reported by its adapter:
     * `queued` | `sent` | `delivered` | `read` | `failed` | `skipped`. Null = no external delivery.
     * Only advances (`ChatServiceImpl.setDeliveryStatus`); `failed` is terminal.
     */
    deliveryStatus: text('delivery_status'),
    deliveryUpdatedAt: ts('delivery_updated_at'),
    /** `{ reason?, code?, title?, detail? }` of a `skipped` / `failed` delivery (no message content). */
    deliveryError: jsonb('delivery_error').$type<ChatDeliveryErrorRecord>(),
    /** Client-generated id for idempotent sends (unique per conversation). */
    clientId: text('client_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    /** clock_timestamp(): microsecond precision and monotonic inside a transaction (ordering + cursors). */
    createdAt: ts('created_at').notNull().default(sql`clock_timestamp()`),
    editedAt: ts('edited_at'),
    deletedAt: ts('deleted_at'),
    deletedBy: uuid('deleted_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [
    index('chat_messages_tenant_idx').on(t.tenantId),
    index('chat_messages_conversation_created_idx').on(t.conversationId, t.createdAt.desc(), t.id.desc()),
    uniqueIndex('chat_messages_conversation_client_uq')
      .on(t.conversationId, t.clientId)
      .where(sql`${t.clientId} is not null`),
    uniqueIndex('chat_messages_tenant_channel_external_uq')
      .on(t.tenantId, t.channel, t.externalId)
      .where(sql`${t.externalId} is not null`),
    check(
      'chat_messages_delivery_status_ck',
      sql`${t.deliveryStatus} is null or ${t.deliveryStatus} in ('queued', 'sent', 'delivered', 'read', 'failed', 'skipped')`,
    ),
    check('chat_messages_sender_type_ck', sql`${t.senderType} in ('patient', 'staff', 'system')`),
    check('chat_messages_body_len_ck', sql`char_length(${t.body}) <= 4000`),
  ],
);

/** Attachments (files uploaded with purpose `chat.attachment`). A file belongs to one message. */
export const chatMessageFiles = pgTable(
  'chat_message_files',
  {
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    messageId: uuid('message_id')
      .notNull()
      .references(() => chatMessages.id, { onDelete: 'cascade' }),
    fileId: uuid('file_id')
      .notNull()
      .references(() => files.id, { onDelete: 'cascade' }),
    position: integer('position').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.messageId, t.fileId] }),
    index('chat_message_files_tenant_idx').on(t.tenantId),
    uniqueIndex('chat_message_files_file_uq').on(t.fileId),
  ],
);

/** Canned answers shown as chips above the staff composer (CRUD by the clinic admin). */
export const chatQuickReplies = pgTable(
  'chat_quick_replies',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    body: text('body').notNull(),
    order: integer('sort_order').notNull().default(0),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: ts('created_at').notNull().defaultNow(),
    updatedAt: ts('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [index('chat_quick_replies_tenant_idx').on(t.tenantId, t.order)],
);

/** Stored in `chat_messages.delivery_error`. */
export interface ChatDeliveryErrorRecord {
  reason?: string | null;
  code?: string | null;
  title?: string | null;
  detail?: string | null;
}

export type ChatConversationRow = typeof chatConversations.$inferSelect;
export type ChatMessageRow = typeof chatMessages.$inferSelect;
export type ChatQuickReplyRow = typeof chatQuickReplies.$inferSelect;
