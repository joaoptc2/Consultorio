/**
 * Reading task (“Jejum de 8 horas”) in a sheet: Markdown content and “Li e entendi”.
 */
import { BookOpen, CircleCheck, Clock } from 'lucide-react';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { formatDateTime } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import { Button, ErrorState, Notice, Sheet, Skeleton, useToast } from '@/core/ui';
import { useCompleteTask, useMyTask, useUncompleteTask } from '../hooks/patient';
import { Markdown } from '../lib/markdown';

export interface ReadingSheetProps {
  taskId: string | null;
  onClose: () => void;
  readOnly?: boolean;
}

export function ReadingSheet({ taskId, onClose, readOnly = false }: ReadingSheetProps) {
  const t = useT();
  const tz = useTimezone();
  const toast = useToast();
  const query = useMyTask(taskId);
  const complete = useCompleteTask();
  const uncomplete = useUncompleteTask();
  const task = query.data;
  const done = Boolean(task?.completedAt);

  const markRead = async () => {
    if (!task) return;
    try {
      await complete.mutateAsync({ taskId: task.id, phase: task.phase });
      toast.success(t('journey.reading.done'));
      onClose();
    } catch (error) {
      toast.error(t('journey.task.error'), errorMessage(error));
    }
  };

  const markUnread = async () => {
    if (!task) return;
    try {
      await uncomplete.mutateAsync({ taskId: task.id, phase: task.phase });
    } catch (error) {
      toast.error(t('journey.task.error'), errorMessage(error));
    }
  };

  return (
    <Sheet
      open={taskId !== null}
      onOpenChange={(open) => (!open ? onClose() : undefined)}
      title={task?.title ?? t('journey.reading.title')}
      description={task?.description ?? undefined}
      widthClassName="md:max-w-lg"
      footer={
        task && !readOnly ? (
          done ? (
            <Button variant="secondary" onClick={() => void markUnread()} loading={uncomplete.isPending}>
              {t('journey.reading.markUnread')}
            </Button>
          ) : (
            <Button fullWidth size="lg" leftIcon={CircleCheck} onClick={() => void markRead()} loading={complete.isPending}>
              {t('journey.reading.confirm')}
            </Button>
          )
        ) : undefined
      }
    >
      {query.isPending && taskId ? (
        <div className="flex flex-col gap-3 pt-2" aria-busy="true">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-11/12" />
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-4 w-2/3" />
        </div>
      ) : query.isError ? (
        <ErrorState compact error={query.error} onRetry={() => void query.refetch()} />
      ) : task ? (
        <div className="flex flex-col gap-4 pt-1">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[0.8125rem] font-semibold text-text-muted">
            <span className="inline-flex items-center gap-1.5">
              <BookOpen className="size-4" aria-hidden="true" />
              {t('journey.reading.kind')}
            </span>
            {task.estimatedMinutes ? (
              <span className="inline-flex items-center gap-1.5">
                <Clock className="size-4" aria-hidden="true" />
                {t.plural('journey.minutes', task.estimatedMinutes)}
              </span>
            ) : null}
          </div>
          {task.content ? <Markdown source={task.content} /> : <p className="text-[0.9375rem] leading-relaxed">{task.description}</p>}
          {done && task.completedAt ? (
            <Notice tone="success">{t('journey.reading.readAt', { date: formatDateTime(task.completedAt, tz) })}</Notice>
          ) : null}
        </div>
      ) : null}
    </Sheet>
  );
}
