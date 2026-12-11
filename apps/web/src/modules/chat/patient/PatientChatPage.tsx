import type { ChatMessage, ChatPublicSettings } from '@jornada/shared';
import { ChevronLeft, MessageCircle, MessagesSquare } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useCurrentUser } from '@/core/auth';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { useModuleSettings } from '@/core/modules';
import { useBootstrap, useTimezone } from '@/core/tenant';
import { ConfirmDialog, EmptyState, ErrorState, useToast } from '@/core/ui';
import { errorMessage } from '@/core/api';
import { chatKeys } from '../api';
import { Composer } from '../components/Composer';
import { MessageList, TypingIndicator } from '../components/MessageList';
import { useAutoMarkRead, useVisualViewport } from '../hooks/dom';
import { patientThreadSource, useDeleteMessage, useMarkThreadRead, usePatientConversation, useThreadMessages } from '../hooks/queries';
import { usePatientChatRealtime, useTypingEmitter } from '../hooks/realtime';
import { useSendMessage } from '../hooks/useSendMessage';
import { teamInitials } from '../lib/format';
import { buildTimeline, flattenMessages } from '../lib/messages';
import { usePendingMessages } from '../lib/pending';
import { useQueryClient } from '@tanstack/react-query';

/**
 * `/mensagens` — the patient's conversation with the clinic team (prototype 3): dark header with
 * back button, team initials, name and hours; WhatsApp notice; day-separated bubbles; composer
 * pinned above the keyboard (visual viewport) and the home indicator.
 */
export default function PatientChatPage() {
  const t = useT();
  const tz = useTimezone();
  const brand = useBootstrap().theme.brand;
  const user = useCurrentUser();
  const toast = useToast();
  const queryClient = useQueryClient();
  const publicSettings = useModuleSettings<Partial<ChatPublicSettings>>('chat');
  const viewport = useVisualViewport();

  const conversationQuery = usePatientConversation();
  const conversation = conversationQuery.data;
  const source = useMemo(() => (conversation ? patientThreadSource(conversation.id) : null), [conversation]);
  const messagesQuery = useThreadMessages(source);
  const pending = usePendingMessages('patient');
  const { send, retry, discard } = useSendMessage(source);
  const markRead = useMarkThreadRead(source);
  const deleteMessage = useDeleteMessage(source);
  const [toDelete, setToDelete] = useState<ChatMessage | null>(null);

  const refetchAll = useCallback(() => {
    void queryClient.invalidateQueries({ queryKey: chatKeys.patient });
  }, [queryClient]);
  const teamTyping = usePatientChatRealtime(chatKeys.patientMessages, refetchAll);
  const typing = useTypingEmitter(null, 'patient', Boolean(conversation));

  // Header data: the resolved team from the API, falling back to the public settings (bootstrap).
  const fallbackName = publicSettings.teamName?.trim() || t('chat.team.fallbackName', { clinic: brand.name });
  const teamName = conversation?.team.name || fallbackName;
  const initials = conversation?.team.initials || publicSettings.teamInitials?.trim() || teamInitials(teamName);
  const hoursLabel = conversation?.team.hoursLabel ?? publicSettings.businessHoursLabel ?? '';
  const notice = conversation ? conversation.whatsappNotice : (publicSettings.whatsappNotice ?? null);
  const allowAttachments = conversation?.allowAttachments ?? publicSettings.allowAttachments ?? true;

  const messages = useMemo(() => flattenMessages(messagesQuery.data), [messagesQuery.data]);
  const entries = useMemo(
    () => buildTimeline({ messages, pending, viewer: 'patient', selfId: user.id, timeZone: tz }),
    [messages, pending, user.id, tz],
  );

  useAutoMarkRead({
    active: Boolean(source) && messagesQuery.isSuccess,
    unread: conversation?.unreadCount ?? 0,
    markRead: () => markRead.mutateAsync(),
  });

  const loading = conversationQuery.isPending || (Boolean(source) && messagesQuery.isPending);
  const loadError = conversationQuery.error ?? messagesQuery.error;

  const confirmDelete = async () => {
    if (!toDelete) return;
    try {
      await deleteMessage.mutateAsync(toDelete.id);
      setToDelete(null);
    } catch (error) {
      toast.error(t('chat.message.deleteError'), errorMessage(error));
    }
  };

  return (
    <div
      className="fixed inset-x-0 top-0 z-20 mx-auto flex h-dvh w-full max-w-[480px] flex-col bg-bg"
      style={{
        height: viewport.height ? `${viewport.height}px` : undefined,
        transform: viewport.offsetTop ? `translateY(${viewport.offsetTop}px)` : undefined,
      }}
    >
      <header className="shrink-0 bg-primary pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pt-safe text-primary-fg">
        <div className="flex items-center gap-3 pb-4 pt-6">
          <Link
            to="/"
            className="flex size-11 shrink-0 items-center justify-center rounded-control transition-colors hover:bg-primary-fg/10"
            aria-label={t('chat.patient.back')}
          >
            <ChevronLeft className="size-6" strokeWidth={2} aria-hidden="true" />
          </Link>
          <span
            className="flex size-11 shrink-0 select-none items-center justify-center rounded-full bg-surface-muted text-[0.9375rem] font-bold text-text"
            aria-hidden="true"
          >
            {initials}
          </span>
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-[0.9375rem] font-bold leading-snug">{teamName}</h1>
            <p className="truncate text-[0.75rem] leading-snug text-primary-fg/70" aria-live="polite">
              {teamTyping ? t('chat.patient.teamTyping') : hoursLabel}
            </p>
          </div>
        </div>
      </header>

      {notice ? (
        <div className="flex shrink-0 items-center gap-2.5 bg-success-soft px-[1.125rem] py-2.5 text-[0.75rem] leading-[1.0625rem] text-success-ink">
          <MessageCircle className="size-3.5 shrink-0" strokeWidth={2} aria-hidden="true" />
          <p className="min-w-0">{notice}</p>
        </div>
      ) : null}

      {loadError && !conversation ? (
        <div className="flex flex-1 items-center justify-center px-6">
          <ErrorState error={loadError} onRetry={() => void conversationQuery.refetch()} />
        </div>
      ) : (
        <MessageList
          entries={entries}
          viewer="patient"
          selfId={user.id}
          timeZone={tz}
          loading={loading}
          error={messagesQuery.error}
          onRetryLoad={() => void messagesQuery.refetch()}
          hasOlder={Boolean(messagesQuery.hasNextPage)}
          loadingOlder={messagesQuery.isFetchingNextPage}
          onLoadOlder={() => {
            if (messagesQuery.hasNextPage && !messagesQuery.isFetchingNextPage) void messagesQuery.fetchNextPage();
          }}
          label={t('chat.patient.logLabel', { team: teamName })}
          contentClassName="pl-[max(1rem,env(safe-area-inset-left))] pr-[max(1rem,env(safe-area-inset-right))] pb-4 pt-[1.125rem]"
          empty={
            <EmptyState
              icon={MessagesSquare}
              title={t('chat.patient.empty.title')}
              description={hoursLabel ? t('chat.patient.empty.descriptionHours', { team: teamName, hours: hoursLabel }) : t('chat.patient.empty.description', { team: teamName })}
            />
          }
          typing={teamTyping ? <TypingIndicator text={t('chat.patient.teamTypingLong', { team: teamName })} /> : null}
          onRetrySend={(clientId) => void retry(clientId)}
          onDiscard={discard}
          onDelete={setToDelete}
        />
      )}

      <Composer
        variant="patient"
        placeholder={t('chat.composer.placeholder')}
        allowAttachments={allowAttachments}
        disabled={!source}
        onSend={(body, files) => {
          send(body, files);
        }}
        onTyping={typing.onInput}
        onStopTyping={typing.stop}
        draftKey="patient"
        keyboardOpen={viewport.keyboardOpen}
        className={cn(!source && 'pointer-events-none')}
      />

      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => (!open ? setToDelete(null) : undefined)}
        title={t('chat.message.deleteTitle')}
        description={t('chat.message.deleteDescription')}
        confirmLabel={t('chat.message.delete')}
        confirmVariant="danger"
        loading={deleteMessage.isPending}
        onConfirm={() => void confirmDelete()}
      />
    </div>
  );
}
