/**
 * Query-cache synchronisation shared by REST mutations and socket events, so every screen (inbox
 * list, open thread, patient tab, badges) stays consistent without refetching.
 */
import type { ChatConversationDetail, ChatConversationSummary, ChatMessage } from '@jornada/shared';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { type InboxListParams, chatKeys } from '../api';
import { type ConversationsData, type MessagesData, patchConversation, upsertConversation, upsertMessage } from '../lib/messages';

/** Inserts/replaces a message in a thread cache (no-op when that thread was never loaded). */
export function putMessage(queryClient: QueryClient, messagesKey: QueryKey, message: ChatMessage): void {
  queryClient.setQueryData<MessagesData>(messagesKey, (data) => upsertMessage(data, message));
}

function isListKey(key: QueryKey): key is readonly ['chat', 'staff', 'conversations', InboxListParams] {
  const params = key[3] as Partial<InboxListParams> | undefined;
  return key.length === 4 && typeof params === 'object' && params !== null && typeof params.filter === 'string';
}

/** Merges summary fields into a detail (keeps the patient's e-mail/phone). */
function mergeDetail(detail: ChatConversationDetail | undefined, summary: ChatConversationSummary): ChatConversationDetail | undefined {
  if (!detail) return detail;
  return { ...detail, ...summary, patient: { ...detail.patient, ...summary.patient } };
}

/** Applies an updated inbox row everywhere: every cached list (re-filtered/re-sorted) + details. */
export function putSummary(queryClient: QueryClient, summary: ChatConversationSummary, userId: string | null): void {
  for (const [key] of queryClient.getQueriesData<ConversationsData>({ queryKey: chatKeys.conversations })) {
    if (!isListKey(key)) continue;
    if (key[3].q.trim()) {
      // The server also searches e-mail and message text: let it decide whether the row matches.
      void queryClient.invalidateQueries({ queryKey: key, exact: true });
      continue;
    }
    queryClient.setQueryData<ConversationsData>(key, (data) => upsertConversation(data, summary, key[3], userId));
  }
  queryClient.setQueryData<ChatConversationDetail>(chatKeys.conversation(summary.id), (d) => mergeDetail(d, summary));
  queryClient.setQueryData<ChatConversationDetail>(chatKeys.byPatient(summary.patient.id), (d) => mergeDetail(d, summary));
}

/** Patches a conversation in lists and details without reordering (read state…). */
export function patchSummary(
  queryClient: QueryClient,
  conversationId: string,
  patch: (summary: ChatConversationSummary) => ChatConversationSummary,
): void {
  queryClient.setQueriesData<ConversationsData>({ queryKey: chatKeys.conversations }, (data) => patchConversation(data, conversationId, patch));
  const apply = (d: ChatConversationDetail | undefined) => (d ? ({ ...d, ...patch(d) } as ChatConversationDetail) : d);
  queryClient.setQueryData<ChatConversationDetail>(chatKeys.conversation(conversationId), apply);
  for (const [key, detail] of queryClient.getQueriesData<ChatConversationDetail>({ queryKey: ['chat', 'staff', 'byPatient'] })) {
    if (detail?.id === conversationId) queryClient.setQueryData<ChatConversationDetail>(key, apply);
  }
}

/** Refreshes the staff counters (nav badge, KPI). */
export function invalidateStaffCounters(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: chatKeys.staffUnread });
  void queryClient.invalidateQueries({ queryKey: chatKeys.stats });
}
