/**
 * TanStack Query hooks of the chat module (keys in `../api.ts`, all prefixed `['chat', ...]`).
 */
import type {
  ChatConversationDetail,
  ChatConversationListResponse,
  ChatConversationSummary,
  ChatMessage,
  ChatMessagePage,
  ChatPatientConversation,
  ChatQuickReply,
  ChatQuickReplyList,
  ChatReadResponse,
  ChatStaffUnreadCount,
  ChatStats,
  ChatUnreadCount,
  ClinicModuleDto,
  ClinicModuleListResponse,
  StaffListResponse,
} from '@jornada/shared';
import { type QueryKey, useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, endpoints } from '@/core/api';
import { useAuth } from '@/core/auth';
import { type InboxListParams, chatKeys, chatPaths, conversationListQuery } from '../api';
import type { ConversationsData, MessagesData, Viewer } from '../lib/messages';
import { invalidateStaffCounters, patchSummary, putMessage, putSummary } from './cache';

const MESSAGES_PAGE_SIZE = 30;

// ------------------------------------------------------------------------------------ thread source

/** Everything a thread needs to load, send, read and delete messages (patient or staff side). */
export interface ThreadSource {
  viewer: Viewer;
  /** Key of the pending (optimistic) store. */
  threadKey: string;
  messagesKey: QueryKey;
  messagesPath: string;
  sendPath: string;
  deletePath: (messageId: string) => string;
  readPath: string;
  conversationId: string;
  /** Staff uploads must name the patient of the conversation. */
  patientId?: string;
}

export function patientThreadSource(conversationId: string): ThreadSource {
  return {
    viewer: 'patient',
    threadKey: 'patient',
    messagesKey: chatKeys.patientMessages,
    messagesPath: chatPaths.meMessages,
    sendPath: chatPaths.meMessages,
    deletePath: chatPaths.meMessage,
    readPath: chatPaths.meRead,
    conversationId,
  };
}

export function staffThreadSource(conversationId: string, patientId: string): ThreadSource {
  return {
    viewer: 'staff',
    threadKey: `staff:${conversationId}`,
    messagesKey: chatKeys.messages(conversationId),
    messagesPath: chatPaths.messages(conversationId),
    sendPath: chatPaths.messages(conversationId),
    deletePath: (messageId) => chatPaths.message(conversationId, messageId),
    readPath: chatPaths.read(conversationId),
    conversationId,
    patientId,
  };
}

/** Messages of a thread, newest page first (`fetchPreviousPage` is not used: older = next page). */
export function useThreadMessages(source: ThreadSource | null) {
  return useInfiniteQuery<ChatMessagePage, Error, MessagesData, QueryKey, string | null>({
    queryKey: source?.messagesKey ?? ['chat', 'none'],
    queryFn: ({ pageParam, signal }) =>
      api.get<ChatMessagePage>(source!.messagesPath, { query: { before: pageParam ?? undefined, limit: MESSAGES_PAGE_SIZE }, signal }),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor,
    enabled: source !== null,
    staleTime: 60_000,
  });
}

// ------------------------------------------------------------------------------------ patient

export function usePatientConversation() {
  return useQuery({
    queryKey: chatKeys.patientConversation,
    queryFn: ({ signal }) => api.get<ChatPatientConversation>(chatPaths.meConversation, { signal }),
    staleTime: 60_000,
  });
}

export function usePatientUnreadCount(enabled = true) {
  const { status } = useAuth();
  return useQuery({
    queryKey: chatKeys.patientUnread,
    queryFn: async ({ signal }) => (await api.get<ChatUnreadCount>(chatPaths.meUnread, { signal })).count,
    enabled: enabled && status === 'authenticated',
    staleTime: 60_000,
  });
}

// ------------------------------------------------------------------------------------ staff

export function useConversationList(params: InboxListParams) {
  return useInfiniteQuery<ChatConversationListResponse, Error, ConversationsData, QueryKey, string | null>({
    queryKey: chatKeys.conversationList(params),
    queryFn: ({ pageParam, signal }) =>
      api.get<ChatConversationListResponse>(chatPaths.conversations, { query: conversationListQuery(params, pageParam), signal }),
    initialPageParam: null,
    getNextPageParam: (last) => last.nextCursor,
    staleTime: 30_000,
  });
}

export function useConversation(id: string | undefined) {
  return useQuery({
    queryKey: chatKeys.conversation(id ?? ''),
    queryFn: ({ signal }) => api.get<ChatConversationDetail>(chatPaths.conversation(id!), { signal }),
    enabled: Boolean(id),
    staleTime: 30_000,
  });
}

/** Conversation of a patient (created on first access) — patient tab and “Abrir conversa”. */
export function useConversationByPatient(patientId: string | undefined, enabled = true) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: chatKeys.byPatient(patientId ?? ''),
    queryFn: async ({ signal }) => {
      const detail = await api.get<ChatConversationDetail>(chatPaths.byPatient(patientId!), { signal });
      queryClient.setQueryData(chatKeys.conversation(detail.id), detail);
      return detail;
    },
    enabled: Boolean(patientId) && enabled,
    staleTime: 30_000,
  });
}

export function useStaffUnreadCount(enabled = true) {
  const { status, can } = useAuth();
  return useQuery({
    queryKey: chatKeys.staffUnread,
    queryFn: ({ signal }) => api.get<ChatStaffUnreadCount>(chatPaths.staffUnread, { signal }),
    enabled: enabled && status === 'authenticated' && can('chat.read'),
    staleTime: 60_000,
  });
}

export function useChatStats() {
  const { can } = useAuth();
  return useQuery({
    queryKey: chatKeys.stats,
    queryFn: ({ signal }) => api.get<ChatStats>(chatPaths.stats, { signal }),
    enabled: can('chat.read'),
    staleTime: 30_000,
  });
}

export function useQuickReplies(enabled = true) {
  const { can } = useAuth();
  return useQuery({
    queryKey: chatKeys.quickReplies,
    queryFn: async ({ signal }) => (await api.get<ChatQuickReplyList>(chatPaths.quickReplies, { signal })).items,
    enabled: enabled && can('chat.reply'),
    staleTime: 5 * 60_000,
  });
}

/** Active clinic team (assignment targets), professionals first. */
export function useAssignableTeam(enabled: boolean) {
  return useQuery({
    queryKey: chatKeys.team,
    queryFn: async ({ signal }) => {
      const { items } = await api.get<StaffListResponse>(endpoints.staff.list, { signal });
      return items
        .filter((s) => s.status === 'active')
        .sort((a, b) => Number(b.isProfessional) - Number(a.isProfessional) || a.name.localeCompare(b.name, 'pt-BR'));
    },
    enabled,
    staleTime: 5 * 60_000,
  });
}

// ------------------------------------------------------------------------------------ staff mutations

function useSummaryMutation<V>(fn: (vars: V) => Promise<ChatConversationSummary>) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  return useMutation({
    mutationFn: fn,
    onSuccess: (summary) => {
      putSummary(queryClient, summary, user?.id ?? null);
      invalidateStaffCounters(queryClient);
    },
  });
}

export function useAssignConversation() {
  return useSummaryMutation(({ id, userId }: { id: string; userId: string | null }) =>
    api.post<ChatConversationSummary>(chatPaths.assign(id), { userId }),
  );
}

export function useSetConversationStatus() {
  return useSummaryMutation(({ id, status }: { id: string; status: 'open' | 'closed' }) =>
    api.post<ChatConversationSummary>(status === 'closed' ? chatPaths.close(id) : chatPaths.reopen(id)),
  );
}

/** Marks a thread as read (no body). Updates the read state of every cache on success. */
export function useMarkThreadRead(source: ThreadSource | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.post<ChatReadResponse>(source!.readPath),
    onSuccess: (res) => {
      if (!source) return;
      if (source.viewer === 'patient') {
        // `unreadCount` is recomputed after the read: a message that arrived meanwhile stays unread.
        queryClient.setQueryData<ChatPatientConversation>(chatKeys.patientConversation, (c) =>
          c ? { ...c, unreadCount: res.unreadCount, patientLastReadAt: res.readAt } : c,
        );
        queryClient.setQueryData<number>(chatKeys.patientUnread, res.unreadCount);
      } else {
        const readAt = Date.parse(res.readAt);
        patchSummary(queryClient, source.conversationId, (s) =>
          // A patient message newer than the read marker arrived meanwhile: keep it unread.
          s.lastMessageAt && Date.parse(s.lastMessageAt) > readAt && s.lastMessageSenderType === 'patient'
            ? { ...s, staffLastReadAt: res.readAt }
            : { ...s, unreadCount: 0, staffLastReadAt: res.readAt },
        );
        invalidateStaffCounters(queryClient);
      }
    },
  });
}

/** Soft-deletes one of the caller's messages (author only, within 24h). */
export function useDeleteMessage(source: ThreadSource | null) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (messageId: string) => api.del<ChatMessage>(source!.deletePath(messageId)),
    onSuccess: (message) => {
      if (source) putMessage(queryClient, source.messagesKey, message);
      if (source?.viewer === 'staff') void queryClient.invalidateQueries({ queryKey: chatKeys.conversations });
    },
  });
}

// ------------------------------------------------------------------------------------ quick replies (admin)

export function useQuickReplyMutations() {
  const queryClient = useQueryClient();
  const setList = (fn: (items: ChatQuickReply[]) => ChatQuickReply[]) =>
    queryClient.setQueryData<ChatQuickReply[]>(chatKeys.quickReplies, (items) => (items ? fn(items) : items));

  const create = useMutation({
    mutationFn: (body: { title: string; body: string }) => api.post<ChatQuickReply>(chatPaths.quickReplies, body),
    onSuccess: (reply) => setList((items) => [...items, reply]),
  });
  const update = useMutation({
    mutationFn: ({ id, ...body }: { id: string; title?: string; body?: string }) => api.patch<ChatQuickReply>(chatPaths.quickReply(id), body),
    onSuccess: (reply) => setList((items) => items.map((r) => (r.id === reply.id ? reply : r))),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.del<{ ok: true }>(chatPaths.quickReply(id)),
    onSuccess: (_res, id) => setList((items) => items.filter((r) => r.id !== id)),
  });
  const reorder = useMutation({
    mutationFn: (ids: string[]) => api.put<ChatQuickReplyList>(chatPaths.quickRepliesOrder, { ids }),
    onMutate: async (ids) => {
      await queryClient.cancelQueries({ queryKey: chatKeys.quickReplies });
      const previous = queryClient.getQueryData<ChatQuickReply[]>(chatKeys.quickReplies);
      if (previous) {
        const byId = new Map(previous.map((r) => [r.id, r]));
        queryClient.setQueryData<ChatQuickReply[]>(
          chatKeys.quickReplies,
          ids.map((id, order) => ({ ...byId.get(id)!, order })).filter((r) => r.id),
        );
      }
      return { previous };
    },
    onError: (_error, _ids, context) => {
      if (context?.previous) queryClient.setQueryData(chatKeys.quickReplies, context.previous);
    },
    onSuccess: (res) => queryClient.setQueryData(chatKeys.quickReplies, res.items),
  });
  return { create, update, remove, reorder };
}

// ------------------------------------------------------------------------------------ module settings (admin)

/** Chat module settings as the clinic admin sees them (`GET /api/admin/modules`). */
export function useChatAdminSettings() {
  return useQuery({
    queryKey: chatKeys.adminSettings,
    queryFn: async ({ signal }) => {
      const { items } = await api.get<ClinicModuleListResponse>(endpoints.admin.modules, { signal });
      return items.find((m) => m.key === 'chat') ?? null;
    },
  });
}

export function useSaveChatAdminSettings() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (patch: Record<string, unknown>) => api.put<ClinicModuleDto>(endpoints.admin.moduleSettings('chat'), patch),
    onSuccess: (module) => {
      queryClient.setQueryData(chatKeys.adminSettings, module);
      // Keep the core “Módulos” settings page and the patient header in sync.
      queryClient.setQueryData<ClinicModuleListResponse>(['admin', 'modules'], (current) =>
        current ? { items: current.items.map((m) => (m.key === module.key ? module : m)) } : current,
      );
      void queryClient.invalidateQueries({ queryKey: chatKeys.patientConversation });
    },
  });
}
