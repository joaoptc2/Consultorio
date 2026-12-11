import { type SQL, and, asc, desc, eq, ilike, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { type PgUpdateSetSource, alias } from 'drizzle-orm/pg-core';
import {
  CHAT_ATTACHMENT_PURPOSE,
  CHAT_AUTO_REPLY_INTERVAL_HOURS,
  CHAT_CHANNELS,
  CHAT_MAX_ATTACHMENTS,
  CHAT_MESSAGE_MAX_LENGTH,
  CHAT_PREVIEW_MAX_LENGTH,
  CHAT_SOCKET_EVENTS,
  type ChatAttachment,
  type ChatChannel,
  type ChatConversationDetail,
  type ChatConversationEvent,
  type ChatConversationFilter,
  type ChatConversationSummary,
  type ChatDeliveryStatus,
  type ChatMessage,
  type ChatMessageDelivery,
  type ChatMessageEvent,
  type ChatMessageKind,
  type ChatMessagePage,
  type ChatPatientConversation,
  type ChatReadEvent,
  type ChatSenderType,
  type ChatSettings,
  type ChatStaffUnreadCount,
  type ChatStats,
  type ChatTeam,
  NOTIFICATION_READ_SOCKET_EVENT,
  type NotificationReadEvent,
  type Role,
  STAFF_ROLES,
  isStaffRole,
  parseThemeSafe,
} from '@jornada/shared';
import { avatarUrl } from '../../core/auth/service.js';
import { type Db, isUniqueViolation, pgErrorConstraint } from '../../core/db/client.js';
import { files, notifications, tenants, users } from '../../core/db/schema.js';
import { AppError, Errors } from '../../core/http/errors.js';
import type { ModuleContext } from '../../core/modules/types.js';
import type {
  ChannelAdapter,
  ChannelOutboundMessage,
  ChannelSendResult,
  ChatDeliveryErrorInput,
  ChatDeliveryStatusInput,
  ChatDeliveryStatusResult,
  ChatInboundInput,
  ChatInboundResult,
  ChatPostMessageInput,
  ChatService,
} from '../../core/services/contracts.js';
import { AppChannelAdapter, ChannelRegistry } from './channels.js';
import { decodeCursor, encodeCursor, microsText, olderThan } from './cursor.js';
import { businessHoursLabel, isWithinBusinessHours } from './hours.js';
import { firstName, initials, journeySubtitle, previewOf, sanitizeBody, shortName, staffLabelForPatient } from './labels.js';
import { type ChatConversationRow, type ChatDeliveryErrorRecord, chatConversations, chatMessageFiles, chatMessages } from './schema.js';

/** Job queues of the module. */
export const CHAT_JOBS = {
  /** In-app notification + push for a new message or an assignment. */
  notify: 'chat.notify',
  /** Out-of-hours automatic answer. */
  autoReply: 'chat.auto-reply',
} as const;

export type ChatNotifyJob =
  | {
      tenantId: string;
      kind: 'message';
      messageId: string;
      /** In-app bell + push for the patient (default true). */
      app?: boolean;
      /** External channel delivery when the message channel is not `app` (default true). */
      external?: boolean;
    }
  | { tenantId: string; kind: 'assigned'; conversationId: string; assigneeId: string; actorId: string };

/**
 * Order of delivery statuses: an update is applied only when it moves forward. `failed` is
 * terminal; `skipped` (not sent externally) can still be superseded by a later real send.
 */
export const DELIVERY_STATUS_RANK: Record<ChatDeliveryStatus, number> = { queued: 0, skipped: 1, sent: 2, delivered: 3, read: 4, failed: 5 };

const deliveryRankSql = (column: SQL | typeof chatMessages.deliveryStatus) =>
  sql`(case ${column} when 'queued' then 0 when 'skipped' then 1 when 'sent' then 2 when 'delivered' then 3 when 'read' then 4 when 'failed' then 5 else -1 end)`;

function deliveryErrorRecord(reason: string | null | undefined, error: ChatDeliveryErrorInput | null | undefined): ChatDeliveryErrorRecord | null {
  const clip = (v: unknown, max: number): string | null => (v === null || v === undefined || v === '' ? null : String(v).slice(0, max));
  const record: ChatDeliveryErrorRecord = {
    reason: clip(reason, 64),
    code: clip(error?.code, 32),
    title: clip(error?.title, 200),
    detail: clip(error?.detail, 500),
  };
  return Object.values(record).some((v) => v !== null) ? record : null;
}

export interface ChatAutoReplyJob {
  tenantId: string;
  conversationId: string;
  messageId: string;
  /** ISO time of the patient message (business hours are evaluated at that instant). */
  receivedAt: string;
}

/** A message author: `request.user` (AuthUser) or a `users` row. */
export interface SenderUser {
  id: string;
  name: string;
  role: Role | string;
  jobTitle: string | null;
  avatarFileId: string | null;
}

export interface CreateMessageInput {
  tenantId: string;
  conversation: ChatConversationRow;
  senderType: ChatSenderType;
  sender: SenderUser | null;
  body: string;
  fileIds?: readonly string[];
  clientId?: string | null;
  kind?: ChatMessageKind;
  channel?: ChatChannel;
  externalId?: string | null;
  metadata?: Record<string, unknown>;
  /** Enqueue notifications (in-app + push) and the external delivery. Default true; `false` disables both. */
  deliver?: boolean;
  /** With `deliver`, the in-app bell + push for the patient (default true). */
  deliverApp?: boolean;
  /** With `deliver`, the external channel delivery when `channel` ≠ `app` (default true). */
  deliverExternal?: boolean;
  /** Mark the message as read by the patient (echo of her own action: no unread badge). */
  readByPatient?: boolean;
}

export interface CreatedMessage {
  message: ChatMessage;
  /** False when `clientId` matched an existing message (idempotent retry). */
  created: boolean;
}

export type ChatReader = { type: 'patient'; userId: string } | { type: 'staff'; userId: string };

interface PatientRow {
  id: string;
  tenantId: string;
  name: string;
  email: string;
  phone: string | null;
  phoneE164: string | null;
  status: string;
  avatarFileId: string | null;
}

interface TenantInfo {
  /** Brand name (`theme.brand.name`), what the patient sees. */
  name: string;
  /** Initials of the brand name (“Noir Estética” → “NE”). */
  initials: string;
  timezone: string;
  expires: number;
}

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];

const TENANT_CACHE_MS = 30_000;
const NEG_INFINITY = sql`'-infinity'::timestamptz`;

function iso(d: Date | null | undefined): string | null {
  return d ? d.toISOString() : null;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (m) => `\\${m}`);
}

function deliveryDto(m: typeof chatMessages.$inferSelect): ChatMessageDelivery | null {
  const status = m.deliveryStatus as ChatDeliveryStatus | null;
  if (!status || !(status in DELIVERY_STATUS_RANK)) return null;
  const err = m.deliveryError ?? null;
  const hasError = !!err && (err.code != null || err.title != null || err.detail != null);
  return {
    status,
    updatedAt: (m.deliveryUpdatedAt ?? m.createdAt).toISOString(),
    reason: err?.reason ?? null,
    error: hasError ? { code: err.code ?? null, title: err.title ?? null, detail: err.detail ?? null } : null,
  };
}

/** Conversation awaits a staff reply: open, and the latest patient message is newer than the latest staff one. */
export function isAwaitingReply(c: Pick<ChatConversationRow, 'status' | 'lastPatientMessageAt' | 'lastStaffMessageAt'>): boolean {
  if (c.status !== 'open' || !c.lastPatientMessageAt) return false;
  return !c.lastStaffMessageAt || c.lastPatientMessageAt.getTime() > c.lastStaffMessageAt.getTime();
}

const awaitingSql = sql`(${chatConversations.status} = 'open' and ${chatConversations.lastPatientMessageAt} is not null and (${chatConversations.lastStaffMessageAt} is null or ${chatConversations.lastPatientMessageAt} > ${chatConversations.lastStaffMessageAt}))`;
const staffUnreadSql = sql`(${chatConversations.lastPatientMessageAt} is not null and ${chatConversations.lastPatientMessageAt} > coalesce(${chatConversations.staffLastReadAt}, ${NEG_INFINITY}))`;

/**
 * Chat domain logic (conversations, messages, read state, inbox, realtime, notifications). Every
 * method takes `tenantId` first and filters by it. Implements the cross-module `ChatService`.
 */
export class ChatServiceImpl implements ChatService {
  readonly channels: ChannelRegistry;
  private readonly tenantCache = new Map<string, TenantInfo>();

  constructor(private readonly ctx: ModuleContext) {
    this.channels = new ChannelRegistry(new AppChannelAdapter(ctx.notify));
  }

  private get db() {
    return this.ctx.db;
  }

  // ------------------------------------------------------------------------------------------
  // Settings / team
  // ------------------------------------------------------------------------------------------

  settings(tenantId: string): Promise<ChatSettings> {
    return this.ctx.modules.getSettings<ChatSettings>(tenantId, 'chat');
  }

  async tenantInfo(tenantId: string): Promise<TenantInfo> {
    const now = Date.now();
    const hit = this.tenantCache.get(tenantId);
    if (hit && hit.expires > now) return hit;
    const [row] = await this.db.select({ name: tenants.name, timezone: tenants.timezone, theme: tenants.theme }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
    // Patient-facing identity comes from the brand (theme), never the registered clinic name.
    const theme = parseThemeSafe(row?.theme ?? {});
    const info: TenantInfo = {
      name: theme.brand.name || row?.name || '',
      initials: initials(theme.brand.name || row?.name || ''),
      timezone: row?.timezone ?? 'America/Sao_Paulo',
      expires: now + TENANT_CACHE_MS,
    };
    if (this.tenantCache.size > 5000) this.tenantCache.clear();
    this.tenantCache.set(tenantId, info);
    return info;
  }

  /** Team identity shown to the patient, with fallbacks from the clinic name and the opening hours. */
  async team(tenantId: string, settings?: ChatSettings, at: Date = new Date()): Promise<ChatTeam> {
    const s = settings ?? (await this.settings(tenantId));
    const tenant = await this.tenantInfo(tenantId);
    const name = s.teamName || (tenant.name ? `Equipe ${tenant.name}` : 'Equipe');
    return {
      name,
      initials: (s.teamInitials || tenant.initials || initials(name)).toLocaleUpperCase('pt-BR'),
      hoursLabel: s.businessHoursLabel || businessHoursLabel(s.businessHours),
      isOpenNow: isWithinBusinessHours(s.businessHours, at, tenant.timezone),
    };
  }

  // ------------------------------------------------------------------------------------------
  // Lookups
  // ------------------------------------------------------------------------------------------

  async findPatient(tenantId: string, patientId: string): Promise<PatientRow | null> {
    const [row] = await this.db
      .select({
        id: users.id,
        tenantId: users.tenantId,
        name: users.name,
        email: users.email,
        phone: users.phone,
        phoneE164: users.phoneE164,
        status: users.status,
        avatarFileId: users.avatarFileId,
      })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.id, patientId), eq(users.role, 'patient')))
      .limit(1);
    return row ?? null;
  }

  /** Active staff member of the tenant (admin/doctor/staff), or null. */
  async findStaff(tenantId: string, userId: string): Promise<(SenderUser & { status: string }) | null> {
    const [row] = await this.db
      .select({ id: users.id, name: users.name, role: users.role, jobTitle: users.jobTitle, avatarFileId: users.avatarFileId, status: users.status })
      .from(users)
      .where(and(eq(users.tenantId, tenantId), eq(users.id, userId), inArray(users.role, [...STAFF_ROLES]), eq(users.status, 'active')))
      .limit(1);
    return row ?? null;
  }

  async findConversation(tenantId: string, conversationId: string): Promise<ChatConversationRow | null> {
    const [row] = await this.db
      .select()
      .from(chatConversations)
      .where(and(eq(chatConversations.tenantId, tenantId), eq(chatConversations.id, conversationId)))
      .limit(1);
    return row ?? null;
  }

  async requireConversation(tenantId: string, conversationId: string): Promise<ChatConversationRow> {
    const row = await this.findConversation(tenantId, conversationId);
    if (!row) throw Errors.notFound('Conversa não encontrada.');
    return row;
  }

  async findConversationByPatient(tenantId: string, patientId: string): Promise<ChatConversationRow | null> {
    const [row] = await this.db
      .select()
      .from(chatConversations)
      .where(and(eq(chatConversations.tenantId, tenantId), eq(chatConversations.patientId, patientId)))
      .limit(1);
    return row ?? null;
  }

  /** The patient's conversation, created on first access. The caller guarantees the patient belongs to the tenant. */
  async ensureConversation(tenantId: string, patientId: string): Promise<ChatConversationRow> {
    const existing = await this.findConversationByPatient(tenantId, patientId);
    if (existing) return existing;
    await this.db
      .insert(chatConversations)
      .values({ tenantId, patientId })
      .onConflictDoNothing({ target: [chatConversations.tenantId, chatConversations.patientId] });
    const created = await this.findConversationByPatient(tenantId, patientId);
    if (!created) throw new AppError(500, 'INTERNAL_ERROR', 'Não foi possível abrir a conversa.');
    return created;
  }

  // ------------------------------------------------------------------------------------------
  // Messages (read)
  // ------------------------------------------------------------------------------------------

  private messageQuery(tenantId: string) {
    return this.db
      .select({
        m: chatMessages,
        sender: { id: users.id, name: users.name, role: users.role, jobTitle: users.jobTitle, avatarFileId: users.avatarFileId },
      })
      .from(chatMessages)
      .leftJoin(users, and(eq(users.id, chatMessages.senderId), eq(users.tenantId, tenantId)));
  }

  private async attachmentsFor(tenantId: string, messageIds: string[]): Promise<Map<string, ChatAttachment[]>> {
    const out = new Map<string, ChatAttachment[]>();
    if (messageIds.length === 0) return out;
    const rows = await this.db
      .select({
        messageId: chatMessageFiles.messageId,
        id: files.id,
        name: files.originalName,
        mime: files.mime,
        size: files.size,
      })
      .from(chatMessageFiles)
      .innerJoin(files, and(eq(files.id, chatMessageFiles.fileId), eq(files.tenantId, tenantId)))
      .where(and(eq(chatMessageFiles.tenantId, tenantId), inArray(chatMessageFiles.messageId, messageIds)))
      .orderBy(asc(chatMessageFiles.position));
    for (const r of rows) {
      const list = out.get(r.messageId) ?? [];
      list.push({ id: r.id, name: r.name, mime: r.mime, size: r.size, url: `/api/files/${r.id}` });
      out.set(r.messageId, list);
    }
    return out;
  }

  private toMessageDto(
    row: { m: typeof chatMessages.$inferSelect; sender: SenderUser | null },
    attachments: ChatAttachment[],
    teamName: string,
  ): ChatMessage {
    const { m, sender } = row;
    const deleted = m.deletedAt !== null;
    let label: string;
    let short: string;
    if (m.senderType === 'staff' && sender) {
      label = staffLabelForPatient(sender);
      short = shortName(sender.name);
    } else if (m.senderType === 'patient' && sender) {
      label = firstName(sender.name);
      short = label;
    } else {
      label = teamName;
      short = teamName;
    }
    return {
      id: m.id,
      conversationId: m.conversationId,
      senderType: m.senderType as ChatSenderType,
      sender: sender
        ? { id: sender.id, name: sender.name, role: sender.role as Role, jobTitle: sender.jobTitle, avatarUrl: avatarUrl(sender.avatarFileId) }
        : null,
      senderLabel: label,
      senderShortName: short,
      body: deleted ? '' : m.body,
      kind: m.kind as ChatMessageKind,
      channel: m.channel as ChatChannel,
      attachments: deleted ? [] : attachments,
      clientId: m.clientId,
      createdAt: m.createdAt.toISOString(),
      deletedAt: iso(m.deletedAt),
      delivery: deliveryDto(m),
    };
  }

  async getMessage(tenantId: string, messageId: string): Promise<ChatMessage | null> {
    const [row] = await this.messageQuery(tenantId)
      .where(and(eq(chatMessages.tenantId, tenantId), eq(chatMessages.id, messageId)))
      .limit(1);
    if (!row) return null;
    const team = await this.team(tenantId);
    const attachments = await this.attachmentsFor(tenantId, [row.m.id]);
    return this.toMessageDto(row, attachments.get(row.m.id) ?? [], team.name);
  }

  /** Keyset page (newest first in the database, returned oldest → newest). */
  async listMessages(tenantId: string, conversationId: string, query: { before?: string; limit: number }): Promise<ChatMessagePage> {
    const cursor = decodeCursor(query.before, 'before');
    const conditions: SQL[] = [eq(chatMessages.tenantId, tenantId), eq(chatMessages.conversationId, conversationId)];
    if (cursor) conditions.push(olderThan(chatMessages.createdAt, chatMessages.id, cursor));
    const rows = await this.db
      .select({
        m: chatMessages,
        ts: microsText(chatMessages.createdAt),
        sender: { id: users.id, name: users.name, role: users.role, jobTitle: users.jobTitle, avatarFileId: users.avatarFileId },
      })
      .from(chatMessages)
      .leftJoin(users, and(eq(users.id, chatMessages.senderId), eq(users.tenantId, tenantId)))
      .where(and(...conditions))
      .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
      .limit(query.limit + 1);
    const hasMore = rows.length > query.limit;
    const page = hasMore ? rows.slice(0, query.limit) : rows;
    const team = await this.team(tenantId);
    const attachments = await this.attachmentsFor(tenantId, page.map((r) => r.m.id));
    const last = page[page.length - 1];
    return {
      items: page.map((r) => this.toMessageDto(r, attachments.get(r.m.id) ?? [], team.name)).reverse(),
      nextCursor: hasMore && last ? encodeCursor({ ts: last.ts, id: last.m.id }) : null,
    };
  }

  // ------------------------------------------------------------------------------------------
  // Messages (write)
  // ------------------------------------------------------------------------------------------

  private async findByExternalId(tenantId: string, channel: string, externalId: string): Promise<ChatMessage | null> {
    const [row] = await this.db
      .select({ id: chatMessages.id })
      .from(chatMessages)
      .where(and(eq(chatMessages.tenantId, tenantId), eq(chatMessages.channel, channel), eq(chatMessages.externalId, externalId)))
      .limit(1);
    return row ? this.getMessage(tenantId, row.id) : null;
  }

  private async findByClientId(tenantId: string, conversationId: string, clientId: string): Promise<ChatMessage | null> {
    const [row] = await this.db
      .select({ id: chatMessages.id })
      .from(chatMessages)
      .where(and(eq(chatMessages.tenantId, tenantId), eq(chatMessages.conversationId, conversationId), eq(chatMessages.clientId, clientId)))
      .limit(1);
    return row ? this.getMessage(tenantId, row.id) : null;
  }

  /** Attachments must be chat uploads of the same patient, made by the sender, not attached yet. */
  private async assertAttachments(tenantId: string, conversation: ChatConversationRow, sender: SenderUser | null, fileIds: readonly string[]): Promise<void> {
    if (fileIds.length > CHAT_MAX_ATTACHMENTS) throw Errors.validation(`No máximo ${CHAT_MAX_ATTACHMENTS} anexos por mensagem.`);
    const settings = await this.settings(tenantId);
    if (!settings.allowAttachments) throw new AppError(403, 'ATTACHMENTS_DISABLED', 'O envio de anexos está desativado nesta clínica.');
    const rows = await this.db
      .select({ id: files.id, purpose: files.purpose, patientId: files.patientId, uploadedBy: files.uploadedBy })
      .from(files)
      .where(and(eq(files.tenantId, tenantId), inArray(files.id, [...fileIds])));
    const byId = new Map(rows.map((r) => [r.id, r]));
    const invalid = fileIds.filter((id) => {
      const f = byId.get(id);
      return !f || f.purpose !== CHAT_ATTACHMENT_PURPOSE || f.patientId !== conversation.patientId || !sender || f.uploadedBy !== sender.id;
    });
    if (invalid.length > 0) {
      throw new AppError(400, 'INVALID_ATTACHMENT', 'Anexo inválido. Envie o arquivo novamente.', { fileIds: invalid });
    }
    const used = await this.db
      .select({ fileId: chatMessageFiles.fileId })
      .from(chatMessageFiles)
      .where(and(eq(chatMessageFiles.tenantId, tenantId), inArray(chatMessageFiles.fileId, [...fileIds])));
    if (used.length > 0) {
      throw new AppError(409, 'ATTACHMENT_IN_USE', 'Este arquivo já foi enviado em outra mensagem.', { fileIds: used.map((u) => u.fileId) });
    }
  }

  /**
   * Stores a message, updates the conversation inbox fields, emits `chat:message` (patient room +
   * staff room), emits `chat.message.created` and enqueues notifications / the out-of-hours reply.
   */
  async createMessage(input: CreateMessageInput): Promise<CreatedMessage> {
    const { tenantId, conversation, senderType, sender } = input;
    const body = sanitizeBody(input.body).slice(0, CHAT_MESSAGE_MAX_LENGTH);
    const fileIds = [...new Set(input.fileIds ?? [])];
    if (!body && fileIds.length === 0) {
      throw Errors.validation('Escreva uma mensagem ou anexe um arquivo.', [{ path: 'body.body', message: 'Mensagem vazia' }]);
    }
    if (senderType !== 'system' && !sender) throw Errors.validation('Remetente inválido.');
    const clientId = input.clientId ?? null;
    const channel = input.channel ?? 'app';
    const externalId = input.externalId ?? null;
    if (clientId) {
      const existing = await this.findByClientId(tenantId, conversation.id, clientId);
      if (existing) return { message: existing, created: false };
    }
    if (externalId) {
      // Provider retries (webhooks) carry the same message id.
      const existing = await this.findByExternalId(tenantId, channel, externalId);
      if (existing) return { message: existing, created: false };
    }
    if (fileIds.length > 0) await this.assertAttachments(tenantId, conversation, sender, fileIds);

    const preview = previewOf(body, fileIds.length, CHAT_PREVIEW_MAX_LENGTH);
    let messageId: string;
    try {
      messageId = await this.db.transaction(async (tx) => {
        const [row] = await tx
          .insert(chatMessages)
          .values({
            tenantId,
            conversationId: conversation.id,
            senderType,
            senderId: sender?.id ?? null,
            body,
            kind: input.kind ?? 'message',
            channel,
            externalId,
            clientId,
            metadata: input.metadata ?? {},
          })
          .returning({ id: chatMessages.id });
        const id = row!.id;
        if (fileIds.length > 0) {
          await tx.insert(chatMessageFiles).values(fileIds.map((fileId, position) => ({ tenantId, messageId: id, fileId, position })));
        }
        const createdAt = sql`(select ${chatMessages.createdAt} from ${chatMessages} where ${chatMessages.id} = ${id})`;
        const patch: PgUpdateSetSource<typeof chatConversations> = {
          lastMessageAt: createdAt,
          lastMessagePreview: preview,
          lastMessageSenderType: senderType,
          updatedAt: new Date(),
        };
        if (senderType === 'patient') {
          Object.assign(patch, {
            lastPatientMessageAt: createdAt,
            patientLastReadAt: sql`greatest(coalesce(${chatConversations.patientLastReadAt}, ${NEG_INFINITY}), ${createdAt})`,
            status: 'open',
            closedAt: null,
            closedBy: null,
            channel,
          });
        } else if (senderType === 'staff') {
          Object.assign(patch, {
            lastStaffMessageAt: createdAt,
            staffLastReadAt: sql`greatest(coalesce(${chatConversations.staffLastReadAt}, ${NEG_INFINITY}), ${createdAt})`,
          });
        }
        if (input.readByPatient && senderType !== 'patient') {
          patch.patientLastReadAt = sql`greatest(coalesce(${chatConversations.patientLastReadAt}, ${NEG_INFINITY}), ${createdAt})`;
        }
        await tx
          .update(chatConversations)
          .set(patch)
          .where(and(eq(chatConversations.tenantId, tenantId), eq(chatConversations.id, conversation.id)));
        return id;
      });
    } catch (err) {
      if (isUniqueViolation(err)) {
        const constraint = pgErrorConstraint(err) ?? '';
        if (constraint.includes('client') && clientId) {
          const existing = await this.findByClientId(tenantId, conversation.id, clientId);
          if (existing) return { message: existing, created: false };
        }
        if (constraint.includes('external') && externalId) {
          const existing = await this.findByExternalId(tenantId, channel, externalId);
          if (existing) return { message: existing, created: false };
        }
        if (constraint.includes('file')) {
          throw new AppError(409, 'ATTACHMENT_IN_USE', 'Este arquivo já foi enviado em outra mensagem.');
        }
      }
      throw err;
    }

    const message = (await this.getMessage(tenantId, messageId))!;
    await this.broadcast(CHAT_SOCKET_EVENTS.message, tenantId, conversation.id, conversation.patientId, message);
    await this.ctx.events.emit('chat.message.created', {
      tenantId,
      conversationId: conversation.id,
      messageId,
      patientId: conversation.patientId,
      senderType,
    });
    if (input.deliver !== false) {
      const app = input.deliverApp !== false;
      const external = input.deliverExternal !== false && channel !== 'app' && senderType !== 'patient';
      if (app || external) {
        await this.ctx.jobs.send<ChatNotifyJob>(CHAT_JOBS.notify, {
          tenantId,
          kind: 'message',
          messageId,
          ...(app ? {} : { app: false }),
          ...(external || senderType === 'patient' ? {} : { external: false }),
        });
      }
    }
    if (senderType === 'patient') {
      await this.ctx.jobs.send<ChatAutoReplyJob>(
        CHAT_JOBS.autoReply,
        { tenantId, conversationId: conversation.id, messageId, receivedAt: message.createdAt },
        { singletonKey: conversation.id },
      );
    }
    return { message, created: true };
  }

  /** Message from the patient (app channel via `POST /me/messages`, or an external channel adapter). */
  async receivePatientMessage(
    tenantId: string,
    input: Omit<ChatInboundInput, 'channel'> & { channel?: ChatChannel },
  ): Promise<CreatedMessage & { conversation: ChatConversationRow }> {
    const patient = await this.findPatient(tenantId, input.patientId);
    if (!patient) throw Errors.notFound('Paciente não encontrado.');
    if (patient.status === 'disabled') throw new AppError(409, 'PATIENT_DISABLED', 'Este paciente está desativado.');
    const conversation = await this.ensureConversation(tenantId, patient.id);
    const result = await this.createMessage({
      tenantId,
      conversation,
      senderType: 'patient',
      sender: { id: patient.id, name: patient.name, role: 'patient', jobTitle: null, avatarFileId: patient.avatarFileId },
      body: input.body,
      fileIds: input.fileIds ?? [],
      clientId: input.clientId ?? null,
      channel: input.channel ?? 'app',
      externalId: input.externalId ?? null,
    });
    return { ...result, conversation };
  }

  /** Cross-module entry of an external channel (`ChatService.receiveInbound`). */
  async receiveInbound(tenantId: string, input: ChatInboundInput): Promise<ChatInboundResult> {
    if (!(await this.ctx.modules.isEnabled(tenantId, 'chat'))) throw Errors.moduleDisabled();
    const { message, created, conversation } = await this.receivePatientMessage(tenantId, input);
    return { conversationId: conversation.id, messageId: message.id, created };
  }

  /**
   * Staff reply in a conversation. `via: 'app'` keeps it in the app (bell + push) even when the
   * conversation came from an external channel; `auto` (default) follows the conversation channel.
   */
  async sendStaffMessage(
    tenantId: string,
    conversation: ChatConversationRow,
    sender: SenderUser,
    input: { body: string; fileIds?: readonly string[]; clientId?: string | null; via?: 'auto' | 'app' },
  ): Promise<CreatedMessage> {
    const patient = await this.findPatient(tenantId, conversation.patientId);
    if (!patient) throw Errors.notFound('Paciente não encontrado.');
    if (patient.status === 'disabled') throw new AppError(409, 'PATIENT_DISABLED', 'Este paciente está desativado.');
    return this.createMessage({
      tenantId,
      conversation,
      senderType: 'staff',
      sender,
      body: input.body,
      fileIds: input.fileIds ?? [],
      clientId: input.clientId ?? null,
      channel: input.via === 'app' ? 'app' : (conversation.channel as ChatChannel),
    });
  }

  /** Soft-deletes a message by its author (within `windowHours`). Body/attachments are hidden, the row is kept (audit). */
  async deleteMessage(
    tenantId: string,
    conversation: ChatConversationRow,
    messageId: string,
    actor: { id: string; type: 'patient' | 'staff' },
    windowHours: number,
  ): Promise<ChatMessage> {
    const [row] = await this.db
      .select()
      .from(chatMessages)
      .where(and(eq(chatMessages.tenantId, tenantId), eq(chatMessages.conversationId, conversation.id), eq(chatMessages.id, messageId)))
      .limit(1);
    if (!row) throw Errors.notFound('Mensagem não encontrada.');
    if (row.senderType !== actor.type || row.senderId !== actor.id) throw Errors.forbidden('Você só pode apagar mensagens que enviou.');
    if (!row.deletedAt) {
      if (Date.now() - row.createdAt.getTime() > windowHours * 3_600_000) {
        throw new AppError(409, 'DELETE_WINDOW_EXPIRED', `Mensagens só podem ser apagadas até ${windowHours} horas após o envio.`);
      }
      await this.db.transaction(async (tx) => {
        await tx
          .update(chatMessages)
          .set({ deletedAt: new Date(), deletedBy: actor.id })
          .where(and(eq(chatMessages.tenantId, tenantId), eq(chatMessages.id, messageId)));
        await this.refreshInboxFields(tx, tenantId, conversation.id);
      });
    }
    const message = (await this.getMessage(tenantId, messageId))!;
    await this.broadcast(CHAT_SOCKET_EVENTS.messageUpdated, tenantId, conversation.id, conversation.patientId, message);
    return message;
  }

  /** Recomputes preview / last patient & staff message times after a deletion. */
  private async refreshInboxFields(tx: Tx, tenantId: string, conversationId: string): Promise<void> {
    const [latest] = await tx
      .select({ body: chatMessages.body, senderType: chatMessages.senderType, deletedAt: chatMessages.deletedAt, id: chatMessages.id })
      .from(chatMessages)
      .where(and(eq(chatMessages.tenantId, tenantId), eq(chatMessages.conversationId, conversationId)))
      .orderBy(desc(chatMessages.createdAt), desc(chatMessages.id))
      .limit(1);
    let preview: string | null = null;
    if (latest) {
      if (latest.deletedAt) {
        preview = 'Mensagem apagada';
      } else {
        const [{ n } = { n: 0 }] = await tx
          .select({ n: sql<number>`count(*)::int` })
          .from(chatMessageFiles)
          .where(and(eq(chatMessageFiles.tenantId, tenantId), eq(chatMessageFiles.messageId, latest.id)));
        preview = previewOf(latest.body, n, CHAT_PREVIEW_MAX_LENGTH);
      }
    }
    const lastOf = (type: string) =>
      sql`(select max(${chatMessages.createdAt}) from ${chatMessages} where ${chatMessages.tenantId} = ${tenantId} and ${chatMessages.conversationId} = ${conversationId} and ${chatMessages.senderType} = ${type} and ${chatMessages.deletedAt} is null)`;
    await tx
      .update(chatConversations)
      .set({
        lastMessagePreview: preview,
        lastMessageSenderType: latest?.senderType ?? null,
        lastPatientMessageAt: lastOf('patient'),
        lastStaffMessageAt: lastOf('staff'),
      })
      .where(and(eq(chatConversations.tenantId, tenantId), eq(chatConversations.id, conversationId)));
  }

  private async broadcast(event: string, tenantId: string, conversationId: string, patientId: string, message: ChatMessage): Promise<void> {
    const payload: ChatMessageEvent = { conversationId, patientId, message };
    this.ctx.realtime.toUser(tenantId, patientId, event, payload);
    const conversation = await this.summaryById(tenantId, conversationId);
    this.ctx.realtime.toStaff(tenantId, event, { ...payload, ...(conversation ? { conversation } : {}) } satisfies ChatMessageEvent);
  }

  // ------------------------------------------------------------------------------------------
  // Read state
  // ------------------------------------------------------------------------------------------

  /**
   * Marks the conversation as read by one side up to its latest message. Emits `chat:read` when the
   * marker moved and marks the reader's chat notifications of this conversation as read.
   */
  async markRead(tenantId: string, conversation: ChatConversationRow, reader: ChatReader): Promise<{ readAt: Date | null; changed: boolean }> {
    const column = reader.type === 'patient' ? chatConversations.patientLastReadAt : chatConversations.staffLastReadAt;
    const previous = reader.type === 'patient' ? conversation.patientLastReadAt : conversation.staffLastReadAt;
    const latest = sql`(select max(${chatMessages.createdAt}) from ${chatMessages} where ${chatMessages.tenantId} = ${tenantId} and ${chatMessages.conversationId} = ${conversation.id})`;
    const value = sql`greatest(coalesce(${column}, ${NEG_INFINITY}), coalesce(${latest}, ${column}, clock_timestamp()))`;
    const [row] = await this.db
      .update(chatConversations)
      .set(reader.type === 'patient' ? { patientLastReadAt: value } : { staffLastReadAt: value })
      .where(and(eq(chatConversations.tenantId, tenantId), eq(chatConversations.id, conversation.id)))
      .returning({ patientLastReadAt: chatConversations.patientLastReadAt, staffLastReadAt: chatConversations.staffLastReadAt });
    const readAt = (reader.type === 'patient' ? row?.patientLastReadAt : row?.staffLastReadAt) ?? null;
    const changed = !!readAt && (!previous || previous.getTime() !== readAt.getTime());
    if (changed && readAt) {
      const event: ChatReadEvent = {
        conversationId: conversation.id,
        patientId: conversation.patientId,
        reader: reader.type,
        userId: reader.type === 'staff' ? reader.userId : null,
        readAt: readAt.toISOString(),
      };
      this.ctx.realtime.toUser(tenantId, conversation.patientId, CHAT_SOCKET_EVENTS.read, event);
      this.ctx.realtime.toStaff(tenantId, CHAT_SOCKET_EVENTS.read, event);
      if (reader.type === 'staff') {
        // e.g. the whatsapp module marks the patient's messages as read on WhatsApp (blue ticks).
        await this.ctx.events.emit('chat.conversation.read', {
          tenantId,
          conversationId: conversation.id,
          patientId: conversation.patientId,
          readBy: reader.userId,
          at: readAt.toISOString(),
        });
      }
    }
    await this.markChatNotificationsRead(tenantId, reader.userId, conversation.id);
    return { readAt, changed };
  }

  /** Clears the bell for chat notifications of one conversation (the user just read it). */
  private async markChatNotificationsRead(tenantId: string, userId: string, conversationId: string): Promise<void> {
    const updated = await this.db
      .update(notifications)
      .set({ readAt: new Date() })
      .where(
        and(
          eq(notifications.tenantId, tenantId),
          eq(notifications.userId, userId),
          isNull(notifications.readAt),
          inArray(notifications.type, ['chat.message', 'chat.assigned']),
          sql`${notifications.data}->>'conversationId' = ${conversationId}`,
        ),
      )
      .returning({ id: notifications.id });
    if (updated.length === 0) return;
    const [countRow] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(notifications)
      .where(and(eq(notifications.tenantId, tenantId), eq(notifications.userId, userId), isNull(notifications.readAt)));
    const event: NotificationReadEvent = { ids: updated.map((u) => u.id), unreadCount: countRow?.n ?? 0 };
    this.ctx.realtime.toUser(tenantId, userId, NOTIFICATION_READ_SOCKET_EVENT, event);
  }

  async patientUnread(tenantId: string, conversation: Pick<ChatConversationRow, 'id'> | null): Promise<number> {
    if (!conversation) return 0;
    // Compare with the stored (microsecond) marker, not the millisecond JS Date of the row.
    const readMarker = sql`(select ${chatConversations.patientLastReadAt} from ${chatConversations} where ${chatConversations.tenantId} = ${tenantId} and ${chatConversations.id} = ${conversation.id})`;
    const [row] = await this.db
      .select({ n: sql<number>`count(*)::int` })
      .from(chatMessages)
      .where(
        and(
          eq(chatMessages.tenantId, tenantId),
          eq(chatMessages.conversationId, conversation.id),
          ne(chatMessages.senderType, 'patient'),
          isNull(chatMessages.deletedAt),
          sql`${chatMessages.createdAt} > coalesce(${readMarker}, ${NEG_INFINITY})`,
        ),
      );
    return row?.n ?? 0;
  }

  async staffUnread(tenantId: string): Promise<ChatStaffUnreadCount> {
    const [row] = await this.db
      .select({ count: sql<number>`count(*)::int`, conversations: sql<number>`count(distinct ${chatMessages.conversationId})::int` })
      .from(chatMessages)
      .innerJoin(chatConversations, and(eq(chatConversations.id, chatMessages.conversationId), eq(chatConversations.tenantId, tenantId)))
      .where(
        and(
          eq(chatMessages.tenantId, tenantId),
          eq(chatMessages.senderType, 'patient'),
          isNull(chatMessages.deletedAt),
          sql`${chatMessages.createdAt} > coalesce(${chatConversations.staffLastReadAt}, ${NEG_INFINITY})`,
        ),
      );
    return { count: row?.count ?? 0, conversations: row?.conversations ?? 0 };
  }

  async stats(tenantId: string, userId: string): Promise<ChatStats> {
    const rows = await this.db
      .select({
        channel: chatConversations.channel,
        open: sql<number>`count(*) filter (where ${chatConversations.status} = 'open' and ${chatConversations.lastMessageAt} is not null)::int`,
        awaiting: sql<number>`count(*) filter (where ${awaitingSql})::int`,
        mine: sql<number>`count(*) filter (where ${awaitingSql} and ${chatConversations.assignedTo} = ${userId})::int`,
      })
      .from(chatConversations)
      .where(eq(chatConversations.tenantId, tenantId))
      .groupBy(chatConversations.channel);
    const byChannel = Object.fromEntries(CHAT_CHANNELS.map((c) => [c, 0])) as Record<ChatChannel, number>;
    let awaiting = 0;
    let open = 0;
    let mine = 0;
    for (const r of rows) {
      const ch = (CHAT_CHANNELS as readonly string[]).includes(r.channel) ? (r.channel as ChatChannel) : 'app';
      byChannel[ch] += r.awaiting;
      awaiting += r.awaiting;
      open += r.open;
      mine += r.mine;
    }
    const unread = await this.staffUnread(tenantId);
    return { awaitingReply: awaiting, byChannel, unreadConversations: unread.conversations, unreadMessages: unread.count, openConversations: open, mine };
  }

  // ------------------------------------------------------------------------------------------
  // Inbox (staff)
  // ------------------------------------------------------------------------------------------

  private summaryQuery(tenantId: string) {
    const patient = alias(users, 'chat_patient');
    const assignee = alias(users, 'chat_assignee');
    const unread = sql<number>`(select count(*)::int from ${chatMessages} where ${chatMessages.tenantId} = ${tenantId} and ${chatMessages.conversationId} = ${chatConversations.id} and ${chatMessages.senderType} = 'patient' and ${chatMessages.deletedAt} is null and ${chatMessages.createdAt} > coalesce(${chatConversations.staffLastReadAt}, ${NEG_INFINITY}))`;
    const query = this.db
      .select({
        c: chatConversations,
        ts: microsText(chatConversations.lastMessageAt),
        unread,
        patient: {
          id: patient.id,
          name: patient.name,
          email: patient.email,
          phone: patient.phone,
          status: patient.status,
          avatarFileId: patient.avatarFileId,
        },
        assignee: { id: assignee.id, name: assignee.name, jobTitle: assignee.jobTitle, role: assignee.role },
      })
      .from(chatConversations)
      .innerJoin(patient, and(eq(patient.id, chatConversations.patientId), eq(patient.tenantId, tenantId)))
      .leftJoin(assignee, and(eq(assignee.id, chatConversations.assignedTo), eq(assignee.tenantId, tenantId)));
    return { query, patient };
  }

  /** Inbox subtitles from the journey module (only when it is installed and enabled for the tenant). */
  async subtitles(tenantId: string, patientIds: string[]): Promise<Map<string, string>> {
    const out = new Map<string, string>();
    if (patientIds.length === 0) return out;
    const journey = this.ctx.services.get('journey');
    if (!journey || !(await this.ctx.modules.isEnabled(tenantId, 'journey'))) return out;
    try {
      const summaries = await journey.getPatientSummaries(tenantId, [...new Set(patientIds)]);
      for (const [patientId, s] of summaries) out.set(patientId, journeySubtitle(s));
    } catch (err) {
      this.ctx.logger.warn({ err }, 'journey summaries unavailable for chat inbox');
    }
    return out;
  }

  private toSummary(
    row: {
      c: ChatConversationRow;
      unread: number;
      patient: { id: string; name: string; status: string; avatarFileId: string | null };
      assignee: { id: string; name: string; jobTitle: string | null; role: string } | null;
    },
    subtitle: string | null,
  ): ChatConversationSummary {
    const c = row.c;
    return {
      id: c.id,
      patient: { id: row.patient.id, name: row.patient.name, avatarUrl: avatarUrl(row.patient.avatarFileId), status: row.patient.status },
      channel: c.channel as ChatChannel,
      status: c.status as ChatConversationSummary['status'],
      assignedTo: row.assignee ? { id: row.assignee.id, name: row.assignee.name, jobTitle: row.assignee.jobTitle, role: row.assignee.role as Role } : null,
      lastMessageAt: iso(c.lastMessageAt),
      lastMessagePreview: c.lastMessagePreview,
      lastMessageSenderType: (c.lastMessageSenderType as ChatSenderType | null) ?? null,
      unreadCount: Number(row.unread) || 0,
      awaitingReply: isAwaitingReply(c),
      subtitle,
      patientLastReadAt: iso(c.patientLastReadAt),
      staffLastReadAt: iso(c.staffLastReadAt),
      createdAt: c.createdAt.toISOString(),
    };
  }

  async summaryById(tenantId: string, conversationId: string): Promise<ChatConversationSummary | null> {
    const detail = await this.detailById(tenantId, conversationId);
    if (!detail) return null;
    const { email: _email, phone: _phone, ...patient } = detail.patient;
    return { ...detail, patient };
  }

  async detailById(tenantId: string, conversationId: string): Promise<ChatConversationDetail | null> {
    const { query } = this.summaryQuery(tenantId);
    const [row] = await query.where(and(eq(chatConversations.tenantId, tenantId), eq(chatConversations.id, conversationId))).limit(1);
    if (!row) return null;
    const subtitles = await this.subtitles(tenantId, [row.c.patientId]);
    const summary = this.toSummary(row, subtitles.get(row.c.patientId) ?? null);
    return { ...summary, patient: { ...summary.patient, email: row.patient.email, phone: row.patient.phone } };
  }

  async listConversations(
    tenantId: string,
    userId: string,
    query: { filter: ChatConversationFilter; q?: string; status: 'open' | 'closed' | 'all'; cursor?: string; limit: number },
  ): Promise<{ items: ChatConversationSummary[]; nextCursor: string | null }> {
    const cursor = decodeCursor(query.cursor);
    const { query: base, patient } = this.summaryQuery(tenantId);
    const conditions: SQL[] = [eq(chatConversations.tenantId, tenantId), isNotNull(chatConversations.lastMessageAt)];
    if (query.status !== 'all') conditions.push(eq(chatConversations.status, query.status));
    if (query.filter === 'unread') conditions.push(staffUnreadSql);
    if (query.filter === 'awaiting') conditions.push(awaitingSql);
    if (query.filter === 'mine') conditions.push(eq(chatConversations.assignedTo, userId));
    const q = query.q?.trim();
    if (q) {
      const like = `%${escapeLike(q)}%`;
      const digits = q.replace(/\D/g, '');
      const search: SQL[] = [ilike(patient.name, like), ilike(patient.email, like), ilike(chatConversations.lastMessagePreview, like)];
      if (digits.length >= 4) search.push(ilike(patient.phone, `%${digits}%`));
      conditions.push(or(...search)!);
    }
    if (cursor) conditions.push(olderThan(chatConversations.lastMessageAt, chatConversations.id, cursor));
    const rows = await base
      .where(and(...conditions))
      .orderBy(desc(chatConversations.lastMessageAt), desc(chatConversations.id))
      .limit(query.limit + 1);
    const hasMore = rows.length > query.limit;
    const page = hasMore ? rows.slice(0, query.limit) : rows;
    const subtitles = await this.subtitles(tenantId, page.map((r) => r.c.patientId));
    const last = page[page.length - 1];
    return {
      items: page.map((r) => this.toSummary(r, subtitles.get(r.c.patientId) ?? null)),
      nextCursor: hasMore && last ? encodeCursor({ ts: last.ts, id: last.c.id }) : null,
    };
  }

  private async emitConversation(tenantId: string, conversationId: string, change: ChatConversationEvent['change']): Promise<ChatConversationSummary> {
    const summary = (await this.summaryById(tenantId, conversationId))!;
    const event: ChatConversationEvent = { change, conversation: summary };
    this.ctx.realtime.toStaff(tenantId, CHAT_SOCKET_EVENTS.conversation, event);
    return summary;
  }

  /** Forwards the conversation to a staff member (or clears it) and notifies the assignee. */
  async assign(tenantId: string, conversation: ChatConversationRow, assigneeId: string | null, actorId: string): Promise<ChatConversationSummary> {
    if (assigneeId) {
      const assignee = await this.findStaff(tenantId, assigneeId);
      if (!assignee) throw new AppError(400, 'INVALID_ASSIGNEE', 'Escolha um membro ativo da equipe.', [{ path: 'body.userId', message: 'Membro da equipe inválido' }]);
    }
    await this.db
      .update(chatConversations)
      .set({ assignedTo: assigneeId, assignedAt: assigneeId ? new Date() : null })
      .where(and(eq(chatConversations.tenantId, tenantId), eq(chatConversations.id, conversation.id)));
    const summary = await this.emitConversation(tenantId, conversation.id, 'assigned');
    if (assigneeId && assigneeId !== actorId && assigneeId !== conversation.assignedTo) {
      await this.ctx.jobs.send<ChatNotifyJob>(CHAT_JOBS.notify, { tenantId, kind: 'assigned', conversationId: conversation.id, assigneeId, actorId });
    }
    return summary;
  }

  async setStatus(tenantId: string, conversation: ChatConversationRow, status: 'open' | 'closed', actorId: string): Promise<ChatConversationSummary> {
    if (conversation.status !== status) {
      await this.db
        .update(chatConversations)
        .set(status === 'closed' ? { status, closedAt: new Date(), closedBy: actorId } : { status, closedAt: null, closedBy: null })
        .where(and(eq(chatConversations.tenantId, tenantId), eq(chatConversations.id, conversation.id)));
    }
    return this.emitConversation(tenantId, conversation.id, status === 'closed' ? 'closed' : 'reopened');
  }

  // ------------------------------------------------------------------------------------------
  // Patient view
  // ------------------------------------------------------------------------------------------

  async patientConversationDto(tenantId: string, conversation: ChatConversationRow): Promise<ChatPatientConversation> {
    const settings = await this.settings(tenantId);
    const team = await this.team(tenantId, settings);
    return {
      id: conversation.id,
      status: conversation.status as ChatPatientConversation['status'],
      channel: conversation.channel as ChatChannel,
      team,
      whatsappNotice: settings.whatsappNotice,
      allowAttachments: settings.allowAttachments,
      unreadCount: await this.patientUnread(tenantId, conversation),
      patientLastReadAt: iso(conversation.patientLastReadAt),
      staffLastReadAt: iso(conversation.staffLastReadAt),
      lastMessageAt: iso(conversation.lastMessageAt),
      createdAt: conversation.createdAt.toISOString(),
    };
  }

  // ------------------------------------------------------------------------------------------
  // Jobs
  // ------------------------------------------------------------------------------------------

  /** `chat.notify`: bell + push for a new message (staff → patient through the channel adapter; patient → team) or an assignment. */
  async deliverNotifications(job: ChatNotifyJob): Promise<void> {
    const { tenantId } = job;
    if (!(await this.ctx.modules.isEnabled(tenantId, 'chat'))) return;
    if (job.kind === 'assigned') {
      const conversation = await this.findConversation(tenantId, job.conversationId);
      if (!conversation || conversation.assignedTo !== job.assigneeId) return;
      const [patient, actor] = await Promise.all([this.findPatient(tenantId, conversation.patientId), this.findStaff(tenantId, job.actorId)]);
      if (!patient) return;
      await this.ctx.notify.notify({
        tenantId,
        userIds: [job.assigneeId],
        type: 'chat.assigned',
        title: 'Conversa encaminhada para você',
        body: actor ? `${shortName(actor.name)} encaminhou a conversa com ${patient.name}.` : `Conversa com ${patient.name}.`,
        vars: { actor: actor ? shortName(actor.name) : '', patient: patient.name },
        url: `/painel/mensagens/${conversation.id}`,
        tag: `chat-${conversation.id}`,
        data: { conversationId: conversation.id, patientId: patient.id },
      });
      return;
    }

    // Read markers are compared in SQL (microsecond precision): a message the other side already
    // read by the time the job runs (chat open in a browser) does not create a bell/push.
    const [row] = await this.db
      .select({
        m: chatMessages,
        c: chatConversations,
        staffRead: sql<boolean>`coalesce(${chatConversations.staffLastReadAt} >= ${chatMessages.createdAt}, false)`,
        patientRead: sql<boolean>`coalesce(${chatConversations.patientLastReadAt} >= ${chatMessages.createdAt}, false)`,
      })
      .from(chatMessages)
      .innerJoin(chatConversations, and(eq(chatConversations.id, chatMessages.conversationId), eq(chatConversations.tenantId, tenantId)))
      .where(and(eq(chatMessages.tenantId, tenantId), eq(chatMessages.id, job.messageId)))
      .limit(1);
    if (!row || row.m.deletedAt) return;
    const message = await this.getMessage(tenantId, row.m.id);
    const patient = await this.findPatient(tenantId, row.c.patientId);
    if (!message || !patient) return;
    const preview = previewOf(message.body, message.attachments.length, CHAT_PREVIEW_MAX_LENGTH) || 'Nova mensagem';

    if (message.senderType === 'patient') {
      if (row.staffRead) return;
      const settings = await this.settings(tenantId);
      const assignee = row.c.assignedTo ? await this.findStaff(tenantId, row.c.assignedTo) : null;
      await this.ctx.notify.notify({
        tenantId,
        ...(assignee ? { userIds: [assignee.id] } : { roles: settings.notifyRoles }),
        type: 'chat.message',
        title: patient.name,
        body: preview,
        url: `/painel/mensagens/${row.c.id}`,
        tag: `chat-${row.c.id}`,
        data: { conversationId: row.c.id, messageId: message.id, patientId: patient.id },
      });
      return;
    }

    if (patient.status === 'disabled') return;
    const team = await this.team(tenantId);
    const outbound: ChannelOutboundMessage = {
      tenantId,
      conversationId: row.c.id,
      patient: { id: patient.id, name: patient.name, phone: patient.phone, phoneE164: patient.phoneE164 },
      message,
      title: message.senderType === 'staff' ? message.senderLabel : team.name,
      preview,
      readByPatient: row.patientRead,
    };

    // 1. External channel (once per message: a retry of this job finds the recorded status).
    let suppressApp = false;
    if (job.external !== false && row.m.channel !== 'app' && row.m.deliveryStatus === null) {
      const result = await this.sendExternal(row.m.channel, outbound);
      suppressApp = result.suppressAppNotification === true;
      const status = result.status ?? (result.externalId ? 'sent' : null);
      if (status) {
        await this.setDeliveryStatus(tenantId, {
          channel: row.m.channel as ChatChannel,
          messageId: message.id,
          externalId: result.externalId ?? null,
          status,
          reason: result.reason ?? null,
          error: result.error ?? null,
        });
      } else if (result.externalId) {
        await this.db
          .update(chatMessages)
          .set({ externalId: result.externalId })
          .where(and(eq(chatMessages.tenantId, tenantId), eq(chatMessages.id, message.id)));
      }
    }

    // 2. The app, always (bell + push; skipped when the patient already read it). Throws → job retry.
    if (job.app !== false && !suppressApp) await this.channels.app.send(outbound);
  }

  /** Calls the external adapter of `channel`; adapter errors become a `failed` delivery (never thrown). */
  private async sendExternal(channel: string, outbound: ChannelOutboundMessage): Promise<ChannelSendResult> {
    const adapter = this.channels.external(channel);
    if (!adapter) return { status: 'skipped', reason: 'no_adapter' };
    try {
      return await adapter.send(outbound);
    } catch (err) {
      this.ctx.logger.error({ err, channel, messageId: outbound.message.id }, 'chat: external channel adapter failed');
      return { status: 'failed', reason: 'adapter_error', error: { title: 'Falha ao enviar pelo canal externo.' } };
    }
  }

  /** `chat.auto-reply`: out-of-hours system answer, at most once every 12h per conversation. */
  async autoReply(job: ChatAutoReplyJob): Promise<ChatMessage | null> {
    const { tenantId } = job;
    if (!(await this.ctx.modules.isEnabled(tenantId, 'chat'))) return null;
    const settings = await this.settings(tenantId);
    const template = settings.outOfHoursAutoReply;
    if (!template) return null;
    const receivedAt = new Date(job.receivedAt);
    if (Number.isNaN(receivedAt.getTime())) return null;
    const tenant = await this.tenantInfo(tenantId);
    if (isWithinBusinessHours(settings.businessHours, receivedAt, tenant.timezone)) return null;
    const conversation = await this.findConversation(tenantId, job.conversationId);
    if (!conversation) return null;
    if (conversation.lastStaffMessageAt && conversation.lastStaffMessageAt.getTime() >= receivedAt.getTime()) return null;
    const [claimed] = await this.db
      .update(chatConversations)
      .set({ autoReplyAt: new Date() })
      .where(
        and(
          eq(chatConversations.tenantId, tenantId),
          eq(chatConversations.id, conversation.id),
          or(
            isNull(chatConversations.autoReplyAt),
            sql`${chatConversations.autoReplyAt} < now() - make_interval(hours => ${CHAT_AUTO_REPLY_INTERVAL_HOURS})`,
          ),
        ),
      )
      .returning({ id: chatConversations.id });
    if (!claimed) return null;
    const team = await this.team(tenantId, settings, receivedAt);
    const body = template.replaceAll('{horario}', team.hoursLabel || 'horário comercial').replaceAll('{equipe}', team.name);
    const { message } = await this.createMessage({
      tenantId,
      conversation,
      senderType: 'system',
      sender: null,
      body,
      kind: 'auto_reply',
      metadata: { kind: 'auto_reply', replyTo: job.messageId },
      // No bell/push in the app (the patient just wrote), but a patient writing from WhatsApp must
      // get the answer there: deliver through the conversation's external channel only.
      channel: conversation.channel as ChatChannel,
      deliverApp: false,
    });
    return message;
  }

  // ------------------------------------------------------------------------------------------
  // Cross-module contract (ChatService)
  // ------------------------------------------------------------------------------------------

  async postMessage(tenantId: string, input: ChatPostMessageInput): Promise<{ conversationId: string; messageId: string }> {
    if (!(await this.ctx.modules.isEnabled(tenantId, 'chat'))) throw Errors.moduleDisabled();
    const patient = await this.findPatient(tenantId, input.patientId);
    if (!patient) throw Errors.notFound('Paciente não encontrado.');
    if (patient.status === 'disabled') throw new AppError(409, 'PATIENT_DISABLED', 'Este paciente está desativado.');
    let sender: SenderUser | null = null;
    if (input.senderType === 'staff') {
      sender = input.senderId ? await this.findStaff(tenantId, input.senderId) : null;
      if (!sender || !isStaffRole(sender.role)) throw Errors.validation('Remetente inválido: informe um membro ativo da equipe.');
    } else if (input.senderType !== 'system') {
      throw Errors.validation('Tipo de remetente inválido.');
    }
    const conversation = await this.ensureConversation(tenantId, patient.id);
    const notify = input.notify !== false;
    const external = input.external ?? notify;
    const { message } = await this.createMessage({
      tenantId,
      conversation,
      senderType: input.senderType,
      sender,
      body: input.body,
      // A message that does not go out through the external channel is an app message.
      channel: external ? (conversation.channel as ChatChannel) : 'app',
      deliverApp: notify,
      deliverExternal: external,
      readByPatient: input.readByPatient === true,
    });
    return { conversationId: conversation.id, messageId: message.id };
  }

  registerChannel(adapter: ChannelAdapter): void {
    this.channels.register(adapter);
  }

  async setDeliveryStatus(tenantId: string, input: ChatDeliveryStatusInput): Promise<ChatDeliveryStatusResult | null> {
    if (input.channel === 'app' || !(CHAT_CHANNELS as readonly string[]).includes(input.channel)) {
      throw Errors.validation('Canal de entrega inválido.');
    }
    if (!(input.status in DELIVERY_STATUS_RANK)) throw Errors.validation('Status de entrega inválido.');
    const messageId = input.messageId ?? null;
    const externalId = input.externalId ? String(input.externalId).slice(0, 256) : null;
    if (!messageId && !externalId) throw Errors.validation('Informe a mensagem (messageId ou externalId).');
    const at = input.at ? new Date(input.at) : new Date();
    const when = Number.isNaN(at.getTime()) ? new Date() : at;

    const target = messageId
      ? and(eq(chatMessages.tenantId, tenantId), eq(chatMessages.id, messageId))
      : and(eq(chatMessages.tenantId, tenantId), eq(chatMessages.channel, input.channel), eq(chatMessages.externalId, externalId!));
    const [current] = await this.db
      .select({ id: chatMessages.id, conversationId: chatMessages.conversationId, senderType: chatMessages.senderType, status: chatMessages.deliveryStatus })
      .from(chatMessages)
      .where(target!)
      .limit(1);
    if (!current || current.senderType === 'patient') return null;

    const patch: PgUpdateSetSource<typeof chatMessages> = {
      deliveryStatus: input.status,
      deliveryUpdatedAt: when,
      deliveryError: deliveryErrorRecord(input.reason, input.error),
      channel: input.channel,
    };
    if (messageId && externalId) patch.externalId = externalId;
    let updated: { id: string }[];
    try {
      updated = await this.db
        .update(chatMessages)
        .set(patch)
        .where(and(eq(chatMessages.tenantId, tenantId), eq(chatMessages.id, current.id), sql`${deliveryRankSql(chatMessages.deliveryStatus)} < ${DELIVERY_STATUS_RANK[input.status]}`))
        .returning({ id: chatMessages.id });
    } catch (err) {
      if (isUniqueViolation(err)) throw new AppError(409, 'EXTERNAL_ID_IN_USE', 'Este identificador externo já pertence a outra mensagem.');
      throw err;
    }
    if (updated.length === 0) {
      return { messageId: current.id, conversationId: current.conversationId, status: (current.status ?? input.status) as ChatDeliveryStatus, changed: false };
    }
    const message = await this.getMessage(tenantId, current.id);
    const conversation = await this.findConversation(tenantId, current.conversationId);
    if (message && conversation) {
      await this.broadcast(CHAT_SOCKET_EVENTS.messageUpdated, tenantId, conversation.id, conversation.patientId, message);
    }
    return { messageId: current.id, conversationId: current.conversationId, status: input.status, changed: true };
  }

  async getUnreadForPatient(tenantId: string, patientId: string): Promise<number> {
    return this.patientUnread(tenantId, await this.findConversationByPatient(tenantId, patientId));
  }

  async getConversationIdForPatient(tenantId: string, patientId: string): Promise<string | null> {
    return (await this.findConversationByPatient(tenantId, patientId))?.id ?? null;
  }
}
