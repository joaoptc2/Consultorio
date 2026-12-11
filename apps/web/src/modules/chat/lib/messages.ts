/**
 * Pure cache/timeline logic of the chat module (unit tested): infinite-query data updates for
 * messages and inbox rows, and the message timeline (day separators + grouping).
 */
import type {
  ChatConversationListResponse,
  ChatConversationSummary,
  ChatMessage,
  ChatMessagePage,
} from '@jornada/shared';
import type { InfiniteData } from '@tanstack/react-query';
import type { InboxListParams } from '../api';
import { type DayLabel, dayKeyOf, dayLabel } from './format';

export type MessagesData = InfiniteData<ChatMessagePage, string | null>;
export type ConversationsData = InfiniteData<ChatConversationListResponse, string | null>;

// ------------------------------------------------------------------------------------ messages cache

/** Messages of an infinite query, oldest → newest, deduplicated by id. */
export function flattenMessages(data: MessagesData | undefined): ChatMessage[] {
  if (!data) return [];
  const seen = new Map<string, ChatMessage>();
  // pages[0] is the newest page; items inside a page are oldest → newest.
  for (let p = data.pages.length - 1; p >= 0; p--) {
    for (const message of data.pages[p]!.items) seen.set(message.id, message);
  }
  return [...seen.values()].sort(compareMessages);
}

function compareMessages(a: ChatMessage, b: ChatMessage): number {
  const diff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
  return diff !== 0 ? diff : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

function sameMessage(a: ChatMessage, b: ChatMessage): boolean {
  return a.id === b.id || (a.clientId !== null && a.clientId === b.clientId && a.conversationId === b.conversationId);
}

/**
 * Inserts or replaces a message (matched by id, or by `clientId` for optimistic sends). New
 * messages go to the newest page in chronological order. Returns the same object when there is no
 * cache yet (the next fetch brings it).
 */
export function upsertMessage(data: MessagesData | undefined, message: ChatMessage): MessagesData | undefined {
  if (!data || data.pages.length === 0) return data;
  let replaced = false;
  const pages = data.pages.map((page) => {
    if (!page.items.some((m) => sameMessage(m, message))) return page;
    replaced = true;
    return { ...page, items: page.items.map((m) => (sameMessage(m, message) ? message : m)) };
  });
  if (replaced) return { ...data, pages };
  const [newest, ...rest] = pages;
  const items = [...newest!.items];
  let index = items.length;
  while (index > 0 && compareMessages(items[index - 1]!, message) > 0) index--;
  items.splice(index, 0, message);
  return { ...data, pages: [{ ...newest!, items }, ...rest] };
}

/** True when the message is already cached (by id or clientId). */
export function hasMessage(data: MessagesData | undefined, message: Pick<ChatMessage, 'id' | 'clientId' | 'conversationId'>): boolean {
  return Boolean(data?.pages.some((p) => p.items.some((m) => sameMessage(m, message as ChatMessage))));
}

// ------------------------------------------------------------------------------------ timeline

export interface PendingFileView {
  localId: string;
  name: string;
  mime: string;
  size: number;
  /** Object URL for image previews (null for PDFs). */
  previewUrl: string | null;
  /** Upload progress 0–100 (100 once uploaded). */
  progress: number;
}

export interface PendingMessageView {
  clientId: string;
  body: string;
  files: PendingFileView[];
  createdAt: string;
  status: 'sending' | 'failed';
  error?: string;
  /** Staff “Responder só pelo app” in a WhatsApp conversation (sent as `via: 'app'`). */
  via?: 'app';
}

export type Viewer = 'patient' | 'staff';
export type Side = 'in' | 'out';

export type TimelineEntry =
  | { type: 'day'; key: string; label: DayLabel }
  | { type: 'message'; key: string; message: ChatMessage; side: Side; groupStart: boolean; groupEnd: boolean }
  | { type: 'pending'; key: string; pending: PendingMessageView; side: 'out'; groupStart: boolean; groupEnd: boolean };

/** Which side a message is drawn on for the viewer (own side = right). */
export function sideOf(message: Pick<ChatMessage, 'senderType'>, viewer: Viewer): Side {
  if (viewer === 'patient') return message.senderType === 'patient' ? 'out' : 'in';
  return message.senderType === 'patient' ? 'in' : 'out';
}

/** New group (label repeated) when the sender changes, the day changes or after this gap. */
const GROUP_GAP_MS = 10 * 60_000;

interface Node {
  key: string;
  createdAt: string;
  author: string;
  entry: Omit<Extract<TimelineEntry, { type: 'message' }>, 'groupStart' | 'groupEnd'> | Omit<Extract<TimelineEntry, { type: 'pending' }>, 'groupStart' | 'groupEnd'>;
}

/**
 * Builds the rendered list: day separators (tenant time zone) + messages with grouping flags.
 * Pending (optimistic) messages already confirmed by the server (same `clientId`) are dropped.
 */
export function buildTimeline({
  messages,
  pending = [],
  viewer,
  selfId = null,
  timeZone,
  now = new Date(),
}: {
  messages: ChatMessage[];
  pending?: PendingMessageView[];
  viewer: Viewer;
  /** Current user: their confirmed and pending messages form one group. */
  selfId?: string | null;
  timeZone: string;
  now?: Date;
}): TimelineEntry[] {
  const confirmed = new Set(messages.map((m) => m.clientId).filter((id): id is string => Boolean(id)));
  const nodes: Node[] = messages.map((message) => ({
    key: message.id,
    createdAt: message.createdAt,
    author: `${message.senderType}:${message.sender?.id ?? (message.senderType === 'system' ? 'system' : 'unknown')}:${message.kind}`,
    entry: { type: 'message', key: message.id, message, side: sideOf(message, viewer) },
  }));
  for (const p of pending) {
    if (confirmed.has(p.clientId)) continue;
    nodes.push({ key: `pending:${p.clientId}`, createdAt: p.createdAt, author: 'me', entry: { type: 'pending', key: `pending:${p.clientId}`, pending: p, side: 'out' } });
  }

  // Own confirmed messages and pending ones belong to the same author group.
  const ownAuthor = (node: Node): string => {
    if (node.entry.type === 'pending') return 'me';
    const { message } = node.entry;
    if (message.senderType !== 'system' && message.kind === 'message') {
      if (selfId && message.sender?.id === selfId) return 'me';
      if (viewer === 'patient' && message.senderType === 'patient') return 'me';
    }
    return node.author;
  };

  const out: TimelineEntry[] = [];
  let lastDay: string | null = null;
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    const day = dayKeyOf(node.createdAt, timeZone);
    if (day !== lastDay) {
      out.push({ type: 'day', key: `day:${day}`, label: dayLabel(node.createdAt, timeZone, now) });
      lastDay = day;
    }
    const prev = nodes[i - 1];
    const next = nodes[i + 1];
    const continues = (a: Node | undefined, b: Node | undefined) =>
      Boolean(
        a &&
          b &&
          ownAuthor(a) === ownAuthor(b) &&
          dayKeyOf(a.createdAt, timeZone) === dayKeyOf(b.createdAt, timeZone) &&
          Math.abs(Date.parse(b.createdAt) - Date.parse(a.createdAt)) <= GROUP_GAP_MS,
      );
    out.push({ ...node.entry, groupStart: !continues(prev, node), groupEnd: !continues(node, next) } as TimelineEntry);
  }
  return out;
}

// ------------------------------------------------------------------------------------ inbox cache

/** Lower-case, accent-free text for client-side search matching. */
export function normalizeSearch(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .trim();
}

/** Whether an inbox row belongs to a list with these params (mirrors the API filters). */
export function matchesInboxFilter(summary: ChatConversationSummary, params: InboxListParams, userId: string | null): boolean {
  if (!summary.lastMessageAt) return false;
  if (params.q.trim() && !normalizeSearch(summary.patient.name).includes(normalizeSearch(params.q))) return false;
  if (params.filter === 'closed') return summary.status === 'closed';
  if (summary.status !== 'open') return false;
  switch (params.filter) {
    case 'unread':
      return summary.unreadCount > 0;
    case 'awaiting':
      return summary.awaitingReply;
    case 'mine':
      return userId !== null && summary.assignedTo?.id === userId;
    default:
      return true;
  }
}

function compareSummaries(a: ChatConversationSummary, b: ChatConversationSummary): number {
  const ta = a.lastMessageAt ? Date.parse(a.lastMessageAt) : -Infinity;
  const tb = b.lastMessageAt ? Date.parse(b.lastMessageAt) : -Infinity;
  if (ta !== tb) return tb - ta;
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
}

/**
 * Applies an updated inbox row to a cached list: removes it, then re-inserts it in activity order
 * when it still matches the list's filter. Rows that would land after the last loaded row of a list
 * with more pages are left for the next page.
 */
export function upsertConversation(
  data: ConversationsData | undefined,
  summary: ChatConversationSummary,
  params: InboxListParams,
  userId: string | null,
): ConversationsData | undefined {
  if (!data || data.pages.length === 0) return data;
  const pages = data.pages.map((page) =>
    page.items.some((c) => c.id === summary.id) ? { ...page, items: page.items.filter((c) => c.id !== summary.id) } : page,
  );
  if (!matchesInboxFilter(summary, params, userId)) return { ...data, pages };

  // Find the first page/position where the row fits.
  for (let p = 0; p < pages.length; p++) {
    const page = pages[p]!;
    const index = page.items.findIndex((c) => compareSummaries(summary, c) < 0);
    if (index !== -1) {
      const items = [...page.items];
      items.splice(index, 0, summary);
      pages[p] = { ...page, items };
      return { ...data, pages };
    }
  }
  const lastPage = pages[pages.length - 1]!;
  if (lastPage.nextCursor) return { ...data, pages };
  pages[pages.length - 1] = { ...lastPage, items: [...lastPage.items, summary] };
  return { ...data, pages };
}

/** Updates one row in place (no reordering), e.g. read state. */
export function patchConversation(
  data: ConversationsData | undefined,
  id: string,
  patch: (summary: ChatConversationSummary) => ChatConversationSummary,
): ConversationsData | undefined {
  if (!data) return data;
  let changed = false;
  const pages = data.pages.map((page) => {
    if (!page.items.some((c) => c.id === id)) return page;
    changed = true;
    return { ...page, items: page.items.map((c) => (c.id === id ? patch(c) : c)) };
  });
  return changed ? { ...data, pages } : data;
}

/** Rows of an infinite inbox query (deduplicated). */
export function flattenConversations(data: ConversationsData | undefined): ChatConversationSummary[] {
  if (!data) return [];
  const seen = new Set<string>();
  const out: ChatConversationSummary[] = [];
  for (const page of data.pages) {
    for (const c of page.items) {
      if (seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(c);
    }
  }
  return out;
}

/**
 * How the inbox prefixes the last-message preview: `team` (“Você: …”, any staff member — the team
 * answers as one), `system` (automatic answers and messages posted by other modules, e.g. agenda
 * reminders — never “Você”), `patient` (no prefix) or `none` (no message yet).
 */
export function inboxPreviewKind(
  summary: Pick<ChatConversationSummary, 'lastMessagePreview' | 'lastMessageSenderType'>,
): 'team' | 'system' | 'patient' | 'none' {
  if (!summary.lastMessagePreview) return 'none';
  if (summary.lastMessageSenderType === 'staff') return 'team';
  if (summary.lastMessageSenderType === 'system') return 'system';
  return 'patient';
}

/** Whether `userId` may delete the message now (author, not deleted, inside the window). */
export function canDeleteMessage(message: ChatMessage, userId: string | null | undefined, windowHours: number, now: Date = new Date()): boolean {
  if (!userId || message.deletedAt || message.sender?.id !== userId) return false;
  return now.getTime() - Date.parse(message.createdAt) < windowHours * 3_600_000;
}
