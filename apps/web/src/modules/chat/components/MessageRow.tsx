import { CHAT_DELETE_WINDOW_HOURS, type ChatMessage, type ChatMessageDelivery } from '@jornada/shared';
import { Check, CheckCheck, Clock3, MoreHorizontal, RotateCcw, Trash2, TriangleAlert } from 'lucide-react';
import * as RadixMenu from '@radix-ui/react-dropdown-menu';
import { memo, useState } from 'react';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { formatTime } from '@/core/lib/format';
import { type PendingMessageView, type Side, type TimelineEntry, type Viewer, canDeleteMessage } from '../lib/messages';
import { Attachments, type AttachmentView } from './Attachments';
import { MessageText } from './MessageText';

export interface MessageRowProps {
  entry: Extract<TimelineEntry, { type: 'message' } | { type: 'pending' }>;
  viewer: Viewer;
  selfId: string | null;
  /** Short name of the current user (staff meta of pending messages: “Ana · Enviando…”). */
  selfShortName?: string;
  timeZone: string;
  onRetry?: (clientId: string) => void;
  onDiscard?: (clientId: string) => void;
  onDelete?: (message: ChatMessage) => void;
}

function messageAttachments(message: ChatMessage): AttachmentView[] {
  return message.attachments.map((a) => ({ id: a.id, name: a.name, mime: a.mime, size: a.size, url: a.url }));
}

function pendingAttachments(pending: PendingMessageView): AttachmentView[] {
  return pending.files.map((f) => ({ id: f.localId, name: f.name, mime: f.mime, size: f.size, url: f.previewUrl, progress: f.progress }));
}

/**
 * Bubble corners (prototypes 3 and 7): rounded everywhere except the bottom corner on the sender's
 * side (incoming → bottom-left, own → bottom-right), where the time/meta line sits.
 */
const bubbleRadius = (viewer: Viewer, side: Side) =>
  cn(viewer === 'patient' ? 'rounded-[min(1.125rem,var(--jr-radius-card))]' : 'rounded-[min(1rem,var(--jr-radius-card))]', side === 'in' ? 'rounded-bl-[min(0.25rem,var(--jr-radius-card))]' : 'rounded-br-[min(0.25rem,var(--jr-radius-card))]');

const DELIVERY_LABEL_KEYS = {
  queued: 'chat.delivery.queued',
  sent: 'chat.delivery.sent',
  delivered: 'chat.delivery.delivered',
  read: 'chat.delivery.read',
} as const;

/**
 * Delivery through the external channel (staff, outgoing messages): ✓ sent, ✓✓ delivered, ✓✓ in
 * `info` read, “Falhou” in `danger`, “Só no app” when it was not sent externally (e.g. outside the
 * 24h window). Icons are decorative; the state is in the accessible label (and the tooltip).
 */
export function DeliveryTicks({ delivery, channelLabel }: { delivery: ChatMessageDelivery; channelLabel: string }) {
  const t = useT();
  const vars = { channel: channelLabel };
  if (delivery.status === 'failed') {
    // The reason (pt-BR text from the channel module, e.g. “Fora da janela de 24 horas…”) and the
    // provider code go in the tooltip AND in the screen-reader text.
    const detail = delivery.error?.title || delivery.error?.detail;
    const code = delivery.error?.code;
    const reason = [detail, code ? t('chat.delivery.errorCode', { code }) : null].filter(Boolean).join(' ');
    const label = reason ? `${t('chat.delivery.failedLabel', vars)} ${t('chat.delivery.failedReason', { reason })}` : t('chat.delivery.failedLabel', vars);
    return (
      <span className="inline-flex items-center gap-0.5 font-semibold text-danger-ink" title={label} data-delivery="failed">
        <TriangleAlert className="size-3" aria-hidden="true" />
        <span aria-hidden="true">{t('chat.delivery.failed')}</span>
        <span className="sr-only">{label}</span>
      </span>
    );
  }
  if (delivery.status === 'skipped') {
    const label = delivery.reason === 'window_closed' ? t('chat.delivery.skippedWindow', vars) : t('chat.delivery.skippedLabel', vars);
    return (
      <span className="inline-flex items-center text-text-muted" title={label} data-delivery="skipped">
        <span aria-hidden="true">{t('chat.delivery.skipped')}</span>
        <span className="sr-only">{label}</span>
      </span>
    );
  }
  const label = t(DELIVERY_LABEL_KEYS[delivery.status], vars);
  const Icon = delivery.status === 'queued' ? Clock3 : delivery.status === 'sent' ? Check : CheckCheck;
  return (
    <span
      role="img"
      aria-label={label}
      title={label}
      data-delivery={delivery.status}
      className={cn('inline-flex items-center', delivery.status === 'read' ? 'text-info-ink' : 'text-text-muted')}
    >
      <Icon className="size-3.5" strokeWidth={2.25} aria-hidden="true" />
    </span>
  );
}

/** Kebab with “Apagar mensagem” for the author's own recent messages. */
function MessageMenu({ onDelete, visible }: { onDelete: () => void; visible: boolean }) {
  const t = useT();
  return (
    <RadixMenu.Root modal={false}>
      <RadixMenu.Trigger
        className={cn(
          'flex size-9 shrink-0 items-center justify-center self-center rounded-control text-text-muted transition-opacity hover:bg-surface-muted hover:text-text',
          'focus-visible:opacity-100 data-[state=open]:opacity-100 group-hover:opacity-100',
          visible ? 'opacity-100' : 'opacity-0',
        )}
        aria-label={t('chat.message.actions')}
        onClick={(e) => e.stopPropagation()}
      >
        <MoreHorizontal className="size-[1.125rem]" aria-hidden="true" />
      </RadixMenu.Trigger>
      <RadixMenu.Portal>
        <RadixMenu.Content
          align="end"
          sideOffset={4}
          className="z-50 min-w-44 rounded-input border border-border bg-surface p-1.5 text-text shadow-xl animate-[jr-fade-in_120ms_ease-out]"
        >
          <RadixMenu.Item
            onSelect={onDelete}
            className="flex min-h-10 cursor-pointer select-none items-center gap-2.5 rounded-[min(0.6rem,var(--jr-radius-input))] px-3 text-sm font-medium text-danger-ink outline-none data-[highlighted]:bg-surface-muted"
          >
            <Trash2 className="size-4" aria-hidden="true" />
            {t('chat.message.delete')}
          </RadixMenu.Item>
        </RadixMenu.Content>
      </RadixMenu.Portal>
    </RadixMenu.Root>
  );
}

/**
 * One message (server or optimistic). Patient app: team messages on the left in white with the
 * sender label above (“Ana · Atendimento”), own messages on the right in `primary`, time under the
 * bubble. Team inbox: patient on the left, team on the right, “Ana · 09:22” under the bubble.
 */
export const MessageRow = memo(function MessageRow({
  entry,
  viewer,
  selfId,
  selfShortName,
  timeZone,
  onRetry,
  onDiscard,
  onDelete,
}: MessageRowProps) {
  const t = useT();
  const [active, setActive] = useState(false);
  const { side, groupStart } = entry;

  const isPending = entry.type === 'pending';
  const message = entry.type === 'message' ? entry.message : null;
  const pending = entry.type === 'pending' ? entry.pending : null;
  const deleted = Boolean(message?.deletedAt);
  const isSystem = message?.senderType === 'system';
  const body = message ? message.body : (pending?.body ?? '');
  const attachments = message ? (deleted ? [] : messageAttachments(message)) : pendingAttachments(pending!);
  const createdAt = message?.createdAt ?? pending!.createdAt;
  const time = formatTime(createdAt, timeZone);
  const deletable = Boolean(message && onDelete && canDeleteMessage(message, selfId, CHAT_DELETE_WINDOW_HOURS));
  const failed = pending?.status === 'failed';

  // Label above the bubble: patient app, incoming, first of a group.
  const label = viewer === 'patient' && side === 'in' && groupStart && message ? message.senderLabel : null;

  // Meta line under the bubble.
  let meta: string;
  if (pending) {
    const who = viewer === 'staff' && selfShortName ? `${selfShortName} · ` : '';
    meta = failed ? t('chat.message.failed') : `${who}${t('chat.message.sending')}`;
  } else if (viewer === 'staff') {
    const who = message!.kind === 'auto_reply' ? t('chat.message.autoReply') : message!.senderShortName;
    meta = who ? `${who} · ${time}` : time;
  } else {
    meta = time;
  }

  const out = side === 'out';
  const dark = out && !isSystem && !deleted;
  // External channel (WhatsApp): per-bubble marker, plus delivery ticks for the team's own messages.
  // A team message that never went out through the channel (skipped: window closed, module off,
  // no consent…) has no marker — the ticks say “Só no app”; the patient doesn't see the marker
  // on failed ones either (the message only reached the app).
  const deliveryStatus = message && message.senderType !== 'patient' ? message.delivery?.status : undefined;
  const notSentExternally = deliveryStatus === 'skipped' || (viewer === 'patient' && deliveryStatus === 'failed');
  const external = message && message.channel !== 'app' && !deleted && !notSentExternally ? message.channel : null;
  const channelLabel = external ? t(`chat.channel.${external}`) : '';
  const delivery = viewer === 'staff' && message && message.senderType !== 'patient' && !deleted ? (message.delivery ?? null) : null;
  const bubbleClasses = cn(
    'min-w-0 px-[0.9375rem] py-[0.6875rem] text-[0.875rem] leading-5',
    bubbleRadius(viewer, side),
    deleted
      ? 'border border-dashed border-border bg-transparent text-text-muted'
      : dark
        ? 'bg-primary text-primary-fg'
        : isSystem && viewer === 'staff'
          ? 'border border-border bg-surface-muted text-text'
          : 'border border-border bg-surface text-text',
    isPending && !failed && 'opacity-75',
    failed && 'ring-2 ring-danger/40',
  );

  return (
    <div
      className={cn(
        'flex flex-col',
        out ? 'items-end' : 'items-start',
        groupStart ? (viewer === 'patient' ? 'mt-3 first:mt-0' : 'mt-3.5 first:mt-0') : 'mt-2',
      )}
      data-message-id={message?.id}
      onClick={deletable ? () => setActive((v) => !v) : undefined}
    >
      {label ? <p className="mb-1 px-1 text-[0.6875rem] font-semibold leading-tight text-text-muted">{label}</p> : null}
      <div className={cn('group flex w-full items-end gap-1', out ? 'justify-end' : 'justify-start')}>
        {deletable && out ? <MessageMenu visible={active} onDelete={() => onDelete!(message!)} /> : null}
        <div className={cn('flex min-w-0 flex-col', viewer === 'patient' ? 'max-w-[80%]' : 'max-w-[85%] md:max-w-[70%]', out ? 'items-end' : 'items-start')}>
          <div className={bubbleClasses}>
            {deleted ? (
              <p className="italic">{t('chat.message.deleted')}</p>
            ) : (
              <div className="flex flex-col gap-2">
                <Attachments items={attachments} tone={dark ? 'onDark' : 'onLight'} />
                {body ? <MessageText text={body} linkClassName={dark ? 'text-primary-fg' : 'text-text'} /> : null}
              </div>
            )}
          </div>
        </div>
        {deletable && !out ? <MessageMenu visible={active} onDelete={() => onDelete!(message!)} /> : null}
      </div>
      <p
        className={cn(
          'mt-1.5 flex items-center gap-1 px-1 text-[0.625rem] leading-tight',
          failed ? 'font-semibold text-danger-ink' : 'text-text-muted',
        )}
      >
        {isPending && !failed ? <Clock3 className="size-3" aria-hidden="true" /> : null}
        {failed ? <TriangleAlert className="size-3.5" aria-hidden="true" /> : null}
        <span>{meta}</span>
        {external ? (
          <>
            <span aria-hidden="true">·</span>
            <span className="font-semibold" title={t('chat.delivery.via', { channel: channelLabel })}>
              {channelLabel}
            </span>
          </>
        ) : null}
        {delivery ? <DeliveryTicks delivery={delivery} channelLabel={channelLabel || t(`chat.channel.${message!.channel}`)} /> : null}
        {message && viewer === 'patient' && isSystem && message.kind === 'auto_reply' ? (
          <span className="sr-only">{t('chat.message.autoReply')}</span>
        ) : null}
      </p>
      {failed && pending ? (
        <div className="mt-1 flex flex-wrap items-center justify-end gap-1 px-1">
          {pending.error ? <span className="w-full text-right text-xs text-text-muted">{pending.error}</span> : null}
          <button
            type="button"
            onClick={() => onRetry?.(pending.clientId)}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-control px-3 text-xs font-semibold text-text hover:bg-surface-muted"
          >
            <RotateCcw className="size-3.5" aria-hidden="true" />
            {t('chat.message.retry')}
          </button>
          <button
            type="button"
            onClick={() => onDiscard?.(pending.clientId)}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-control px-3 text-xs font-semibold text-text-muted hover:bg-surface-muted hover:text-text"
          >
            <Trash2 className="size-3.5" aria-hidden="true" />
            {t('chat.message.discard')}
          </button>
        </div>
      ) : null}
    </div>
  );
});
