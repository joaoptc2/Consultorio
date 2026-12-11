import { CHAT_MESSAGE_MAX_LENGTH, type ChatQuickReply, ChatQuickReplyCreateBodySchema } from '@jornada/shared';
import { ArrowDown, ArrowUp, MessageSquareText, Pencil, Plus, Trash2 } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { errorMessage, isApiError } from '@/core/api';
import { useT } from '@/core/i18n';
import { Button, Card, ConfirmDialog, Dialog, EmptyState, ErrorState, Input, Skeleton, Textarea, useToast } from '@/core/ui';
import { useQuickReplies, useQuickReplyMutations } from '../hooks/queries';

/** Max quick replies per clinic (API: 409 QUICK_REPLY_LIMIT). */
export const QUICK_REPLY_LIMIT = 100;

/** Moves the item at `index` by `delta` positions and returns the new id order. */
export function moveId(ids: readonly string[], index: number, delta: number): string[] {
  const target = index + delta;
  if (index < 0 || index >= ids.length || target < 0 || target >= ids.length) return [...ids];
  const next = [...ids];
  const [item] = next.splice(index, 1);
  next.splice(target, 0, item!);
  return next;
}

interface EditorState {
  mode: 'create' | 'edit';
  reply?: ChatQuickReply;
}

function QuickReplyDialog({ state, onClose }: { state: EditorState | null; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const { create, update } = useQuickReplyMutations();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [synced, setSynced] = useState<EditorState | null>(null);
  if (synced !== state) {
    setSynced(state);
    setTitle(state?.reply?.title ?? '');
    setBody(state?.reply?.body ?? '');
    setErrors({});
  }
  const saving = create.isPending || update.isPending;

  const submit = async (event?: FormEvent) => {
    event?.preventDefault();
    const parsed = ChatQuickReplyCreateBodySchema.safeParse({ title, body });
    if (!parsed.success) {
      const next: Record<string, string> = {};
      for (const issue of parsed.error.issues) next[String(issue.path[0])] ??= issue.message;
      setErrors(next);
      return;
    }
    try {
      if (state?.mode === 'edit' && state.reply) {
        await update.mutateAsync({ id: state.reply.id, ...parsed.data });
        toast.success(t('chat.quickReplies.saved'));
      } else {
        await create.mutateAsync(parsed.data);
        toast.success(t('chat.quickReplies.created'));
      }
      onClose();
    } catch (error) {
      const fields = isApiError(error) ? error.fieldErrors : {};
      if (fields.title || fields.body) setErrors({ title: fields.title ?? '', body: fields.body ?? '' });
      else toast.error(t('chat.quickReplies.saveError'), errorMessage(error));
    }
  };

  return (
    <Dialog
      open={state !== null}
      onOpenChange={(open) => (!open ? onClose() : undefined)}
      title={state?.mode === 'edit' ? t('chat.quickReplies.editTitle') : t('chat.quickReplies.createTitle')}
      description={t('chat.quickReplies.dialogDescription')}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>
            {t('common.cancel')}
          </Button>
          <Button onClick={() => void submit()} loading={saving}>
            {t('common.save')}
          </Button>
        </>
      }
    >
      <form className="flex flex-col gap-4 pt-2" onSubmit={(e) => void submit(e)} noValidate>
        <Input
          label={t('chat.quickReplies.fieldTitle')}
          value={title}
          maxLength={60}
          placeholder={t('chat.quickReplies.fieldTitlePlaceholder')}
          hint={t('chat.quickReplies.fieldTitleHint')}
          error={errors.title}
          onChange={(e) => setTitle(e.target.value)}
          autoFocus
        />
        <Textarea
          label={t('chat.quickReplies.fieldBody')}
          value={body}
          rows={5}
          maxLength={CHAT_MESSAGE_MAX_LENGTH}
          placeholder={t('chat.quickReplies.fieldBodyPlaceholder')}
          hint={t('chat.quickReplies.fieldBodyHint')}
          error={errors.body}
          onChange={(e) => setBody(e.target.value)}
        />
      </form>
    </Dialog>
  );
}

/**
 * Settings → Mensagens → “Respostas rápidas”: the chips above the team composer. Create, edit,
 * delete and reorder (the order is the chip order). Changes apply immediately.
 */
export function QuickRepliesCard() {
  const t = useT();
  const toast = useToast();
  const query = useQuickReplies();
  const { remove, reorder } = useQuickReplyMutations();
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [toDelete, setToDelete] = useState<ChatQuickReply | null>(null);
  const items = query.data ?? [];
  const atLimit = items.length >= QUICK_REPLY_LIMIT;

  const move = async (index: number, delta: number) => {
    const ids = moveId(
      items.map((r) => r.id),
      index,
      delta,
    );
    try {
      await reorder.mutateAsync(ids);
    } catch (error) {
      toast.error(t('chat.quickReplies.reorderError'), errorMessage(error));
    }
  };

  const confirmDelete = async () => {
    if (!toDelete) return;
    try {
      await remove.mutateAsync(toDelete.id);
      toast.success(t('chat.quickReplies.deleted'));
      setToDelete(null);
    } catch (error) {
      toast.error(t('chat.quickReplies.deleteError'), errorMessage(error));
    }
  };

  return (
    <Card as="section" padding="lg" aria-labelledby="chat-quick-replies-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        {/* 16rem basis: on phones the button wraps below instead of squeezing the text into a column. */}
        <div data-quick-replies-intro className="min-w-0 flex-[1_1_16rem]">
          <h3 id="chat-quick-replies-title" className="text-base font-bold leading-snug">
            {t('chat.quickReplies.title')}
          </h3>
          <p className="mt-1 text-[0.875rem] leading-relaxed text-text-muted">{t('chat.quickReplies.description')}</p>
        </div>
        <Button size="sm" leftIcon={Plus} onClick={() => setEditor({ mode: 'create' })} disabled={atLimit || query.isPending}>
          {t('chat.quickReplies.add')}
        </Button>
      </div>

      <div className="mt-4">
        {query.isPending ? (
          <div className="flex flex-col gap-2" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-[4.5rem]" />
            ))}
          </div>
        ) : query.isError ? (
          <ErrorState compact error={query.error} onRetry={() => void query.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState
            compact
            icon={MessageSquareText}
            title={t('chat.quickReplies.empty.title')}
            description={t('chat.quickReplies.empty.description')}
            className="rounded-input border border-dashed border-border"
          />
        ) : (
          <ol className="flex flex-col divide-y divide-border rounded-input border border-border" aria-label={t('chat.quickReplies.title')}>
            {items.map((reply, index) => (
              <li key={reply.id} className="flex items-start gap-3 px-3 py-3 sm:px-4">
                <div className="flex shrink-0 flex-col" role="group" aria-label={t('chat.quickReplies.orderGroup', { title: reply.title })}>
                  <button
                    type="button"
                    onClick={() => void move(index, -1)}
                    disabled={index === 0 || reorder.isPending}
                    className="flex size-8 items-center justify-center rounded-control text-text-muted hover:bg-surface-muted hover:text-text disabled:opacity-30"
                    aria-label={t('chat.quickReplies.moveUp', { title: reply.title })}
                  >
                    <ArrowUp className="size-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void move(index, 1)}
                    disabled={index === items.length - 1 || reorder.isPending}
                    className="flex size-8 items-center justify-center rounded-control text-text-muted hover:bg-surface-muted hover:text-text disabled:opacity-30"
                    aria-label={t('chat.quickReplies.moveDown', { title: reply.title })}
                  >
                    <ArrowDown className="size-4" aria-hidden="true" />
                  </button>
                </div>
                <div className="min-w-0 flex-1 pt-1">
                  <p className="inline-flex max-w-full items-center rounded-control border-[1.5px] border-border px-3 py-1 text-[0.8125rem] font-semibold">
                    <span className="truncate">{reply.title}</span>
                  </p>
                  <p className="mt-1.5 line-clamp-2 whitespace-pre-line text-[0.875rem] leading-snug text-text-muted">{reply.body}</p>
                </div>
                <div className="flex shrink-0 items-center gap-0.5 pt-0.5">
                  <button
                    type="button"
                    onClick={() => setEditor({ mode: 'edit', reply })}
                    className="flex size-10 items-center justify-center rounded-control text-text-muted hover:bg-surface-muted hover:text-text"
                    aria-label={t('chat.quickReplies.edit', { title: reply.title })}
                  >
                    <Pencil className="size-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setToDelete(reply)}
                    className="flex size-10 items-center justify-center rounded-control text-text-muted hover:bg-danger-soft hover:text-danger-ink"
                    aria-label={t('chat.quickReplies.delete', { title: reply.title })}
                  >
                    <Trash2 className="size-4" aria-hidden="true" />
                  </button>
                </div>
              </li>
            ))}
          </ol>
        )}
        {atLimit ? <p className="mt-3 text-[0.8125rem] text-text-muted">{t('chat.quickReplies.limit', { max: QUICK_REPLY_LIMIT })}</p> : null}
      </div>

      <QuickReplyDialog state={editor} onClose={() => setEditor(null)} />
      <ConfirmDialog
        open={toDelete !== null}
        onOpenChange={(open) => (!open ? setToDelete(null) : undefined)}
        title={t('chat.quickReplies.deleteTitle')}
        description={toDelete ? t('chat.quickReplies.deleteDescription', { title: toDelete.title }) : undefined}
        confirmLabel={t('common.delete')}
        confirmVariant="danger"
        loading={remove.isPending}
        onConfirm={() => void confirmDelete()}
      />
    </Card>
  );
}
