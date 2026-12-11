import type { ChatConversationListResponse, ChatMessagePage } from '@jornada/shared';
import { describe, expect, it } from 'vitest';
import { ANA, IDS, SAMIR, message, summary } from '../test/fixtures';
import {
  type ConversationsData,
  type MessagesData,
  buildTimeline,
  canDeleteMessage,
  flattenConversations,
  flattenMessages,
  hasMessage,
  matchesInboxFilter,
  normalizeSearch,
  patchConversation,
  sideOf,
  upsertConversation,
  upsertMessage,
} from './messages';

const TZ = 'America/Sao_Paulo';
const NOW = new Date('2026-12-10T15:00:00.000Z');

function messagesData(...pages: ChatMessagePage['items'][]): MessagesData {
  return { pages: pages.map((items, i) => ({ items, nextCursor: i < pages.length - 1 ? `c${i}` : null })), pageParams: pages.map((_, i) => (i === 0 ? null : `c${i - 1}`)) };
}

function conversationsData(pages: ChatConversationListResponse['items'][], lastHasMore = false): ConversationsData {
  return {
    pages: pages.map((items, i) => ({ items, nextCursor: i < pages.length - 1 || lastHasMore ? `c${i}` : null })),
    pageParams: pages.map((_, i) => (i === 0 ? null : `c${i - 1}`)),
  };
}

describe('messages cache', () => {
  const a = message({ body: 'a', createdAt: '2026-12-09T12:00:00Z' });
  const b = message({ body: 'b', createdAt: '2026-12-10T12:00:00Z' });
  const c = message({ body: 'c', createdAt: '2026-12-10T12:05:00Z' });

  it('flattens pages oldest → newest without duplicates', () => {
    // pages[0] is the newest page.
    const data = messagesData([b, c], [a, b]);
    expect(flattenMessages(data).map((m) => m.body)).toEqual(['a', 'b', 'c']);
    expect(flattenMessages(undefined)).toEqual([]);
  });

  it('replaces an optimistic message by clientId and inserts new ones in order', () => {
    const optimistic = message({ body: 'oi', clientId: 'cli-1', createdAt: '2026-12-10T12:10:00Z' });
    const data = messagesData([b, optimistic]);
    const confirmed = { ...optimistic, id: '00000000-0000-4000-8000-00000000ffff' };
    const next = upsertMessage(data, confirmed)!;
    expect(next.pages[0]!.items.map((m) => m.id)).toEqual([b.id, confirmed.id]);

    const late = message({ body: 'late', createdAt: '2026-12-10T12:01:00Z' });
    expect(upsertMessage(next, late)!.pages[0]!.items.map((m) => m.body)).toEqual(['b', 'late', 'oi']);
    expect(hasMessage(next, { id: 'x', clientId: 'cli-1', conversationId: IDS.conversation })).toBe(true);
    expect(upsertMessage(undefined, late)).toBeUndefined();
  });

  it('replaces deleted messages in place', () => {
    const data = messagesData([b, c]);
    const deleted = { ...b, body: '', deletedAt: '2026-12-10T13:00:00Z' };
    expect(flattenMessages(upsertMessage(data, deleted)).map((m) => m.deletedAt)).toEqual(['2026-12-10T13:00:00Z', null]);
  });
});

describe('timeline', () => {
  it('draws own messages on the right for each viewer', () => {
    expect(sideOf({ senderType: 'patient' }, 'patient')).toBe('out');
    expect(sideOf({ senderType: 'staff' }, 'patient')).toBe('in');
    expect(sideOf({ senderType: 'system' }, 'patient')).toBe('in');
    expect(sideOf({ senderType: 'patient' }, 'staff')).toBe('in');
    expect(sideOf({ senderType: 'staff' }, 'staff')).toBe('out');
  });

  it('adds day separators and groups by sender, day and gap', () => {
    const messages = [
      message({ body: 'ontem', createdAt: '2026-12-09T20:00:00Z' }),
      message({ body: 'a1', createdAt: '2026-12-10T12:12:00Z' }),
      message({ body: 'a2', createdAt: '2026-12-10T12:15:00Z' }),
      message({ body: 'samir', sender: SAMIR, createdAt: '2026-12-10T12:16:00Z' }),
      message({ body: 'a3', createdAt: '2026-12-10T12:40:00Z' }),
      message({ body: 'a4', createdAt: '2026-12-10T12:41:00Z' }),
      message({ body: 'p', senderType: 'patient', createdAt: '2026-12-10T12:42:00Z' }),
    ];
    const entries = buildTimeline({ messages, viewer: 'patient', timeZone: TZ, now: NOW });
    expect(entries.map((e) => (e.type === 'day' ? `#${e.label.kind}` : e.type === 'message' ? `${e.message.body}${e.groupStart ? '^' : ''}${e.groupEnd ? '$' : ''}` : ''))).toEqual([
      '#yesterday',
      'ontem^$',
      '#today',
      'a1^',
      'a2$',
      'samir^$',
      'a3^', // more than 10 minutes after Ana's previous message in the group
      'a4$',
      'p^$',
    ]);
    const patientEntry = entries.at(-1)!;
    expect(patientEntry.type === 'message' && patientEntry.side).toBe('out');
  });

  it('keeps pending sends after confirmed ones and drops those already confirmed', () => {
    const sent = message({ body: 'oi', senderType: 'staff', sender: ANA, clientId: 'cli-1', createdAt: '2026-12-10T12:00:00Z' });
    const entries = buildTimeline({
      messages: [sent],
      pending: [
        { clientId: 'cli-1', body: 'oi', files: [], createdAt: '2026-12-10T12:00:00Z', status: 'sending' },
        { clientId: 'cli-2', body: 'tudo bem?', files: [], createdAt: '2026-12-10T12:01:00Z', status: 'failed' },
      ],
      viewer: 'staff',
      selfId: ANA.id,
      timeZone: TZ,
      now: NOW,
    });
    expect(entries.map((e) => e.type)).toEqual(['day', 'message', 'pending']);
    const first = entries[1]!;
    const second = entries[2]!;
    // Own confirmed + pending messages form one group.
    expect(first.type === 'message' && first.groupStart && !first.groupEnd).toBe(true);
    expect(second.type === 'pending' && !second.groupStart && second.groupEnd && second.side === 'out').toBe(true);
  });
});

describe('inbox cache', () => {
  const me = ANA.id;
  const params = { filter: 'all' as const, q: '' };

  it('matches the API filters', () => {
    const row = summary({ unreadCount: 2, awaitingReply: true, assignedTo: { id: me, name: 'Ana Ribeiro', jobTitle: 'Atendimento', role: 'staff' } });
    expect(matchesInboxFilter(row, params, me)).toBe(true);
    expect(matchesInboxFilter(row, { filter: 'unread', q: '' }, me)).toBe(true);
    expect(matchesInboxFilter({ ...row, unreadCount: 0 }, { filter: 'unread', q: '' }, me)).toBe(false);
    expect(matchesInboxFilter({ ...row, awaitingReply: false }, { filter: 'awaiting', q: '' }, me)).toBe(false);
    expect(matchesInboxFilter(row, { filter: 'mine', q: '' }, me)).toBe(true);
    expect(matchesInboxFilter(row, { filter: 'mine', q: '' }, SAMIR.id)).toBe(false);
    expect(matchesInboxFilter(row, { filter: 'closed', q: '' }, me)).toBe(false);
    expect(matchesInboxFilter({ ...row, status: 'closed' }, { filter: 'closed', q: '' }, me)).toBe(true);
    expect(matchesInboxFilter({ ...row, status: 'closed' }, params, me)).toBe(false);
    expect(matchesInboxFilter(row, { filter: 'all', q: 'mariána' }, me)).toBe(true);
    expect(matchesInboxFilter(row, { filter: 'all', q: 'carla' }, me)).toBe(false);
    expect(matchesInboxFilter({ ...row, lastMessageAt: null }, params, me)).toBe(false);
  });

  it('moves an updated row to its activity position', () => {
    const r1 = summary({ lastMessageAt: '2026-12-10T14:00:00Z' });
    const r2 = summary({ lastMessageAt: '2026-12-10T13:00:00Z' });
    const r3 = summary({ lastMessageAt: '2026-12-10T12:00:00Z' });
    const data = conversationsData([[r1, r2], [r3]]);
    const bumped = { ...r3, lastMessageAt: '2026-12-10T15:00:00Z' };
    expect(flattenConversations(upsertConversation(data, bumped, params, me)).map((r) => r.id)).toEqual([r3.id, r1.id, r2.id]);
  });

  it('removes rows that stop matching the filter and leaves unloaded positions to the next page', () => {
    const r1 = summary({ unreadCount: 1 });
    const data = conversationsData([[r1]], true);
    expect(flattenConversations(upsertConversation(data, { ...r1, unreadCount: 0 }, { filter: 'unread', q: '' }, me))).toEqual([]);
    const old = summary({ lastMessageAt: '2026-12-01T10:00:00Z' });
    expect(flattenConversations(upsertConversation(data, old, params, me)).map((r) => r.id)).toEqual([r1.id]);
    expect(flattenConversations(upsertConversation(conversationsData([[r1]]), old, params, me)).map((r) => r.id)).toEqual([r1.id, old.id]);
  });

  it('patches a row in place and dedupes pages', () => {
    const r1 = summary({ unreadCount: 3 });
    const data = conversationsData([[r1], [r1]]);
    const patched = patchConversation(data, r1.id, (r) => ({ ...r, unreadCount: 0 }));
    expect(flattenConversations(patched)).toHaveLength(1);
    expect(flattenConversations(patched)[0]!.unreadCount).toBe(0);
    expect(patchConversation(data, 'missing', (r) => r)).toBe(data);
  });

  it('normalizes search text', () => {
    expect(normalizeSearch('  Júlia Prádo ')).toBe('julia prado');
  });
});

describe('canDeleteMessage', () => {
  it('allows the author within the window only', () => {
    const own = message({ sender: ANA, createdAt: '2026-12-10T12:00:00Z' });
    expect(canDeleteMessage(own, ANA.id, 24, NOW)).toBe(true);
    expect(canDeleteMessage(own, SAMIR.id, 24, NOW)).toBe(false);
    expect(canDeleteMessage(own, ANA.id, 24, new Date('2026-12-11T12:00:01Z'))).toBe(false);
    expect(canDeleteMessage({ ...own, deletedAt: '2026-12-10T12:30:00Z' }, ANA.id, 24, NOW)).toBe(false);
    expect(canDeleteMessage(own, null, 24, NOW)).toBe(false);
  });
});
