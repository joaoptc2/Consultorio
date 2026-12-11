import type { ChatMessage } from '@jornada/shared';
import { ArrowDown } from 'lucide-react';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { ErrorState, Skeleton, Spinner } from '@/core/ui';
import type { DayLabel } from '../lib/format';
import type { TimelineEntry, Viewer } from '../lib/messages';
import { MessageRow } from './MessageRow';

/** Distance (px) from the bottom under which the list follows new messages. */
const STICK_THRESHOLD = 96;

export interface MessageListProps {
  entries: TimelineEntry[];
  viewer: Viewer;
  selfId: string | null;
  selfShortName?: string;
  timeZone: string;
  loading: boolean;
  error?: unknown;
  onRetryLoad?: () => void;
  hasOlder: boolean;
  loadingOlder: boolean;
  onLoadOlder: () => void;
  /** Shown when loaded and there is no message. */
  empty?: ReactNode;
  /** Typing indicator rendered after the last message. */
  typing?: ReactNode;
  onRetrySend?: (clientId: string) => void;
  onDiscard?: (clientId: string) => void;
  onDelete?: (message: ChatMessage) => void;
  /** Accessible name of the message log. */
  label: string;
  className?: string;
  contentClassName?: string;
}

export function DaySeparator({ label }: { label: DayLabel }) {
  const t = useT();
  const text = label.kind === 'today' ? t('chat.day.today') : label.kind === 'yesterday' ? t('chat.day.yesterday') : label.text;
  return (
    <div className="mb-0.5 mt-6 flex justify-center first:mt-0" role="separator" aria-label={text}>
      <span className="eyebrow text-[0.625rem] text-text-muted" aria-hidden="true">
        {text}
      </span>
    </div>
  );
}

function ListSkeleton({ viewer }: { viewer: Viewer }) {
  const rows: { side: 'in' | 'out'; w: string; h: string }[] = [
    { side: 'in', w: 'w-[68%]', h: 'h-[4.5rem]' },
    { side: 'out', w: 'w-[58%]', h: 'h-14' },
    { side: 'in', w: 'w-[52%]', h: 'h-14' },
    { side: 'out', w: 'w-[40%]', h: 'h-11' },
  ];
  return (
    <div className="flex flex-col gap-5" aria-hidden="true">
      <Skeleton className="mx-auto h-3 w-14" />
      {rows.map((row, i) => (
        <div key={i} className={cn('flex flex-col gap-1.5', row.side === 'out' ? 'items-end' : 'items-start')}>
          {viewer === 'patient' && row.side === 'in' ? <Skeleton className="h-3 w-28" /> : null}
          <Skeleton className={cn('rounded-[min(1.125rem,var(--jr-radius-card))]', row.w, row.h)} />
          <Skeleton className="h-2.5 w-10" />
        </div>
      ))}
    </div>
  );
}

/**
 * Scrollable message log: starts at the bottom, follows new messages while the reader is at the
 * bottom (own messages always), shows a “new messages” pill otherwise, and loads older pages when
 * scrolled to the top, keeping the reading position.
 */
export function MessageList({
  entries,
  viewer,
  selfId,
  selfShortName,
  timeZone,
  loading,
  error,
  onRetryLoad,
  hasOlder,
  loadingOlder,
  onLoadOlder,
  empty,
  typing,
  onRetrySend,
  onDiscard,
  onDelete,
  label,
  className,
  contentClassName,
}: MessageListProps) {
  const t = useT();
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const snapshot = useRef({ scrollHeight: 0, scrollTop: 0 });
  const edges = useRef<{ first: string | null; last: string | null }>({ first: null, last: null });
  const [unseen, setUnseen] = useState(0);

  const messageEntries = entries.filter((e) => e.type !== 'day');
  const firstKey = messageEntries[0]?.key ?? null;
  const lastEntry = messageEntries[messageEntries.length - 1];
  const lastKey = lastEntry?.key ?? null;

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
    stick.current = true;
    setUnseen(0);
  }, []);

  const onScroll = () => {
    const el = scrollRef.current;
    if (!el) return;
    snapshot.current = { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop };
    stick.current = el.scrollHeight - el.scrollTop - el.clientHeight < STICK_THRESHOLD;
    if (stick.current) setUnseen(0);
  };

  // Keep position on prepend, follow on append.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const prev = edges.current;
    edges.current = { first: firstKey, last: lastKey };
    if (!lastKey) return;
    if (prev.last === null) {
      el.scrollTop = el.scrollHeight;
      stick.current = true;
    } else if (prev.first !== firstKey && prev.last === lastKey) {
      // Older page prepended: keep the same message under the reader's eyes.
      el.scrollTop = snapshot.current.scrollTop + (el.scrollHeight - snapshot.current.scrollHeight);
    } else if (prev.last !== lastKey) {
      const own = lastEntry?.type === 'pending' || (lastEntry?.type === 'message' && lastEntry.side === 'out' && lastEntry.message.sender?.id === selfId);
      if (stick.current || own) el.scrollTop = el.scrollHeight;
      else setUnseen((n) => n + 1);
    }
    snapshot.current = { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop };
  }, [firstKey, lastKey, lastEntry, selfId]);

  // Follow size changes (images loading, keyboard opening, typing indicator) while at the bottom.
  useEffect(() => {
    const el = scrollRef.current;
    const content = contentRef.current;
    if (!el || !content || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      if (stick.current) el.scrollTop = el.scrollHeight;
      snapshot.current = { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop };
    });
    observer.observe(el);
    observer.observe(content);
    return () => observer.disconnect();
  }, []);

  // Load older messages when the top sentinel shows up.
  const loadOlder = useRef(onLoadOlder);
  loadOlder.current = onLoadOlder;
  useEffect(() => {
    const root = scrollRef.current;
    const sentinel = sentinelRef.current;
    if (!root || !sentinel || !hasOlder || loadingOlder || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (items) => {
        if (items.some((i) => i.isIntersecting)) loadOlder.current();
      },
      { root, rootMargin: '240px 0px 0px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasOlder, loadingOlder, entries.length]);

  const showEmpty = !loading && !error && messageEntries.length === 0;

  return (
    <div className={cn('relative flex min-h-0 flex-1 flex-col', className)}>
      <div ref={scrollRef} onScroll={onScroll} className="min-h-0 flex-1 overflow-y-auto overscroll-contain" tabIndex={-1}>
        <div ref={contentRef} className={cn('flex min-h-full flex-col', contentClassName)}>
          {loading ? (
            <ListSkeleton viewer={viewer} />
          ) : error && messageEntries.length === 0 ? (
            <ErrorState compact error={error} onRetry={onRetryLoad} className="my-auto" />
          ) : showEmpty ? (
            <div className="my-auto">{empty}</div>
          ) : (
            <>
              <div ref={sentinelRef} aria-hidden="true" />
              {hasOlder ? (
                <div className="flex justify-center pb-4">
                  {loadingOlder ? (
                    <Spinner size="sm" label={t('chat.list.loadingOlder')} className="text-text-muted" />
                  ) : (
                    <button
                      type="button"
                      onClick={() => onLoadOlder()}
                      className="min-h-9 rounded-control px-4 text-xs font-semibold text-text-muted hover:bg-surface-muted hover:text-text"
                    >
                      {t('chat.list.loadOlder')}
                    </button>
                  )}
                </div>
              ) : null}
              <div role="log" aria-label={label} aria-live="polite" className="flex flex-col">
                {entries.map((entry) =>
                  entry.type === 'day' ? (
                    <DaySeparator key={entry.key} label={entry.label} />
                  ) : (
                    <MessageRow
                      key={entry.key}
                      entry={entry}
                      viewer={viewer}
                      selfId={selfId}
                      selfShortName={selfShortName}
                      timeZone={timeZone}
                      onRetry={onRetrySend}
                      onDiscard={onDiscard}
                      onDelete={onDelete}
                    />
                  ),
                )}
              </div>
              {typing}
            </>
          )}
        </div>
      </div>
      {unseen > 0 ? (
        <button
          type="button"
          onClick={() => scrollToBottom(true)}
          className="absolute bottom-3 left-1/2 inline-flex h-9 -translate-x-1/2 items-center gap-1.5 rounded-control bg-primary px-4 text-[0.8125rem] font-semibold text-primary-fg shadow-lg animate-[jr-fade-in_160ms_ease-out]"
        >
          <ArrowDown className="size-4" aria-hidden="true" />
          {t.plural('chat.list.newMessages', unseen)}
        </button>
      ) : null}
    </div>
  );
}

/** “Equipe digitando…” / “Mariana está digitando…” with animated dots. */
export function TypingIndicator({ text, side = 'in' }: { text: string; side?: 'in' | 'out' }) {
  return (
    <div className={cn('mt-3 flex items-center gap-2 px-1 text-xs text-text-muted', side === 'out' && 'justify-end')} role="status">
      <span className="inline-flex items-center gap-1 rounded-[min(1.125rem,var(--jr-radius-card))] border border-border bg-surface px-3 py-2" aria-hidden="true">
        {[0, 1, 2].map((i) => (
          <span key={i} className="size-1.5 animate-pulse rounded-full bg-text-muted" style={{ animationDelay: `${i * 160}ms` }} />
        ))}
      </span>
      <span>{text}</span>
    </div>
  );
}
