/**
 * DTOs of the "chat" module shared by API and web (owned by the chat module).
 *
 * Every name is prefixed with `Chat`/`CHAT_` because all module DTOs are re-exported from the
 * package root. Dates are ISO-8601 strings (UTC). Routes live under `/api/m/chat` (see
 * docs/MODULES.md → Módulo chat).
 */
import { z } from 'zod';
import { RoleSchema, StaffRoleSchema } from '../roles.js';
import { IsoDateTime } from './common.js';

// ---------------------------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------------------------

/** Channels a conversation/message can travel on. Only `app` has an adapter today. */
export const CHAT_CHANNELS = ['app', 'whatsapp'] as const;
export const ChatChannelSchema = z.enum(CHAT_CHANNELS);
export type ChatChannel = z.infer<typeof ChatChannelSchema>;

export const CHAT_SENDER_TYPES = ['patient', 'staff', 'system'] as const;
export const ChatSenderTypeSchema = z.enum(CHAT_SENDER_TYPES);
export type ChatSenderType = z.infer<typeof ChatSenderTypeSchema>;

export const CHAT_CONVERSATION_STATUSES = ['open', 'closed'] as const;
export const ChatConversationStatusSchema = z.enum(CHAT_CONVERSATION_STATUSES);
export type ChatConversationStatus = z.infer<typeof ChatConversationStatusSchema>;

/** `message` = typed by a person or posted by another module; `auto_reply` = out-of-hours answer. */
export const CHAT_MESSAGE_KINDS = ['message', 'auto_reply'] as const;
export const ChatMessageKindSchema = z.enum(CHAT_MESSAGE_KINDS);
export type ChatMessageKind = z.infer<typeof ChatMessageKindSchema>;

/** Inbox filters of `GET /conversations`. */
export const CHAT_CONVERSATION_FILTERS = ['all', 'unread', 'awaiting', 'mine'] as const;
export const ChatConversationFilterSchema = z.enum(CHAT_CONVERSATION_FILTERS);
export type ChatConversationFilter = z.infer<typeof ChatConversationFilterSchema>;

export const CHAT_MESSAGE_MAX_LENGTH = 4000;
export const CHAT_MAX_ATTACHMENTS = 10;
/** `purpose` to use in `POST /api/files` for chat attachments. */
export const CHAT_ATTACHMENT_PURPOSE = 'chat.attachment';
/** The out-of-hours auto reply is sent at most once per conversation in this window. */
export const CHAT_AUTO_REPLY_INTERVAL_HOURS = 12;
/** Max characters of `lastMessagePreview`. */
export const CHAT_PREVIEW_MAX_LENGTH = 140;
/** Authors may delete (soft) their own messages up to this many hours after sending. */
export const CHAT_DELETE_WINDOW_HOURS = 24;

/** Socket.IO events of the module (server → client unless noted). */
export const CHAT_SOCKET_EVENTS = {
  /** New message. Payload `ChatMessageEvent` (staff room gets `conversation` too). */
  message: 'chat:message',
  /** A message changed (soft delete). Payload `ChatMessageEvent`. */
  messageUpdated: 'chat:message:updated',
  /** A side read the conversation. Payload `ChatReadEvent`. */
  read: 'chat:read',
  /** Typing indicator. Server → client `ChatTypingEvent`; client → server `ChatTypingClientPayload`. */
  typing: 'chat:typing',
  /** Staff only: assignment/status/metadata of a conversation changed. Payload `ChatConversationEvent`. */
  conversation: 'chat:conversation',
} as const;

// ---------------------------------------------------------------------------------------------
// Settings (`settingsSchema` of the module; clinic admins edit them via PUT /api/admin/modules/chat/settings)
// ---------------------------------------------------------------------------------------------

/** Week days in `Date.getDay()` order (0 = Sunday). */
export const CHAT_WEEKDAYS = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] as const;
export type ChatWeekday = (typeof CHAT_WEEKDAYS)[number];

export const ChatTimeOfDaySchema = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Horário inválido (HH:MM)');

/** One opening interval of a day, e.g. `{ start: '08:00', end: '12:00' }` (end exclusive). */
export const ChatBusinessIntervalSchema = z
  .object({ start: ChatTimeOfDaySchema, end: ChatTimeOfDaySchema })
  .refine((i) => i.start < i.end, { message: 'O fim deve ser depois do início', path: ['end'] });
export type ChatBusinessInterval = z.infer<typeof ChatBusinessIntervalSchema>;

const dayIntervals = (fallback: ChatBusinessInterval[]) => z.array(ChatBusinessIntervalSchema).max(4).default(fallback);
const WORKDAY: ChatBusinessInterval[] = [{ start: '08:00', end: '18:00' }];

/** Opening hours per week day (tenant time zone). An empty list = closed that day. */
export const ChatBusinessHoursSchema = z.object({
  sun: dayIntervals([]),
  mon: dayIntervals(WORKDAY),
  tue: dayIntervals(WORKDAY),
  wed: dayIntervals(WORKDAY),
  thu: dayIntervals(WORKDAY),
  fri: dayIntervals(WORKDAY),
  sat: dayIntervals([]),
});
export type ChatBusinessHours = z.infer<typeof ChatBusinessHoursSchema>;

export const CHAT_DEFAULT_BUSINESS_HOURS: ChatBusinessHours = {
  sun: [],
  mon: WORKDAY,
  tue: WORKDAY,
  wed: WORKDAY,
  thu: WORKDAY,
  fri: WORKDAY,
  sat: [],
};

/** Placeholders accepted in `outOfHoursAutoReply`: `{horario}` (hours label) and `{equipe}` (team name). */
export const CHAT_DEFAULT_AUTO_REPLY =
  'Olá! Recebemos sua mensagem fora do nosso horário de atendimento ({horario}). Responderemos assim que possível. Em caso de urgência, procure o pronto-socorro mais próximo.';

/** Text setting where an empty string means "off" (null). */
const nullableText = (max: number) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? null : v), z.string().trim().max(max).nullable());

export const ChatSettingsSchema = z.object({
  /** Name shown to the patient (“Equipe Fadel”). Empty = “Equipe {clinic name}”. */
  teamName: z.string().trim().max(60).default(''),
  /** Initials in the patient header avatar (“FC”). Empty = derived from the clinic name (“Fadel Clinic” → “FC”). */
  teamInitials: z.string().trim().max(3).default(''),
  /** Hours text in the patient header (“Seg a sex, 8h às 18h”). Empty = generated from `businessHours`. */
  businessHoursLabel: z.string().trim().max(80).default(''),
  businessHours: ChatBusinessHoursSchema.default(CHAT_DEFAULT_BUSINESS_HOURS),
  /** System message sent out of business hours (once every 12h per conversation). Null = off. */
  outOfHoursAutoReply: nullableText(1000).default(CHAT_DEFAULT_AUTO_REPLY),
  /** Banner on the patient screen (“Os avisos também chegam no seu WhatsApp.”). Null = hidden. */
  whatsappNotice: nullableText(200).default(null),
  /** Patients and staff may attach images/PDF to messages. */
  allowAttachments: z.boolean().default(true),
  /** Roles notified (in-app + push) about patient messages when the conversation has no assignee. */
  notifyRoles: z.array(StaffRoleSchema).max(3).default(['admin', 'staff']),
});
export type ChatSettings = z.infer<typeof ChatSettingsSchema>;
export type ChatSettingsInput = z.input<typeof ChatSettingsSchema>;

/** Keys the clinic admin may edit (everything — the platform can edit them too). */
export const CHAT_CLINIC_EDITABLE_SETTINGS = [
  'teamName',
  'teamInitials',
  'businessHoursLabel',
  'businessHours',
  'outOfHoursAutoReply',
  'whatsappNotice',
  'allowAttachments',
  'notifyRoles',
] as const satisfies readonly (keyof ChatSettings)[];

/** Public settings (bootstrap `modules[].settings` for `chat`). */
export const ChatPublicSettingsSchema = z.object({
  /** Raw setting — may be '' (the web falls back to “Equipe {clinic}”). Prefer `GET /me/conversation` → `team`. */
  teamName: z.string(),
  teamInitials: z.string(),
  /** Resolved (generated from `businessHours` when the setting is empty). */
  businessHoursLabel: z.string(),
  whatsappNotice: z.string().nullable(),
  allowAttachments: z.boolean(),
});
export type ChatPublicSettings = z.infer<typeof ChatPublicSettingsSchema>;

// ---------------------------------------------------------------------------------------------
// Messages
// ---------------------------------------------------------------------------------------------

export const ChatSenderSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  role: RoleSchema,
  jobTitle: z.string().nullable(),
  avatarUrl: z.string().nullable(),
});
export type ChatSender = z.infer<typeof ChatSenderSchema>;

export const ChatAttachmentSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  mime: z.string(),
  size: z.number().int(),
  /** Authenticated URL (`/api/files/:id`) — usable in <img>/<a> directly. */
  url: z.string(),
});
export type ChatAttachment = z.infer<typeof ChatAttachmentSchema>;

/**
 * Delivery of a message through an external channel (WhatsApp), reported by the channel adapter.
 * `queued` → `sent` → `delivered` → `read` (only advances); `failed` is terminal; `skipped` = not
 * sent through the external channel (e.g. outside the 24h window) — the message is still in the app.
 */
export const CHAT_DELIVERY_STATUSES = ['queued', 'sent', 'delivered', 'read', 'failed', 'skipped'] as const;
export const ChatDeliveryStatusSchema = z.enum(CHAT_DELIVERY_STATUSES);
export type ChatDeliveryStatus = z.infer<typeof ChatDeliveryStatusSchema>;

export const ChatDeliveryErrorSchema = z.object({
  /** Provider error code (e.g. WhatsApp `131047`), as text. */
  code: z.string().nullable(),
  title: z.string().nullable(),
  detail: z.string().nullable(),
});
export type ChatDeliveryError = z.infer<typeof ChatDeliveryErrorSchema>;

export const ChatMessageDeliverySchema = z.object({
  status: ChatDeliveryStatusSchema,
  updatedAt: IsoDateTime,
  /** Why it was skipped/failed (`window_closed`, `not_connected`, `no_adapter`, `adapter_error`…), when known. */
  reason: z.string().nullable(),
  error: ChatDeliveryErrorSchema.nullable(),
});
export type ChatMessageDelivery = z.infer<typeof ChatMessageDeliverySchema>;

export const ChatMessageSchema = z.object({
  id: z.uuid(),
  conversationId: z.uuid(),
  senderType: ChatSenderTypeSchema,
  /** Author (null for system messages or a removed user). */
  sender: ChatSenderSchema.nullable(),
  /**
   * Label for the patient UI: staff → “Ana · Atendimento” (first name · job title) or the full name
   * for doctors (“Dr. Samir Fádels”); patient → first name; system → team name.
   */
  senderLabel: z.string(),
  /** Short name for staff UIs (“Ana”, “Dr. Samir”, “Mariana”); system → team name. */
  senderShortName: z.string(),
  /** Plain text (render as text, linkify URLs). Empty string when deleted. */
  body: z.string(),
  kind: ChatMessageKindSchema,
  channel: ChatChannelSchema,
  attachments: z.array(ChatAttachmentSchema),
  /** Echo of the client-generated id sent with the message (optimistic UI / retries). */
  clientId: z.string().nullable(),
  createdAt: IsoDateTime,
  deletedAt: IsoDateTime.nullable(),
  /**
   * External-channel delivery (`channel` ≠ `app`): ticks in the staff UI. Null when the message did
   * not go through an external channel (always set by the API; optional for older clients/fixtures).
   */
  delivery: ChatMessageDeliverySchema.nullable().optional(),
});
export type ChatMessage = z.infer<typeof ChatMessageSchema>;

/** `?before=<nextCursor>&limit=` — newest page first; items inside a page are oldest → newest. */
export const ChatMessagesQuerySchema = z.object({
  before: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type ChatMessagesQuery = z.input<typeof ChatMessagesQuerySchema>;

export const ChatMessagePageSchema = z.object({
  /** Chronological (oldest first). Prepend older pages when scrolling up. */
  items: z.array(ChatMessageSchema),
  /** Pass as `before` to load older messages; null when there is nothing older. */
  nextCursor: z.string().nullable(),
});
export type ChatMessagePage = z.infer<typeof ChatMessagePageSchema>;

/** `POST /me/messages` and `POST /conversations/:id/messages`. Text, attachments or both. */
export const ChatSendMessageBodySchema = z
  .object({
    body: z.string().max(CHAT_MESSAGE_MAX_LENGTH + 200).default(''),
    /** Files uploaded with `POST /api/files` (purpose `chat.attachment`, same patient). */
    fileIds: z.array(z.uuid()).max(CHAT_MAX_ATTACHMENTS).default([]),
    /** Client-generated id (letters, digits, `-`/`_`): resending the same id returns the same message. */
    clientId: z
      .string()
      .min(1)
      .max(64)
      .regex(/^[A-Za-z0-9_-]+$/, 'Identificador inválido')
      .optional(),
    /**
     * Staff only: `auto` (default) delivers through the conversation channel (WhatsApp included);
     * `app` keeps the reply in the app (bell + push only), even in a WhatsApp conversation.
     * Ignored for patient messages.
     */
    via: z.enum(['auto', 'app']).default('auto'),
  })
  .superRefine((v, ctx) => {
    const text = v.body.trim();
    if (text.length > CHAT_MESSAGE_MAX_LENGTH) {
      ctx.addIssue({ code: 'custom', path: ['body'], message: `A mensagem pode ter no máximo ${CHAT_MESSAGE_MAX_LENGTH} caracteres` });
    }
    if (text.length === 0 && v.fileIds.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['body'], message: 'Escreva uma mensagem ou anexe um arquivo' });
    }
    if (new Set(v.fileIds).size !== v.fileIds.length) {
      ctx.addIssue({ code: 'custom', path: ['fileIds'], message: 'Arquivo repetido' });
    }
  });
export type ChatSendMessageBody = z.input<typeof ChatSendMessageBodySchema>;

export const ChatReadResponseSchema = z.object({
  ok: z.literal(true),
  readAt: IsoDateTime,
  unreadCount: z.number().int(),
});
export type ChatReadResponse = z.infer<typeof ChatReadResponseSchema>;

// ---------------------------------------------------------------------------------------------
// Patient
// ---------------------------------------------------------------------------------------------

export const ChatTeamSchema = z.object({
  /** “Equipe Fadel” */
  name: z.string(),
  /** “FC” */
  initials: z.string(),
  /** “Seg a sex, 8h às 18h” */
  hoursLabel: z.string(),
  /** Whether now is inside the business hours (tenant time zone). */
  isOpenNow: z.boolean(),
});
export type ChatTeam = z.infer<typeof ChatTeamSchema>;

/** `GET /me/conversation` (created on first access). */
export const ChatPatientConversationSchema = z.object({
  id: z.uuid(),
  status: ChatConversationStatusSchema,
  channel: ChatChannelSchema,
  team: ChatTeamSchema,
  whatsappNotice: z.string().nullable(),
  allowAttachments: z.boolean(),
  /** Staff/system messages after `patientLastReadAt`. */
  unreadCount: z.number().int(),
  patientLastReadAt: IsoDateTime.nullable(),
  /** Read receipt: the team read everything up to this instant. */
  staffLastReadAt: IsoDateTime.nullable(),
  lastMessageAt: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
});
export type ChatPatientConversation = z.infer<typeof ChatPatientConversationSchema>;

export const ChatUnreadCountSchema = z.object({ count: z.number().int() });
export type ChatUnreadCount = z.infer<typeof ChatUnreadCountSchema>;

// ---------------------------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------------------------

export const ChatPatientRefSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  avatarUrl: z.string().nullable(),
  /** `invited` | `active` | `disabled` */
  status: z.string(),
});
export type ChatPatientRef = z.infer<typeof ChatPatientRefSchema>;

export const ChatStaffRefSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  jobTitle: z.string().nullable(),
  role: RoleSchema,
});
export type ChatStaffRef = z.infer<typeof ChatStaffRefSchema>;

export const ChatConversationSummarySchema = z.object({
  id: z.uuid(),
  patient: ChatPatientRefSchema,
  channel: ChatChannelSchema,
  status: ChatConversationStatusSchema,
  /** “Encaminhar ao médico” target. */
  assignedTo: ChatStaffRefSchema.nullable(),
  lastMessageAt: IsoDateTime.nullable(),
  lastMessagePreview: z.string().nullable(),
  lastMessageSenderType: ChatSenderTypeSchema.nullable(),
  /** Patient messages after `staffLastReadAt` (read state shared by the team). */
  unreadCount: z.number().int(),
  /** Open and the patient wrote after the last staff message (auto replies do not count). */
  awaitingReply: z.boolean(),
  /** From the journey module when enabled: “Mastopexia com prótese · Dr. Samir”. */
  subtitle: z.string().nullable(),
  patientLastReadAt: IsoDateTime.nullable(),
  staffLastReadAt: IsoDateTime.nullable(),
  createdAt: IsoDateTime,
});
export type ChatConversationSummary = z.infer<typeof ChatConversationSummarySchema>;

export const ChatConversationDetailSchema = ChatConversationSummarySchema.extend({
  patient: ChatPatientRefSchema.extend({ email: z.string(), phone: z.string().nullable() }),
});
export type ChatConversationDetail = z.infer<typeof ChatConversationDetailSchema>;

/**
 * `GET /conversations?filter=&q=&status=&cursor=&limit=` — newest activity first. Conversations
 * without messages are not listed. `status` defaults to `open`.
 */
export const ChatConversationListQuerySchema = z.object({
  filter: ChatConversationFilterSchema.default('all'),
  q: z.string().trim().max(100).optional(),
  status: z.enum(['open', 'closed', 'all']).default('open'),
  cursor: z.string().max(200).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(30),
});
export type ChatConversationListQuery = z.input<typeof ChatConversationListQuerySchema>;

export const ChatConversationListResponseSchema = z.object({
  items: z.array(ChatConversationSummarySchema),
  nextCursor: z.string().nullable(),
});
export type ChatConversationListResponse = z.infer<typeof ChatConversationListResponseSchema>;

/** `POST /conversations/:id/assign` — a staff member of the clinic, or null to unassign. */
export const ChatAssignBodySchema = z.object({ userId: z.uuid().nullable() });
export type ChatAssignBody = z.infer<typeof ChatAssignBodySchema>;

/** `GET /unread-count` (staff): unread patient messages and conversations with any. */
export const ChatStaffUnreadCountSchema = z.object({
  count: z.number().int(),
  conversations: z.number().int(),
});
export type ChatStaffUnreadCount = z.infer<typeof ChatStaffUnreadCountSchema>;

/** `GET /stats` — KPI “Mensagens sem resposta” = `awaitingReply` (“3 pelo app · 2 pelo WhatsApp” = `byChannel`). */
export const ChatStatsSchema = z.object({
  awaitingReply: z.number().int(),
  /** Awaiting conversations per channel (every channel key present, zero included). */
  byChannel: z.record(ChatChannelSchema, z.number().int()),
  unreadConversations: z.number().int(),
  unreadMessages: z.number().int(),
  openConversations: z.number().int(),
  /** Awaiting conversations assigned to the caller. */
  mine: z.number().int(),
});
export type ChatStats = z.infer<typeof ChatStatsSchema>;

// ---------------------------------------------------------------------------------------------
// Quick replies
// ---------------------------------------------------------------------------------------------

export const ChatQuickReplySchema = z.object({
  id: z.uuid(),
  title: z.string(),
  body: z.string(),
  order: z.number().int(),
  createdAt: IsoDateTime,
  updatedAt: IsoDateTime,
});
export type ChatQuickReply = z.infer<typeof ChatQuickReplySchema>;

export const ChatQuickReplyListSchema = z.object({ items: z.array(ChatQuickReplySchema) });
export type ChatQuickReplyList = z.infer<typeof ChatQuickReplyListSchema>;

export const ChatQuickReplyCreateBodySchema = z.object({
  title: z.string().trim().min(1, 'Informe o título').max(60),
  body: z.string().trim().min(1, 'Informe o texto').max(CHAT_MESSAGE_MAX_LENGTH),
});
export type ChatQuickReplyCreateBody = z.infer<typeof ChatQuickReplyCreateBodySchema>;

export const ChatQuickReplyUpdateBodySchema = ChatQuickReplyCreateBodySchema.partial().refine(
  (v) => v.title !== undefined || v.body !== undefined,
  { message: 'Nada para alterar' },
);
export type ChatQuickReplyUpdateBody = z.infer<typeof ChatQuickReplyUpdateBodySchema>;

/** `PUT /quick-replies/order` — every quick reply id of the clinic, in the new order. */
export const ChatQuickReplyReorderBodySchema = z.object({ ids: z.array(z.uuid()).max(200) });
export type ChatQuickReplyReorderBody = z.infer<typeof ChatQuickReplyReorderBodySchema>;

// ---------------------------------------------------------------------------------------------
// Socket payloads
// ---------------------------------------------------------------------------------------------

export interface ChatMessageEvent {
  conversationId: string;
  patientId: string;
  message: ChatMessage;
  /** Staff room only: the updated inbox row. */
  conversation?: ChatConversationSummary;
}

export interface ChatReadEvent {
  conversationId: string;
  patientId: string;
  reader: 'patient' | 'staff';
  /** Staff member who read (null when the patient read). */
  userId: string | null;
  readAt: string;
}

/** Server → client. To the patient `name` is null (show the team name). */
export interface ChatTypingEvent {
  conversationId: string;
  from: 'patient' | 'staff';
  userId: string | null;
  name: string | null;
  typing: boolean;
}

/** Client → server (`emitSocket('chat:typing', ...)`). Patients omit `conversationId`. */
export const ChatTypingClientPayloadSchema = z.object({
  conversationId: z.uuid().optional(),
  typing: z.boolean(),
});
export type ChatTypingClientPayload = z.infer<typeof ChatTypingClientPayloadSchema>;

export interface ChatConversationEvent {
  change: 'assigned' | 'closed' | 'reopened' | 'read';
  conversation: ChatConversationSummary;
}
