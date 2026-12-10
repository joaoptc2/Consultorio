/**
 * Endpoints and TanStack Query keys of the chat module. Every key starts with `'chat'` (core rule:
 * module queries are namespaced and purged on logout/user switch).
 */
import type { ChatConversationFilter } from '@jornada/shared';
import { moduleApi } from '@/core/api';

const enc = encodeURIComponent;

export const chatPaths = {
  // patient
  meConversation: moduleApi('chat', '/me/conversation'),
  meMessages: moduleApi('chat', '/me/messages'),
  meMessage: (messageId: string) => moduleApi('chat', `/me/messages/${enc(messageId)}`),
  meRead: moduleApi('chat', '/me/read'),
  meUnread: moduleApi('chat', '/me/unread-count'),
  // staff
  conversations: moduleApi('chat', '/conversations'),
  conversation: (id: string) => moduleApi('chat', `/conversations/${enc(id)}`),
  messages: (id: string) => moduleApi('chat', `/conversations/${enc(id)}/messages`),
  message: (id: string, messageId: string) => moduleApi('chat', `/conversations/${enc(id)}/messages/${enc(messageId)}`),
  read: (id: string) => moduleApi('chat', `/conversations/${enc(id)}/read`),
  assign: (id: string) => moduleApi('chat', `/conversations/${enc(id)}/assign`),
  close: (id: string) => moduleApi('chat', `/conversations/${enc(id)}/close`),
  reopen: (id: string) => moduleApi('chat', `/conversations/${enc(id)}/reopen`),
  byPatient: (patientId: string) => moduleApi('chat', `/patients/${enc(patientId)}/conversation`),
  staffUnread: moduleApi('chat', '/unread-count'),
  stats: moduleApi('chat', '/stats'),
  quickReplies: moduleApi('chat', '/quick-replies'),
  quickReply: (id: string) => moduleApi('chat', `/quick-replies/${enc(id)}`),
  quickRepliesOrder: moduleApi('chat', '/quick-replies/order'),
} as const;

/** Inbox list filter as used by the UI (`closed` = status closed, any filter). */
export type InboxFilter = ChatConversationFilter | 'closed';

export interface InboxListParams {
  filter: InboxFilter;
  q: string;
}

export const chatKeys = {
  all: ['chat'] as const,
  // patient
  patient: ['chat', 'patient'] as const,
  patientConversation: ['chat', 'patient', 'conversation'] as const,
  patientMessages: ['chat', 'patient', 'messages'] as const,
  patientUnread: ['chat', 'patient', 'unread'] as const,
  // staff
  staff: ['chat', 'staff'] as const,
  conversations: ['chat', 'staff', 'conversations'] as const,
  conversationList: (params: InboxListParams) => ['chat', 'staff', 'conversations', params] as const,
  conversation: (id: string) => ['chat', 'staff', 'conversation', id] as const,
  conversationDetails: ['chat', 'staff', 'conversation'] as const,
  messages: (id: string) => ['chat', 'staff', 'messages', id] as const,
  byPatient: (patientId: string) => ['chat', 'staff', 'byPatient', patientId] as const,
  staffUnread: ['chat', 'staff', 'unread'] as const,
  stats: ['chat', 'staff', 'stats'] as const,
  team: ['chat', 'staff', 'team'] as const,
  quickReplies: ['chat', 'quickReplies'] as const,
  adminSettings: ['chat', 'adminSettings'] as const,
};

/** Query string of `GET /conversations` for a UI filter. */
export function conversationListQuery(params: InboxListParams, cursor: string | null) {
  const closed = params.filter === 'closed';
  return {
    filter: closed ? 'all' : params.filter,
    status: closed ? 'closed' : 'open',
    q: params.q.trim() || undefined,
    cursor: cursor ?? undefined,
    limit: 30,
  };
}

/** Patient app route of the chat (also the `url` of chat notifications). */
export const PATIENT_CHAT_PATH = '/mensagens';
/** Staff inbox routes. */
export const STAFF_INBOX_PATH = '/painel/mensagens';
export const staffConversationPath = (id: string) => `${STAFF_INBOX_PATH}/${enc(id)}`;
export const staffPatientConversationPath = (patientId: string) => `${STAFF_INBOX_PATH}/paciente/${enc(patientId)}`;
