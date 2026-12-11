import { CHAT_MAX_ATTACHMENTS, CHAT_MESSAGE_MAX_LENGTH, type ChatQuickReply } from '@jornada/shared';
import { FileText, Paperclip, Send, X } from 'lucide-react';
import {
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { formatBytes } from '@/core/lib/format';
import { prefersFinePointer } from '../hooks/dom';
import { ATTACHMENT_ACCEPT, isAcceptedAttachment, isImageMime } from '../lib/format';

/** Unsent text per conversation (kept while navigating between conversations). */
const drafts = new Map<string, string>();

const MAX_TEXTAREA_PX = 132;
const COUNTER_FROM = CHAT_MESSAGE_MAX_LENGTH - 400;

export interface ComposerHandle {
  focus: () => void;
  /** Inserts text (quick reply) at the end of the draft and focuses the field. */
  insert: (text: string) => void;
}

export interface ComposerProps {
  /** `patient`: clip + pill + round send (prototype 3); `staff`: quick replies + pill + “Enviar” (prototype 7). */
  variant: 'patient' | 'staff';
  placeholder: string;
  /** Accessible name of the text field (defaults to the placeholder). */
  label?: string;
  allowAttachments: boolean;
  disabled?: boolean;
  /** Shown instead of the field when disabled. */
  disabledReason?: string;
  onSend: (body: string, files: File[]) => void;
  onTyping?: () => void;
  onStopTyping?: () => void;
  quickReplies?: ChatQuickReply[];
  /** Turns a quick reply body into the text to insert (e.g. fills `{nome}`). */
  fillQuickReply?: (body: string) => string;
  /** Persists the unsent text under this key. */
  draftKey?: string;
  autoFocus?: boolean;
  /** Patient: drop the home-indicator padding while the keyboard is open. */
  keyboardOpen?: boolean;
  className?: string;
}

interface DraftFile {
  id: string;
  file: File;
  previewUrl: string | null;
}

let fileSeq = 0;

function toDraftFile(file: File): DraftFile {
  let previewUrl: string | null = null;
  if (isImageMime(file.type) && typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
    try {
      previewUrl = URL.createObjectURL(file);
    } catch {
      previewUrl = null;
    }
  }
  return { id: `f${++fileSeq}`, file, previewUrl };
}

function revokeDraft(f: DraftFile) {
  if (f.previewUrl && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(f.previewUrl);
}

/** Message composer (text + attachments). Enter sends on desktop; Shift+Enter adds a line. */
export const Composer = forwardRef<ComposerHandle, ComposerProps>(function Composer(
  {
    variant,
    placeholder,
    label,
    allowAttachments,
    disabled = false,
    disabledReason,
    onSend,
    onTyping,
    onStopTyping,
    quickReplies,
    fillQuickReply,
    draftKey,
    autoFocus,
    keyboardOpen,
    className,
  },
  ref,
) {
  const t = useT();
  const inputId = useId();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(() => (draftKey ? (drafts.get(draftKey) ?? '') : ''));
  const [files, setFiles] = useState<DraftFile[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);

  // Switching conversation: load that conversation's draft.
  const [loadedKey, setLoadedKey] = useState(draftKey);
  if (loadedKey !== draftKey) {
    setLoadedKey(draftKey);
    setText(draftKey ? (drafts.get(draftKey) ?? '') : '');
    setFiles([]);
    setFileError(null);
  }

  // Revoke previews of files still in the composer when it unmounts.
  const filesRef = useRef(files);
  filesRef.current = files;
  useEffect(() => () => filesRef.current.forEach(revokeDraft), []);

  const resize = useCallback(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, MAX_TEXTAREA_PX)}px`;
    el.style.overflowY = el.scrollHeight > MAX_TEXTAREA_PX ? 'auto' : 'hidden';
  }, []);
  useLayoutEffect(resize, [text, resize]);

  useEffect(() => {
    if (autoFocus && !disabled && prefersFinePointer()) textareaRef.current?.focus({ preventScroll: true });
  }, [autoFocus, disabled, draftKey]);

  const updateText = (value: string) => {
    setText(value);
    if (draftKey) {
      if (value) drafts.set(draftKey, value);
      else drafts.delete(draftKey);
    }
  };

  const insertText = (insertion: string) => {
    const current = textareaRef.current?.value ?? '';
    const next = current.trim() ? `${current.replace(/\s+$/, '')}\n${insertion}` : insertion;
    updateText(next);
    onTyping?.();
    requestAnimationFrame(() => {
      const el = textareaRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(next.length, next.length);
    });
  };

  useImperativeHandle(ref, () => ({ focus: () => textareaRef.current?.focus(), insert: insertText }));

  const addFiles = (incoming: File[]) => {
    if (incoming.length === 0) return;
    const accepted = incoming.filter(isAcceptedAttachment);
    const room = CHAT_MAX_ATTACHMENTS - files.length;
    const taken = accepted.slice(0, Math.max(0, room));
    if (accepted.length < incoming.length) setFileError(t('chat.composer.fileType'));
    else if (taken.length < accepted.length) setFileError(t('chat.composer.fileLimit', { max: CHAT_MAX_ATTACHMENTS }));
    else setFileError(null);
    if (taken.length > 0) setFiles((list) => [...list, ...taken.map(toDraftFile)]);
  };

  const removeFile = (id: string) => {
    setFiles((list) => {
      const target = list.find((f) => f.id === id);
      if (target) revokeDraft(target);
      return list.filter((f) => f.id !== id);
    });
    setFileError(null);
  };

  const length = text.trim().length;
  const tooLong = length > CHAT_MESSAGE_MAX_LENGTH;
  const canSend = !disabled && !tooLong && (length > 0 || files.length > 0);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    if (!canSend) {
      // The send button stays dark like the prototype (aria-disabled): an empty send focuses the field.
      if (!disabled) textareaRef.current?.focus({ preventScroll: true });
      return;
    }
    // The pending message keeps its own previews: hand over the File objects only.
    filesRef.current.forEach(revokeDraft);
    onSend(text, files.map((f) => f.file));
    updateText('');
    setFiles([]);
    setFileError(null);
    onStopTyping?.();
    textareaRef.current?.focus({ preventScroll: true });
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey || event.altKey || event.nativeEvent.isComposing) return;
    if (!prefersFinePointer() && !event.ctrlKey && !event.metaKey) return;
    event.preventDefault();
    submit();
  };

  const onPaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    if (!allowAttachments) return;
    const pasted = Array.from(event.clipboardData?.files ?? []);
    if (pasted.length > 0) {
      event.preventDefault();
      addFiles(pasted);
    }
  };

  const fileInput = allowAttachments ? (
    <input
      ref={fileInputRef}
      type="file"
      accept={ATTACHMENT_ACCEPT}
      multiple
      className="sr-only"
      tabIndex={-1}
      aria-hidden="true"
      onChange={(e) => {
        addFiles(Array.from(e.target.files ?? []));
        e.target.value = '';
      }}
    />
  ) : null;

  const attachButton = (extra: string) =>
    allowAttachments ? (
      <button
        type="button"
        onClick={() => fileInputRef.current?.click()}
        disabled={disabled || files.length >= CHAT_MAX_ATTACHMENTS}
        className={cn('flex shrink-0 items-center justify-center rounded-control transition-colors disabled:opacity-50', extra)}
        aria-label={t('chat.composer.attach')}
        title={t('chat.composer.attach')}
      >
        <Paperclip className="size-[1.375rem]" strokeWidth={1.75} aria-hidden="true" />
      </button>
    ) : null;

  const textarea = (
    <textarea
      ref={textareaRef}
      id={inputId}
      rows={1}
      value={text}
      onChange={(e) => {
        updateText(e.target.value);
        onTyping?.();
      }}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      onBlur={() => onStopTyping?.()}
      placeholder={placeholder}
      aria-label={label ?? placeholder}
      aria-invalid={tooLong || undefined}
      disabled={disabled}
      maxLength={CHAT_MESSAGE_MAX_LENGTH + 200}
      enterKeyHint={variant === 'patient' ? 'enter' : 'send'}
      // 16px typed text avoids the iOS zoom-on-focus; the placeholder keeps the prototype size.
      className="block max-h-[8.25rem] min-h-11 w-full resize-none bg-transparent px-[1.0625rem] py-[0.6875rem] text-base leading-[1.375rem] text-text outline-none placeholder:truncate placeholder:text-[0.875rem] placeholder:text-text-muted disabled:cursor-not-allowed"
    />
  );

  const pillClasses =
    'flex min-w-0 flex-1 items-end rounded-[min(1.375rem,var(--jr-radius-control))] border border-border bg-bg transition-[border-color,box-shadow] ' +
    'focus-within:border-text-muted focus-within:ring-[3px] focus-within:ring-accent/20';

  const filesRow =
    files.length > 0 ? (
      <ul className="scrollbar-none -mx-1 mb-2.5 flex gap-2 overflow-x-auto px-1 pb-0.5" aria-label={t('chat.composer.attachments')}>
        {files.map((f) => (
          <li key={f.id} className="relative shrink-0">
            {f.previewUrl ? (
              <img src={f.previewUrl} alt={f.file.name} className="size-16 rounded-[min(0.75rem,var(--jr-radius-input))] border border-border object-cover" />
            ) : (
              <div className="flex h-16 w-44 items-center gap-2 rounded-[min(0.75rem,var(--jr-radius-input))] border border-border bg-surface-muted px-2.5">
                <FileText className="size-5 shrink-0 text-accent-ink" aria-hidden="true" />
                <span className="min-w-0">
                  <span className="block truncate text-xs font-semibold">{f.file.name}</span>
                  <span className="block text-[0.6875rem] text-text-muted">{formatBytes(f.file.size)}</span>
                </span>
              </div>
            )}
            <button
              type="button"
              onClick={() => removeFile(f.id)}
              className="absolute -right-1.5 -top-1.5 flex size-6 items-center justify-center rounded-control bg-primary text-primary-fg ring-2 ring-surface"
              aria-label={t('chat.composer.removeFile', { name: f.file.name })}
            >
              <X className="size-3.5" aria-hidden="true" />
            </button>
          </li>
        ))}
      </ul>
    ) : null;

  const feedback =
    fileError || length > COUNTER_FROM ? (
      <div className="mb-2 flex items-center justify-between gap-3 px-1 text-xs" aria-live="polite">
        <span className="font-medium text-danger-ink">{fileError}</span>
        {length > COUNTER_FROM ? (
          <span className={cn('tabular-nums', tooLong ? 'font-semibold text-danger-ink' : 'text-text-muted')}>
            {t('chat.composer.counter', { count: length.toLocaleString('pt-BR'), max: CHAT_MESSAGE_MAX_LENGTH.toLocaleString('pt-BR') })}
          </span>
        ) : null}
      </div>
    ) : null;

  if (disabled && disabledReason) {
    return (
      <div className={cn('border-t border-border bg-surface px-4 py-4 text-center text-sm text-text-muted', className)}>{disabledReason}</div>
    );
  }

  if (variant === 'patient') {
    return (
      <form
        onSubmit={submit}
        className={cn(
          'shrink-0 border-t border-border bg-surface pl-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] pt-3',
          keyboardOpen ? 'pb-3' : 'pb-[max(1.5rem,env(safe-area-inset-bottom))]',
          className,
        )}
      >
        {fileInput}
        {filesRow}
        {feedback}
        <div className="flex items-end gap-2">
          {attachButton('size-11 border border-border bg-surface text-text hover:bg-surface-muted')}
          <div className={pillClasses}>{textarea}</div>
          <button
            type="submit"
            disabled={disabled}
            aria-disabled={!canSend || undefined}
            className="flex size-11 shrink-0 items-center justify-center rounded-control bg-primary text-primary-fg transition-opacity hover:opacity-90 disabled:opacity-60 aria-disabled:hover:opacity-100"
            aria-label={t('chat.composer.send')}
          >
            <Send className="size-[1.375rem] -translate-x-px translate-y-px" strokeWidth={1.75} aria-hidden="true" />
          </button>
        </div>
      </form>
    );
  }

  return (
    <form onSubmit={submit} className={cn('shrink-0 border-t border-border bg-surface px-4 pb-4 pt-3', className)}>
      {fileInput}
      {quickReplies && quickReplies.length > 0 ? (
        <div className="scrollbar-none -mx-4 mb-2.5 flex gap-1.5 overflow-x-auto px-4" role="group" aria-label={t('chat.quickReplies.label')}>
          {quickReplies.map((reply) => (
            <button
              key={reply.id}
              type="button"
              disabled={disabled}
              onClick={() => insertText(fillQuickReply ? fillQuickReply(reply.body) : reply.body)}
              title={reply.body}
              aria-label={t('chat.quickReplies.insert', { title: reply.title })}
              className="h-[2.125rem] shrink-0 whitespace-nowrap rounded-control border-[1.5px] border-border bg-surface px-3 text-[0.75rem] font-semibold text-text transition-colors hover:border-text/30 hover:bg-surface-muted disabled:opacity-50"
            >
              {reply.title}
            </button>
          ))}
        </div>
      ) : null}
      {filesRow}
      {feedback}
      <div className="flex items-end gap-2">
        <div className={pillClasses}>
          {textarea}
          {attachButton('mb-1 mr-1 size-9 text-text-muted hover:bg-surface-muted hover:text-text')}
        </div>
        <button
          type="submit"
          disabled={disabled}
          aria-disabled={!canSend || undefined}
          className="inline-flex h-11 shrink-0 items-center justify-center rounded-control bg-primary px-5 text-[0.8125rem] font-bold text-primary-fg transition-opacity hover:opacity-90 disabled:opacity-60 aria-disabled:hover:opacity-100"
        >
          {t('chat.composer.sendLabel')}
        </button>
      </div>
    </form>
  );
});
