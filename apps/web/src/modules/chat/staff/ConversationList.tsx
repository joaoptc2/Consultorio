import type { ChatConversationSummary } from '@jornada/shared';
import { Inbox, SearchX } from 'lucide-react';
import { memo, useEffect, useMemo, useRef } from 'react';
import { Link } from 'react-router';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { toDate } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import { Avatar, EmptyState, ErrorState, Skeleton, Spinner } from '@/core/ui';
import { type InboxListParams, staffConversationPath } from '../api';
import type { TypingInfo } from '../hooks/realtime';
import { useConversationList } from '../hooks/queries';
import { listTimeLabel } from '../lib/format';
import { flattenConversations } from '../lib/messages';
import { ChannelTag } from './ChannelTag';

interface RowProps {
  conversation: ChatConversationSummary;
  selected: boolean;
  typing: boolean;
  search: string;
  timeZone: string;
  now: Date;
}

const ConversationRow = memo(function ConversationRow({ conversation: c, selected, typing, search, timeZone, now }: RowProps) {
  const t = useT();
  const unread = c.unreadCount > 0;
  const preview = typing
    ? t('chat.inbox.typing')
    : c.lastMessagePreview
      ? c.lastMessageSenderType && c.lastMessageSenderType !== 'patient'
        ? t('chat.inbox.previewTeam', { text: c.lastMessagePreview })
        : c.lastMessagePreview
      : t('chat.inbox.noMessages');
  const time = c.lastMessageAt ? listTimeLabel(c.lastMessageAt, timeZone, now, t('chat.time.yesterday')) : '';

  return (
    <li>
      <Link
        to={{ pathname: staffConversationPath(c.id), search }}
        aria-current={selected ? 'page' : undefined}
        className={cn(
          'flex gap-2.5 rounded-[1rem] px-2.5 py-2.5 outline-none transition-colors focus-visible:ring-2 focus-visible:ring-primary',
          selected ? 'bg-surface-muted' : 'hover:bg-surface-muted/60',
        )}
      >
        <Avatar name={c.patient.name} src={c.patient.avatarUrl} size="md" className="size-10 text-[0.8125rem]" decorative />
        <div className="min-w-0 flex-1">
          <div className="flex items-baseline gap-2">
            <p className="min-w-0 flex-1 truncate text-[0.9375rem] font-bold leading-5">{c.patient.name}</p>
            {time ? (
              <time dateTime={c.lastMessageAt ? toDate(c.lastMessageAt).toISOString() : undefined} className="shrink-0 text-[0.75rem] leading-5 text-text-muted">
                {time}
              </time>
            ) : null}
          </div>
          <p className={cn('mt-0.5 truncate text-[0.875rem] leading-[1.125rem]', typing ? 'italic text-text' : 'text-text-muted', unread && !typing && 'text-text')}>
            {preview}
          </p>
          <div className="mt-1.5 flex min-w-0 items-center gap-2">
            <ChannelTag channel={c.channel} />
            {c.status === 'closed' ? (
              <span className="inline-flex h-[1.375rem] items-center rounded-full border border-border px-2 text-[0.75rem] font-semibold text-text-muted">
                {t('chat.inbox.closedTag')}
              </span>
            ) : null}
            {unread ? (
              <span className="flex items-center">
                <span className="size-2 rounded-full bg-accent" aria-hidden="true" />
                <span className="sr-only">{t.plural('chat.inbox.unread', c.unreadCount)}</span>
              </span>
            ) : null}
            {c.assignedTo ? (
              <span className="min-w-0 truncate text-[0.75rem] text-text-muted" title={t('chat.inbox.assignedTo', { name: c.assignedTo.name })}>
                {t('chat.inbox.assignedShort', { name: c.assignedTo.name })}
              </span>
            ) : null}
          </div>
        </div>
      </Link>
    </li>
  );
});

function RowSkeleton() {
  return (
    <div className="flex gap-2.5 px-2.5 py-2.5" aria-hidden="true">
      <Skeleton className="size-10 rounded-full" />
      <div className="flex-1 space-y-2 pt-0.5">
        <div className="flex justify-between gap-6">
          <Skeleton className="h-4 w-2/5" />
          <Skeleton className="h-3 w-8" />
        </div>
        <Skeleton className="h-3.5 w-4/5" />
        <Skeleton className="h-5 w-12 rounded-full" />
      </div>
    </div>
  );
}

export interface ConversationListProps {
  params: InboxListParams;
  selectedId?: string;
  typing: Record<string, TypingInfo>;
  /** Query string kept on row links (current filter). */
  search: string;
  onClearFilters?: () => void;
}

/** Inbox rows ordered by last activity, with infinite scroll (`nextCursor`). */
export function ConversationList({ params, selectedId, typing, search, onClearFilters }: ConversationListProps) {
  const t = useT();
  const tz = useTimezone();
  const query = useConversationList(params);
  const rows = useMemo(() => flattenConversations(query.data), [query.data]);
  const sentinel = useRef<HTMLDivElement>(null);
  // Relative labels (“ontem”, “seg”) are recomputed whenever the list data changes.
  const now = useMemo(() => new Date(query.dataUpdatedAt || Date.now()), [query.dataUpdatedAt]);

  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !hasNextPage || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting) && !isFetchingNextPage) void fetchNextPage();
      },
      { rootMargin: '200px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, rows.length]);

  if (query.isPending) {
    return (
      <div className="space-y-[0.6875rem] px-4 pb-4 pt-1">
        <span className="sr-only">{t('chat.inbox.loading')}</span>
        {Array.from({ length: 6 }, (_, i) => (
          <RowSkeleton key={i} />
        ))}
      </div>
    );
  }

  if (query.isError) {
    return <ErrorState compact error={query.error} onRetry={() => void query.refetch()} className="px-5 py-8" />;
  }

  if (rows.length === 0) {
    const filtered = params.q.trim() !== '' || params.filter !== 'all';
    return (
      <EmptyState
        compact
        icon={filtered ? SearchX : Inbox}
        title={t(filtered ? 'chat.inbox.emptyFiltered.title' : 'chat.inbox.empty.title')}
        description={t(filtered ? 'chat.inbox.emptyFiltered.description' : 'chat.inbox.empty.description')}
        action={
          filtered && onClearFilters ? (
            <button type="button" onClick={onClearFilters} className="min-h-11 rounded-full px-4 text-sm font-semibold text-text underline-offset-4 hover:underline">
              {t('chat.inbox.clearFilters')}
            </button>
          ) : undefined
        }
        className="px-5 py-10"
      />
    );
  }

  return (
    <div className="px-4 pb-4 pt-1">
      <ul className="space-y-[0.6875rem]" aria-label={t('chat.inbox.listLabel')}>
        {rows.map((c) => (
          <ConversationRow
            key={c.id}
            conversation={c}
            selected={c.id === selectedId}
            typing={Boolean(typing[c.id])}
            search={search}
            timeZone={tz}
            now={now}
          />
        ))}
      </ul>
      <div ref={sentinel} className="h-px" aria-hidden="true" />
      {isFetchingNextPage ? (
        <div className="flex justify-center py-3">
          <Spinner size="sm" label={t('chat.inbox.loadingMore')} />
        </div>
      ) : hasNextPage ? (
        <div className="flex justify-center pt-2">
          <button type="button" onClick={() => void fetchNextPage()} className="min-h-11 rounded-full px-4 text-sm font-semibold text-text-muted hover:bg-surface-muted hover:text-text">
            {t('chat.inbox.loadMore')}
          </button>
        </div>
      ) : null}
    </div>
  );
}
