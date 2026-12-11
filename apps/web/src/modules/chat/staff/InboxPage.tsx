import type { ChatConversationDetail, ChatConversationSummary } from '@jornada/shared';
import { useQueryClient } from '@tanstack/react-query';
import * as RadixMenu from '@radix-ui/react-dropdown-menu';
import { Check, ChevronLeft, ListFilter, MessagesSquare, Search, SearchX, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useLocation, useParams, useSearchParams } from 'react-router';
import { isApiError } from '@/core/api';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { Card, EmptyState, ErrorState, PageSpinner, Sheet, Skeleton, useDebouncedValue } from '@/core/ui';
import { type InboxFilter, type InboxListParams, STAFF_INBOX_PATH, chatKeys, staffConversationPath } from '../api';
import { useChatStats, useConversation, useConversationByPatient } from '../hooks/queries';
import { useStaffInboxRealtime } from '../hooks/realtime';
import type { ConversationsData } from '../lib/messages';
import { ConversationList } from './ConversationList';
import { ConversationThread } from './ConversationThread';
import { PatientPanel } from './PatientPanel';

/** URL filter values (`?filtro=`) → API filter. */
export const INBOX_FILTERS: readonly InboxFilter[] = ['all', 'unread', 'awaiting', 'mine', 'closed'];

export function parseInboxFilter(value: string | null): InboxFilter {
  return (INBOX_FILTERS as readonly string[]).includes(value ?? '') ? (value as InboxFilter) : 'all';
}

/** What the splat after `/painel/mensagens/` points to. */
export type InboxRoute = { kind: 'list' } | { kind: 'conversation'; id: string } | { kind: 'patient'; patientId: string };

export function parseInboxRoute(splat: string | undefined): InboxRoute {
  const parts = (splat ?? '').split('/').filter(Boolean);
  if (parts[0] === 'paciente') return parts[1] ? { kind: 'patient', patientId: parts[1] } : { kind: 'list' };
  if (parts[0]) return { kind: 'conversation', id: parts[0] };
  return { kind: 'list' };
}

/**
 * Full-height grid under the staff layout: cancels part of the main padding so the three cards sit
 * 24px from the edges (prototype 7) and the page itself never scrolls.
 */
const PAGE_HEIGHT =
  '-mb-5 h-[calc(100dvh-3.75rem-env(safe-area-inset-top)-2.75rem-env(safe-area-inset-bottom))] min-h-[26rem] ' +
  'lg:-mx-3.5 lg:-mt-2 lg:mb-[calc(-1rem-env(safe-area-inset-bottom))] lg:h-[calc(100dvh-3rem)]';

/** Inbox row of the cached lists, used as a placeholder while the detail loads. */
function cachedSummary(queryClient: ReturnType<typeof useQueryClient>, id: string | undefined): ChatConversationDetail | undefined {
  if (!id) return undefined;
  for (const [, data] of queryClient.getQueriesData<ConversationsData>({ queryKey: chatKeys.conversations })) {
    const row: ChatConversationSummary | undefined = data?.pages?.flatMap((p) => p.items).find((c) => c.id === id);
    if (row) return { ...row, patient: { ...row.patient, email: '', phone: null } };
  }
  return undefined;
}

const headerIconButton =
  'relative -my-1 flex size-10 shrink-0 items-center justify-center rounded-control text-text-muted transition-colors hover:bg-surface-muted hover:text-text ' +
  'data-[state=open]:bg-surface-muted data-[state=open]:text-text';

/**
 * Filter menu of the list header (the prototype has only the title there, so filters live behind
 * an icon; the active one shows as a removable pill under the title).
 */
function FilterMenu({ value, onChange }: { value: InboxFilter; onChange: (f: InboxFilter) => void }) {
  const t = useT();
  const stats = useChatStats();
  const counts: Partial<Record<InboxFilter, number>> = {
    unread: stats.data?.unreadConversations,
    awaiting: stats.data?.awaitingReply,
  };
  const active = value !== 'all';
  return (
    <RadixMenu.Root modal={false}>
      <RadixMenu.Trigger className={cn(headerIconButton, active && 'text-text')} aria-label={t('chat.inbox.filters')}>
        <ListFilter className="size-5" aria-hidden="true" />
        {active ? <span className="absolute right-2 top-2 size-2 rounded-full bg-accent ring-2 ring-surface" aria-hidden="true" /> : null}
      </RadixMenu.Trigger>
      <RadixMenu.Portal>
        <RadixMenu.Content
          align="end"
          sideOffset={6}
          className="z-50 min-w-56 rounded-input border border-border bg-surface p-1.5 text-text shadow-xl animate-[jr-fade-in_120ms_ease-out]"
        >
          <RadixMenu.Label className="eyebrow px-3 pb-1.5 pt-2 text-[0.625rem] text-text-muted">{t('chat.inbox.filters')}</RadixMenu.Label>
          <RadixMenu.RadioGroup value={value} onValueChange={(next) => onChange(parseInboxFilter(next))}>
            {INBOX_FILTERS.map((filter) => {
              const count = counts[filter];
              return (
                <RadixMenu.RadioItem
                  key={filter}
                  value={filter}
                  className="flex min-h-10 cursor-pointer select-none items-center gap-2.5 rounded-[min(0.6rem,var(--jr-radius-input))] px-3 text-sm font-medium text-text outline-none data-[highlighted]:bg-surface-muted"
                >
                  <span className="flex size-4 shrink-0 items-center justify-center">
                    <RadixMenu.ItemIndicator>
                      <Check className="size-4" aria-hidden="true" />
                    </RadixMenu.ItemIndicator>
                  </span>
                  <span className="min-w-0 flex-1">{t(`chat.inbox.filter.${filter}`)}</span>
                  {count ? (
                    <span className="min-w-5 rounded-full bg-accent px-1.5 text-center text-[0.6875rem] font-bold leading-5 text-accent-fg">
                      {count > 99 ? '99+' : count}
                    </span>
                  ) : null}
                </RadixMenu.RadioItem>
              );
            })}
          </RadixMenu.RadioGroup>
        </RadixMenu.Content>
      </RadixMenu.Portal>
    </RadixMenu.Root>
  );
}

function ThreadPlaceholder() {
  const t = useT();
  return (
    <div className="flex flex-1 items-center justify-center bg-bg/50">
      <EmptyState icon={MessagesSquare} title={t('chat.inbox.select.title')} description={t('chat.inbox.select.description')} />
    </div>
  );
}

function ThreadSkeleton() {
  return (
    <div className="flex flex-1 flex-col" aria-hidden="true">
      <div className="flex items-center gap-3 border-b border-border px-5 py-[1.125rem]">
        <div className="flex-1 space-y-2">
          <Skeleton className="h-5 w-40" />
          <Skeleton className="h-4 w-56" />
        </div>
        <Skeleton className="h-5 w-14 rounded-full" />
      </div>
      <div className="flex-1 bg-bg/50" />
    </div>
  );
}

/** `/painel/mensagens/paciente/:patientId` — opens (or creates) the patient's conversation. */
function PatientConversationRedirect({ patientId }: { patientId: string }) {
  const t = useT();
  const location = useLocation();
  const query = useConversationByPatient(patientId);
  if (query.data) return <Navigate to={{ pathname: staffConversationPath(query.data.id), search: location.search }} replace />;
  if (query.isError) {
    return (
      <Card padding="none" className="mx-auto mt-8 max-w-lg">
        <ErrorState
          title={isApiError(query.error) && query.error.status === 404 ? t('chat.inbox.patientNotFound') : undefined}
          error={query.error}
          onRetry={() => void query.refetch()}
        />
        <div className="flex justify-center pb-8">
          <Link to={STAFF_INBOX_PATH} className="inline-flex min-h-11 items-center gap-1 rounded-control px-4 text-sm font-semibold text-text hover:bg-surface-muted">
            <ChevronLeft className="size-4" aria-hidden="true" />
            {t('chat.inbox.backToInbox')}
          </Link>
        </div>
      </Card>
    );
  }
  return <PageSpinner />;
}

/**
 * `/painel/mensagens/*` — team inbox (prototype 7): conversation list with filters and search,
 * the selected conversation and the patient column. Below `xl` the patient column becomes a sheet;
 * below `md` list and conversation are stacked (one at a time, with a back button).
 */
export default function InboxPage() {
  const params = useParams();
  const route = parseInboxRoute(params['*']);
  if (route.kind === 'patient') return <PatientConversationRedirect patientId={route.patientId} />;
  return <Inbox selectedId={route.kind === 'conversation' ? route.id : undefined} />;
}

function Inbox({ selectedId }: { selectedId?: string }) {
  const t = useT();
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const filter = parseInboxFilter(searchParams.get('filtro'));
  const urlQ = searchParams.get('q') ?? '';
  const [qInput, setQInput] = useState(urlQ);
  const [searchOpen, setSearchOpen] = useState(urlQ !== '');
  const searchRef = useRef<HTMLInputElement>(null);
  const debouncedQ = useDebouncedValue(qInput.trim(), 300);
  const [patientSheet, setPatientSheet] = useState(false);

  // Keep the URL in sync with the debounced search text.
  useEffect(() => {
    if (debouncedQ === urlQ.trim()) return;
    setSearchParams(
      (prev) => {
        const next = new URLSearchParams(prev);
        if (debouncedQ) next.set('q', debouncedQ);
        else next.delete('q');
        return next;
      },
      { replace: true },
    );
  }, [debouncedQ, urlQ, setSearchParams]);

  const listParams: InboxListParams = useMemo(() => ({ filter, q: urlQ.trim() }), [filter, urlQ]);
  const search = searchParams.toString() ? `?${searchParams.toString()}` : '';
  const typing = useStaffInboxRealtime();

  const detail = useConversation(selectedId);
  const placeholder = useMemo(() => cachedSummary(queryClient, selectedId), [queryClient, selectedId]);
  const conversation = detail.data ?? placeholder;

  const setFilter = (next: InboxFilter) =>
    setSearchParams(
      (prev) => {
        const p = new URLSearchParams(prev);
        if (next === 'all') p.delete('filtro');
        else p.set('filtro', next);
        return p;
      },
      { replace: true },
    );

  const clearFilters = () => {
    setQInput('');
    setSearchOpen(false);
    setSearchParams(new URLSearchParams(), { replace: true });
  };

  const toggleSearch = () => {
    if (searchOpen) {
      setQInput('');
      setSearchOpen(false);
    } else {
      setSearchOpen(true);
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  };

  const notFound = selectedId && detail.isError && isApiError(detail.error) && detail.error.status === 404;

  let threadColumn;
  if (!selectedId) threadColumn = <ThreadPlaceholder />;
  else if (conversation && !notFound) {
    threadColumn = (
      <ConversationThread
        key={conversation.id}
        conversation={conversation}
        variant="inbox"
        backTo={`${STAFF_INBOX_PATH}${search}`}
        onShowPatient={() => setPatientSheet(true)}
        className="flex-1"
      />
    );
  } else if (detail.isError) {
    threadColumn = (
      <div className="flex flex-1 flex-col items-center justify-center">
        <ErrorState
          title={notFound ? t('chat.inbox.notFound.title') : undefined}
          description={notFound ? t('chat.inbox.notFound.description') : undefined}
          error={detail.error}
          onRetry={notFound ? undefined : () => void detail.refetch()}
        />
        <Link
          to={`${STAFF_INBOX_PATH}${search}`}
          className="mb-8 inline-flex min-h-11 items-center gap-1 rounded-control px-4 text-sm font-semibold text-text hover:bg-surface-muted"
        >
          <ChevronLeft className="size-4" aria-hidden="true" />
          {t('chat.inbox.backToInbox')}
        </Link>
      </div>
    );
  } else threadColumn = <ThreadSkeleton />;

  return (
    <div
      className={cn(
        'grid grid-cols-1 gap-4 md:grid-cols-[17.5rem_minmax(0,1fr)] md:gap-[1.125rem] lg:grid-cols-[19rem_minmax(0,1fr)] xl:grid-cols-[19.5rem_minmax(0,1fr)_18.75rem]',
        PAGE_HEIGHT,
      )}
    >
      {/* Conversation list */}
      <Card padding="none" className={cn('min-h-0 flex-col overflow-hidden', selectedId ? 'hidden md:flex' : 'flex')}>
        <div className="shrink-0 px-5 pb-2 pt-2.5">
          <div className="flex h-8 items-center gap-0.5">
            <h1 className="min-w-0 flex-1 truncate text-xl font-bold leading-[1.625rem]">{t('chat.nav')}</h1>
            <button
              type="button"
              onClick={toggleSearch}
              aria-expanded={searchOpen}
              aria-controls="chat-inbox-search"
              className={cn(headerIconButton, searchOpen && 'bg-surface-muted text-text')}
              aria-label={searchOpen ? t('chat.inbox.closeSearch') : t('chat.inbox.search')}
            >
              {searchOpen ? <X className="size-5" aria-hidden="true" /> : <Search className="size-5" aria-hidden="true" />}
            </button>
            <span className="-mr-2.5">
              <FilterMenu value={filter} onChange={setFilter} />
            </span>
          </div>
          {searchOpen ? (
            <div className="relative mt-2.5" id="chat-inbox-search" role="search">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-text-muted" aria-hidden="true" />
              <input
                ref={searchRef}
                type="search"
                value={qInput}
                onChange={(e) => setQInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') toggleSearch();
                }}
                placeholder={t('chat.inbox.searchPlaceholder')}
                aria-label={t('chat.inbox.search')}
                className="h-10 w-full rounded-control border border-border bg-bg pl-10 pr-4 text-base text-text outline-none placeholder:text-[0.875rem] placeholder:text-text-muted focus:border-text-muted focus:ring-[3px] focus:ring-accent/20 sm:text-[0.875rem]"
              />
            </div>
          ) : null}
          {filter !== 'all' ? (
            <div className="mt-2.5 flex">
              <button
                type="button"
                onClick={() => setFilter('all')}
                className="inline-flex h-7 items-center gap-1 rounded-control bg-primary pl-3 pr-2 text-[0.75rem] font-semibold text-primary-fg transition-opacity hover:opacity-90"
                aria-label={t('chat.inbox.removeFilter', { filter: t(`chat.inbox.filter.${filter}`) })}
              >
                {t(`chat.inbox.filter.${filter}`)}
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          ) : null}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <ConversationList params={listParams} selectedId={selectedId} typing={typing} search={search} onClearFilters={clearFilters} />
        </div>
      </Card>

      {/* Conversation */}
      <Card padding="none" className={cn('min-h-0 min-w-0 flex-col overflow-hidden', selectedId ? 'flex' : 'hidden md:flex')}>
        {threadColumn}
      </Card>

      {/* Patient (xl+) */}
      <Card padding="none" className="hidden min-h-0 overflow-y-auto p-5 xl:block">
        {conversation && !notFound ? (
          <PatientPanel key={conversation.id} conversation={conversation} />
        ) : (
          <div className="flex h-full flex-col items-center justify-center text-center text-sm text-text-muted">
            <SearchX className="mb-3 size-6 opacity-60" aria-hidden="true" />
            <p>{t('chat.panel.empty')}</p>
          </div>
        )}
      </Card>

      {conversation && !notFound ? (
        <Sheet open={patientSheet} onOpenChange={setPatientSheet} title={t('chat.panel.title')} side="right" widthClassName="max-w-sm">
          <div className="px-5 pb-6 sm:px-6">
            <PatientPanel conversation={conversation} />
          </div>
        </Sheet>
      ) : null}
    </div>
  );
}
