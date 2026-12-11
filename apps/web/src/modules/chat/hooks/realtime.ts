/**
 * Socket.IO integration of the chat module (events in `CHAT_SOCKET_EVENTS`). Each hook updates the
 * query cache directly (no refetch) and refetches only after a reconnection (missed events).
 */
import {
  CHAT_SOCKET_EVENTS,
  type ChatConversationEvent,
  type ChatMessageEvent,
  type ChatPatientConversation,
  type ChatReadEvent,
  type ChatTypingEvent,
} from '@jornada/shared';
import { type QueryKey, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '@/core/auth';
import { emitSocket, useSocketEvent } from '@/core/realtime';
import { chatKeys } from '../api';
import { invalidateStaffCounters, markStaffConversationStale, markUnobservedStale, patchSummary, putMessage, putSummary } from './cache';

/** Typing indicators expire if the “stopped typing” event is lost. */
const TYPING_TTL_MS = 6000;

/** Runs `onReconnect` when the socket comes back after a disconnection (not on the first connect). */
export function useOnSocketReconnect(onReconnect: () => void): void {
  const wasDisconnected = useRef(false);
  useSocketEvent('disconnect', () => {
    wasDisconnected.current = true;
  });
  useSocketEvent('connect', () => {
    if (!wasDisconnected.current) return;
    wasDisconnected.current = false;
    onReconnect();
  });
}

// ------------------------------------------------------------------------------------ typing

export interface TypingInfo {
  name: string | null;
  until: number;
}

/** Typing state per conversation id, with automatic expiry. */
export function useTypingMap(): [Record<string, TypingInfo>, (conversationId: string, name: string | null, typing: boolean) => void] {
  const [map, setMap] = useState<Record<string, TypingInfo>>({});
  const set = useCallback((conversationId: string, name: string | null, typing: boolean) => {
    setMap((current) => {
      if (!typing) {
        if (!(conversationId in current)) return current;
        const next = { ...current };
        delete next[conversationId];
        return next;
      }
      return { ...current, [conversationId]: { name, until: Date.now() + TYPING_TTL_MS } };
    });
  }, []);

  const hasEntries = Object.keys(map).length > 0;
  useEffect(() => {
    if (!hasEntries) return;
    const id = setInterval(() => {
      const now = Date.now();
      setMap((current) => {
        const entries = Object.entries(current).filter(([, info]) => info.until > now);
        return entries.length === Object.keys(current).length ? current : Object.fromEntries(entries);
      });
    }, 1000);
    return () => clearInterval(id);
  }, [hasEntries]);

  return [map, set];
}

/**
 * Emits `chat:typing` while the user types: `true` at most every 2 s, `false` after 4 s idle, on
 * send/blur and on unmount. Staff pass the conversation id; patients pass null.
 */
export function useTypingEmitter(conversationId: string | null, viewer: 'patient' | 'staff', enabled = true) {
  const lastTrue = useRef(0);
  const typing = useRef(false);
  const idle = useRef<ReturnType<typeof setTimeout> | null>(null);

  const emit = useCallback(
    (value: boolean) => {
      if (viewer === 'staff' && !conversationId) return;
      emitSocket(CHAT_SOCKET_EVENTS.typing, viewer === 'staff' ? { conversationId, typing: value } : { typing: value });
    },
    [conversationId, viewer],
  );

  const stop = useCallback(() => {
    if (idle.current) clearTimeout(idle.current);
    idle.current = null;
    if (typing.current) {
      typing.current = false;
      emit(false);
    }
  }, [emit]);

  const onInput = useCallback(() => {
    if (!enabled) return;
    const now = Date.now();
    if (!typing.current || now - lastTrue.current > 2000) {
      typing.current = true;
      lastTrue.current = now;
      emit(true);
    }
    if (idle.current) clearTimeout(idle.current);
    idle.current = setTimeout(stop, 4000);
  }, [emit, enabled, stop]);

  // Conversation switch / unmount: tell the other side we stopped.
  useEffect(() => stop, [stop]);

  return { onInput, stop };
}

// ------------------------------------------------------------------------------------ patient

/** Patient chat screen: messages, read receipts and the team's typing indicator. */
export function usePatientChatRealtime(messagesKey: QueryKey, onReconnect: () => void) {
  const queryClient = useQueryClient();
  const [typingMap, setTyping] = useTypingMap();

  useSocketEvent<ChatMessageEvent>(CHAT_SOCKET_EVENTS.message, (event) => {
    if (!event?.message) return;
    putMessage(queryClient, messagesKey, event.message);
    const incoming = event.message.senderType !== 'patient';
    queryClient.setQueryData<ChatPatientConversation>(chatKeys.patientConversation, (c) =>
      c
        ? {
            ...c,
            lastMessageAt: event.message.createdAt,
            unreadCount: incoming ? c.unreadCount + 1 : c.unreadCount,
          }
        : c,
    );
    if (incoming) setTyping('team', null, false);
  });

  useSocketEvent<ChatMessageEvent>(CHAT_SOCKET_EVENTS.messageUpdated, (event) => {
    if (event?.message) putMessage(queryClient, messagesKey, event.message);
  });

  useSocketEvent<ChatReadEvent>(CHAT_SOCKET_EVENTS.read, (event) => {
    if (!event) return;
    queryClient.setQueryData<ChatPatientConversation>(chatKeys.patientConversation, (c) => {
      if (!c) return c;
      return event.reader === 'patient'
        ? { ...c, unreadCount: 0, patientLastReadAt: event.readAt }
        : { ...c, staffLastReadAt: event.readAt };
    });
    if (event.reader === 'patient') queryClient.setQueryData<number>(chatKeys.patientUnread, 0);
  });

  useSocketEvent<ChatTypingEvent>(CHAT_SOCKET_EVENTS.typing, (event) => {
    if (event?.from === 'staff') setTyping('team', null, event.typing);
  });

  useOnSocketReconnect(onReconnect);

  return Boolean(typingMap.team);
}

/**
 * Bottom-bar badge: keeps the patient's unread count live outside the chat screen, and marks the
 * cached conversation/messages stale so the chat shows (and marks read) what arrived meanwhile.
 */
export function usePatientBadgeRealtime() {
  const queryClient = useQueryClient();
  const markThreadStale = () => {
    markUnobservedStale(queryClient, chatKeys.patientConversation);
    markUnobservedStale(queryClient, chatKeys.patientMessages);
  };
  useSocketEvent<ChatMessageEvent>(CHAT_SOCKET_EVENTS.message, (event) => {
    if (!event?.message) return;
    markThreadStale();
    if (event.message.senderType !== 'patient') void queryClient.invalidateQueries({ queryKey: chatKeys.patientUnread });
  });
  useSocketEvent<ChatMessageEvent>(CHAT_SOCKET_EVENTS.messageUpdated, (event) => {
    if (event?.message) markUnobservedStale(queryClient, chatKeys.patientMessages);
  });
  useSocketEvent<ChatReadEvent>(CHAT_SOCKET_EVENTS.read, (event) => {
    if (!event) return;
    markUnobservedStale(queryClient, chatKeys.patientConversation);
    if (event.reader === 'patient') queryClient.setQueryData<number>(chatKeys.patientUnread, 0);
  });
  useOnSocketReconnect(() => {
    markThreadStale();
    void queryClient.invalidateQueries({ queryKey: chatKeys.patientUnread });
  });
}

// ------------------------------------------------------------------------------------ staff

/** One open staff thread: appends messages and tracks the patient's typing indicator. */
export function useStaffThreadRealtime(conversationId: string, messagesKey: QueryKey, onReconnect: () => void) {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const [typingMap, setTyping] = useTypingMap();

  useSocketEvent<ChatMessageEvent>(CHAT_SOCKET_EVENTS.message, (event) => {
    if (event?.conversationId !== conversationId) return;
    putMessage(queryClient, messagesKey, event.message);
    if (event.conversation) putSummary(queryClient, event.conversation, user?.id ?? null);
    if (event.message.senderType === 'patient') setTyping(conversationId, null, false);
  });

  useSocketEvent<ChatMessageEvent>(CHAT_SOCKET_EVENTS.messageUpdated, (event) => {
    if (event?.conversationId === conversationId) putMessage(queryClient, messagesKey, event.message);
  });

  useSocketEvent<ChatTypingEvent>(CHAT_SOCKET_EVENTS.typing, (event) => {
    if (event?.conversationId === conversationId && event.from === 'patient') setTyping(conversationId, event.name, event.typing);
  });

  useOnSocketReconnect(onReconnect);

  return typingMap[conversationId] ?? null;
}

/** Inbox list: re-sorts/re-filters rows, read state and the patients' typing indicators. */
export function useStaffInboxRealtime() {
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const userId = user?.id ?? null;
  const [typingMap, setTyping] = useTypingMap();

  useSocketEvent<ChatMessageEvent>(CHAT_SOCKET_EVENTS.message, (event) => {
    if (!event) return;
    if (event.conversation) putSummary(queryClient, event.conversation, userId);
    else void queryClient.invalidateQueries({ queryKey: chatKeys.conversations });
    if (event.message?.senderType === 'patient') setTyping(event.conversationId, null, false);
  });

  useSocketEvent<ChatMessageEvent>(CHAT_SOCKET_EVENTS.messageUpdated, (event) => {
    if (event?.conversation) putSummary(queryClient, event.conversation, userId);
  });

  useSocketEvent<ChatReadEvent>(CHAT_SOCKET_EVENTS.read, (event) => {
    if (!event) return;
    patchSummary(queryClient, event.conversationId, (s) =>
      event.reader === 'staff' ? { ...s, unreadCount: 0, staffLastReadAt: event.readAt } : { ...s, patientLastReadAt: event.readAt },
    );
  });

  useSocketEvent<ChatConversationEvent>(CHAT_SOCKET_EVENTS.conversation, (event) => {
    if (event?.conversation) putSummary(queryClient, event.conversation, userId);
  });

  useSocketEvent<ChatTypingEvent>(CHAT_SOCKET_EVENTS.typing, (event) => {
    if (event?.from === 'patient' && event.conversationId) setTyping(event.conversationId, event.name, event.typing);
  });

  useOnSocketReconnect(() => void queryClient.invalidateQueries({ queryKey: chatKeys.staff }));

  return typingMap;
}

/**
 * Nav badge / KPI: refresh counters when anything changes in the inbox, and mark the cached
 * lists/threads that are not on screen stale so they refetch when the inbox is opened again.
 */
export function useStaffCountersRealtime() {
  const queryClient = useQueryClient();
  const refresh = () => invalidateStaffCounters(queryClient);
  useSocketEvent<ChatMessageEvent>(CHAT_SOCKET_EVENTS.message, (event) => {
    refresh();
    if (event?.conversationId) markStaffConversationStale(queryClient, event.conversationId, { messages: true });
  });
  useSocketEvent<ChatMessageEvent>(CHAT_SOCKET_EVENTS.messageUpdated, (event) => {
    if (event?.conversationId) markStaffConversationStale(queryClient, event.conversationId, { messages: true });
  });
  useSocketEvent<ChatReadEvent>(CHAT_SOCKET_EVENTS.read, (event) => {
    refresh();
    if (event?.conversationId) markStaffConversationStale(queryClient, event.conversationId, { messages: false });
  });
  useSocketEvent<ChatConversationEvent>(CHAT_SOCKET_EVENTS.conversation, (event) => {
    refresh();
    if (event?.conversation) markStaffConversationStale(queryClient, event.conversation.id, { messages: false });
  });
  useOnSocketReconnect(() => {
    refresh();
    markUnobservedStale(queryClient, chatKeys.staff);
  });
}
