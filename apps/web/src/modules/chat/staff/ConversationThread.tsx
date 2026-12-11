import type { ChatConversationDetail, ChatMessage, ChatPublicSettings } from '@jornada/shared';
import { isModuleKey } from '@jornada/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ArchiveRestore, ArrowUpRight, ChevronLeft, Lock, type LucideIcon, MessagesSquare, MoreHorizontal, PanelRight, UserRoundCheck } from 'lucide-react';
import * as RadixMenu from '@radix-ui/react-dropdown-menu';
import { type ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { errorMessage } from '@/core/api';
import { useAuth, useCurrentUser } from '@/core/auth';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { NARROW_QUERY, useMediaQuery } from '@/core/lib/media';
import { Slot, useModuleEnabled, useModuleSettings } from '@/core/modules';
import { useTimezone } from '@/core/tenant';
import { Button, ConfirmDialog, EmptyState, Switch, useToast } from '@/core/ui';
import { chatKeys, staffConversationPath } from '../api';
import { Composer, type ComposerHandle } from '../components/Composer';
import { MessageList, TypingIndicator } from '../components/MessageList';
import { useAutoMarkRead } from '../hooks/dom';
import {
  staffThreadSource,
  useDeleteMessage,
  useMarkThreadRead,
  useQuickReplies,
  useSetConversationStatus,
  useThreadMessages,
} from '../hooks/queries';
import { useStaffThreadRealtime, useTypingEmitter } from '../hooks/realtime';
import { useSendMessage } from '../hooks/useSendMessage';
import { fillQuickReply, givenName, shortName } from '../lib/format';
import { buildTimeline, flattenMessages } from '../lib/messages';
import { usePendingMessages } from '../lib/pending';
import { AssignDialog } from './AssignDialog';
import { ChannelTag } from './ChannelTag';

export interface ConversationThreadProps {
  conversation: ChatConversationDetail;
  /**
   * `inbox`: middle column of `/painel/mensagens` (the right column has the patient actions from
   * `xl`; below that they move to the header menu). `embedded`: patient record tab.
   */
  variant: 'inbox' | 'embedded';
  /** Stacked navigation (small screens): back to the list. */
  backTo?: string;
  /** Opens the patient panel (inbox below `xl`). */
  onShowPatient?: () => void;
  className?: string;
}

/** “Responder como Ana · Atendimento” — first name + job title, or the short name for doctors. */
export function replyAsLabel(user: { name: string; jobTitle: string | null; role: string }): string {
  if (user.role === 'doctor' || !user.jobTitle) return shortName(user.name);
  return `${givenName(user.name)} · ${user.jobTitle}`;
}

function MenuItem({ icon: Icon, children, onSelect, asChild }: { icon: LucideIcon; children: ReactNode; onSelect?: () => void; asChild?: boolean }) {
  const classes =
    'flex min-h-10 cursor-pointer select-none items-center gap-2.5 rounded-[min(0.6rem,var(--jr-radius-input))] px-3 text-sm font-medium text-text outline-none data-[highlighted]:bg-surface-muted';
  if (asChild) {
    return (
      <RadixMenu.Item asChild className={classes}>
        {children}
      </RadixMenu.Item>
    );
  }
  return (
    <RadixMenu.Item onSelect={onSelect} className={classes}>
      <Icon className="size-4 text-text-muted" aria-hidden="true" />
      {children}
    </RadixMenu.Item>
  );
}

/**
 * One conversation for the team (prototype 7, middle column): header with the patient's name, the
 * procedure line (API `subtitle`) and the “Via app” tag; messages (patient on the left, team on the
 * right with “Ana · 09:22”); quick-reply chips and the composer “Responder como {nome} · {cargo}”.
 * Marks the conversation as read while it is on screen.
 */
export function ConversationThread({ conversation, variant, backTo, onShowPatient, className }: ConversationThreadProps) {
  const t = useT();
  const tz = useTimezone();
  const user = useCurrentUser();
  const { can } = useAuth();
  const toast = useToast();
  const queryClient = useQueryClient();
  const composerRef = useRef<ComposerHandle>(null);
  // Clinic switch “allowAttachments” (public setting): the API refuses attachments when it is off.
  const attachmentsAllowed = useModuleSettings<Partial<ChatPublicSettings>>('chat').allowAttachments !== false;

  const source = useMemo(() => staffThreadSource(conversation.id, conversation.patient.id), [conversation.id, conversation.patient.id]);
  const messagesQuery = useThreadMessages(source);
  const pending = usePendingMessages(source.threadKey);
  const { send, retry, discard } = useSendMessage(source);
  const markRead = useMarkThreadRead(source);
  const deleteMessage = useDeleteMessage(source);
  const setStatus = useSetConversationStatus();
  const quickReplies = useQuickReplies(can('chat.reply'));
  const [toDelete, setToDelete] = useState<ChatMessage | null>(null);
  const [assignOpen, setAssignOpen] = useState(false);
  // “Responder só pelo app” (external-channel conversations), per conversation, not persisted.
  const [appOnlyFor, setAppOnlyFor] = useState<string | null>(null);
  // The app-only switch only makes sense while the channel's module is on and connected (otherwise
  // every reply already stays in the app). Generic: a channel module that reports
  // `settings.connected === false` in the bootstrap (WhatsApp without a connected number) hides it.
  const channelKey = isModuleKey(conversation.channel) ? conversation.channel : 'chat';
  const channelModuleOn = useModuleEnabled(channelKey);
  const channelConnected = useModuleSettings<{ connected?: unknown }>(channelKey).connected !== false;
  const externalChannel = conversation.channel !== 'app' && channelModuleOn && channelConnected;
  const appOnly = externalChannel && appOnlyFor === conversation.id;

  const refetchThread = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: source.messagesKey });
    void queryClient.invalidateQueries({ queryKey: chatKeys.conversation(conversation.id) });
  }, [queryClient, source.messagesKey, conversation.id]);
  const typingInfo = useStaffThreadRealtime(conversation.id, source.messagesKey, refetchThread);
  const typing = useTypingEmitter(conversation.id, 'staff', can('chat.reply'));

  const messages = useMemo(() => flattenMessages(messagesQuery.data), [messagesQuery.data]);
  const entries = useMemo(
    () => buildTimeline({ messages, pending, viewer: 'staff', selfId: user.id, timeZone: tz }),
    [messages, pending, user.id, tz],
  );

  useAutoMarkRead({
    active: messagesQuery.isSuccess,
    unread: conversation.unreadCount,
    markRead: () => markRead.mutateAsync(),
  });

  const patientFirstName = givenName(conversation.patient.name);
  const closed = conversation.status === 'closed';
  const patientDisabled = conversation.patient.status === 'disabled';
  const canReply = can('chat.reply');
  const canAssign = can('chat.assign');

  const toggleStatus = async () => {
    try {
      await setStatus.mutateAsync({ id: conversation.id, status: closed ? 'open' : 'closed' });
      toast.success(closed ? t('chat.thread.reopened') : t('chat.thread.closed'));
    } catch (error) {
      toast.error(t('chat.thread.statusError'), errorMessage(error));
    }
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    try {
      await deleteMessage.mutateAsync(toDelete.id);
      setToDelete(null);
    } catch (error) {
      toast.error(t('chat.message.deleteError'), errorMessage(error));
    }
  };

  // Header menu: every action of the right column for layouts without it.
  const menuInInbox = variant === 'inbox';
  const showMenu = canAssign || canReply || can('patients.read');
  const menu = showMenu ? (
    <RadixMenu.Root modal={false}>
      <RadixMenu.Trigger
        className={cn(
          'flex size-10 shrink-0 items-center justify-center rounded-control text-text-muted hover:bg-surface-muted hover:text-text data-[state=open]:bg-surface-muted',
          menuInInbox && 'xl:hidden',
        )}
        aria-label={t('chat.thread.actions')}
      >
        <MoreHorizontal className="size-5" aria-hidden="true" />
      </RadixMenu.Trigger>
      <RadixMenu.Portal>
        <RadixMenu.Content
          align="end"
          sideOffset={6}
          className="z-50 min-w-56 rounded-input border border-border bg-surface p-1.5 text-text shadow-xl animate-[jr-fade-in_120ms_ease-out]"
        >
          {onShowPatient ? (
            <MenuItem icon={PanelRight} onSelect={onShowPatient}>
              {t('chat.thread.patientDetails')}
            </MenuItem>
          ) : null}
          {canAssign ? (
            <MenuItem icon={UserRoundCheck} onSelect={() => setAssignOpen(true)}>
              {t('chat.assign.action')}
            </MenuItem>
          ) : null}
          {canReply ? (
            <MenuItem icon={closed ? ArchiveRestore : Lock} onSelect={() => void toggleStatus()}>
              {closed ? t('chat.thread.reopen') : t('chat.thread.close')}
            </MenuItem>
          ) : null}
          {variant === 'embedded' ? (
            <MenuItem icon={ArrowUpRight} asChild>
              <Link to={staffConversationPath(conversation.id)}>
                <ArrowUpRight className="size-4 text-text-muted" aria-hidden="true" />
                {t('chat.thread.openInInbox')}
              </Link>
            </MenuItem>
          ) : can('patients.read') ? (
            <MenuItem icon={ArrowUpRight} asChild>
              <Link to={`/painel/pacientes/${encodeURIComponent(conversation.patient.id)}`}>
                <ArrowUpRight className="size-4 text-text-muted" aria-hidden="true" />
                {t('chat.thread.openRecord')}
              </Link>
            </MenuItem>
          ) : null}
        </RadixMenu.Content>
      </RadixMenu.Portal>
    </RadixMenu.Root>
  ) : null;

  // “Responder como Ana · Atendimento” is the field's name; on phones the field is too narrow to show
  // it as a placeholder (it was cut mid-word), so a short one is shown there.
  const replyAs = t('chat.composer.replyAs', { name: replyAsLabel(user) });
  const narrow = useMediaQuery(NARROW_QUERY);
  const placeholder = narrow ? t('chat.composer.replyShort') : replyAs;

  return (
    <section
      className={cn('flex min-h-0 flex-col overflow-hidden', className)}
      aria-label={t('chat.thread.label', { name: conversation.patient.name })}
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-border bg-surface py-3.5 pl-3 pr-4 sm:pl-5 sm:pr-5">
        {backTo ? (
          <Link
            to={backTo}
            className="-ml-1 flex size-10 shrink-0 items-center justify-center rounded-control text-text hover:bg-surface-muted md:hidden"
            aria-label={t('chat.thread.back')}
          >
            <ChevronLeft className="size-6" aria-hidden="true" />
          </Link>
        ) : null}
        <div className={cn('min-w-0 flex-1', !backTo && 'pl-2 sm:pl-0')}>
          {variant === 'embedded' ? (
            <h3 className="truncate text-base font-bold leading-[1.375rem]">{t('chat.tab.title', { name: patientFirstName })}</h3>
          ) : (
            <h2 className="truncate text-base font-bold leading-[1.375rem]">{conversation.patient.name}</h2>
          )}
          {conversation.subtitle ? <p className="mt-0.5 truncate text-[0.75rem] leading-4 text-text-muted">{conversation.subtitle}</p> : null}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {closed ? (
            <span className="inline-flex h-5 items-center rounded-control border border-border px-2 text-[0.625rem] font-bold text-text-muted">
              {t('chat.inbox.closedTag')}
            </span>
          ) : null}
          <ChannelTag channel={conversation.channel} long />
          {menu}
        </div>
      </header>

      <MessageList
        entries={entries}
        viewer="staff"
        selfId={user.id}
        selfShortName={shortName(user.name)}
        timeZone={tz}
        loading={messagesQuery.isPending}
        error={messagesQuery.error}
        onRetryLoad={() => void messagesQuery.refetch()}
        hasOlder={Boolean(messagesQuery.hasNextPage)}
        loadingOlder={messagesQuery.isFetchingNextPage}
        onLoadOlder={() => {
          if (messagesQuery.hasNextPage && !messagesQuery.isFetchingNextPage) void messagesQuery.fetchNextPage();
        }}
        label={t('chat.thread.logLabel', { name: conversation.patient.name })}
        className="bg-bg/50"
        contentClassName="px-4 pb-5 pt-5 sm:px-5"
        empty={
          <EmptyState
            compact
            icon={MessagesSquare}
            title={t('chat.thread.empty.title')}
            description={t('chat.thread.empty.description', { name: patientFirstName })}
          />
        }
        typing={typingInfo ? <TypingIndicator text={t('chat.thread.patientTyping', { name: typingInfo.name ? givenName(typingInfo.name) : patientFirstName })} /> : null}
        onRetrySend={(clientId) => void retry(clientId)}
        onDiscard={discard}
        onDelete={canReply ? setToDelete : undefined}
      />

      {closed && canReply ? (
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-t border-border bg-surface-muted/60 px-4 py-2.5 text-[0.8125rem] text-text-muted sm:px-5">
          <Lock className="size-4 shrink-0" aria-hidden="true" />
          <p className="min-w-0 flex-1">{t('chat.thread.closedNotice')}</p>
          <Button variant="ghost" size="sm" onClick={() => void toggleStatus()} loading={setStatus.isPending}>
            {t('chat.thread.reopen')}
          </Button>
        </div>
      ) : null}

      {canReply ? (
        <Slot
          name="chat.thread.banner"
          props={{ conversation, patient: conversation.patient, appOnly }}
          wrap={(node) => <div className="shrink-0 border-t border-border bg-surface px-4 pt-3 empty:hidden sm:px-5">{node}</div>}
        />
      ) : null}

      {canReply && externalChannel && !patientDisabled ? (
        <div className="shrink-0 border-t border-border bg-surface px-4 py-1.5 sm:px-5 sm:py-2">
          {/* Phones: one line (the hint stays as the switch's accessible description; the banner above says where replies go). */}
          <Switch
            checked={appOnly}
            onCheckedChange={(checked) => setAppOnlyFor(checked ? conversation.id : null)}
            label={t('chat.composer.appOnly')}
            description={t('chat.composer.appOnlyHint', { channel: t(`chat.channel.${conversation.channel}`) })}
            descriptionFrom="sm"
          />
        </div>
      ) : null}

      {canReply ? (
        <Composer
          ref={composerRef}
          variant="staff"
          placeholder={placeholder}
          label={replyAs}
          allowAttachments={attachmentsAllowed && !patientDisabled}
          disabled={patientDisabled}
          disabledReason={patientDisabled ? t('chat.thread.patientDisabled') : undefined}
          onSend={(body, files) => {
            send(body, files, appOnly ? { via: 'app' } : {});
          }}
          onTyping={typing.onInput}
          onStopTyping={typing.stop}
          quickReplies={quickReplies.data}
          fillQuickReply={(body) => fillQuickReply(body, conversation.patient.name)}
          draftKey={`staff:${conversation.id}`}
          autoFocus={variant === 'inbox'}
        />
      ) : (
        <p className="shrink-0 border-t border-border bg-surface px-5 py-4 text-center text-sm text-text-muted">{t('chat.thread.readOnly')}</p>
      )}

      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => (!open ? setToDelete(null) : undefined)}
        title={t('chat.message.deleteTitle')}
        description={t('chat.message.deleteDescriptionStaff')}
        confirmLabel={t('chat.message.delete')}
        confirmVariant="danger"
        loading={deleteMessage.isPending}
        onConfirm={() => void confirmDelete()}
      />
      {canAssign ? <AssignDialog open={assignOpen} onOpenChange={setAssignOpen} conversation={conversation} /> : null}
    </section>
  );
}
