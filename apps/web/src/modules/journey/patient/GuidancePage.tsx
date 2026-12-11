/**
 * `/orientacoes` — patient guidance (prototype 2): procedure eyebrow, “Orientações”, segmented
 * control “Antes da cirurgia | Pós-operatório”, progress card and task cards. `check` tasks toggle
 * in place (optimistic); `reading` tasks open a sheet (“Li e entendi”); `upload` tasks open the
 * camera/file sheet. `?fase=pre|post` selects the phase, `?tarefa=<id>` opens a reading task.
 */
import type { JourneyMeTasksResponse, JourneyTaskDto, JourneyTaskPhase } from '@jornada/shared';
import { Check, ChevronRight, ClipboardList, FileUp, Paperclip } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { Badge, Card, EmptyState, ErrorState, Notice, PageHeader, ProgressBar, SegmentedControl, Skeleton, useToast } from '@/core/ui';
import { PATIENT_EXAMS_PATH } from '../api';
import { useCompleteTask, useMyCurrentCase, useMyTasks, useUncompleteTask } from '../hooks/patient';
import { useJourneyRealtime } from '../hooks/realtime';
import { ReadingSheet } from './ReadingSheet';
import { TaskUploadSheet, type UploadTarget } from './TaskUploadSheet';

function parsePhase(value: string | null): JourneyTaskPhase | null {
  return value === 'pre' || value === 'post' ? value : null;
}

export default function GuidancePage() {
  useJourneyRealtime();
  const t = useT();
  const [params, setParams] = useSearchParams();
  const requested = parsePhase(params.get('fase'));
  const query = useMyTasks(requested);
  const data = query.data;
  const phase: JourneyTaskPhase = requested ?? data?.currentPhase ?? 'pre';
  const readingParam = params.get('tarefa');

  const setPhase = (next: JourneyTaskPhase) =>
    setParams(
      (prev) => {
        const out = new URLSearchParams(prev);
        out.set('fase', next);
        return out;
      },
      { replace: true },
    );

  const closeReading = () =>
    setParams(
      (prev) => {
        const out = new URLSearchParams(prev);
        out.delete('tarefa');
        return out;
      },
      { replace: true },
    );

  const hasCase = Boolean(data?.caseId);

  return (
    <div className="flex flex-col">
      <PageHeader eyebrow={data?.procedureName ?? (query.isPending ? ' ' : undefined)} title={t('journey.guidance.title')} />
      {query.isError ? (
        <Card padding="none" className="mt-6">
          <ErrorState compact error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : !query.isPending && !hasCase ? (
        <Card padding="none" className="mt-6">
          <EmptyState icon={ClipboardList} title={t('journey.guidance.empty.title')} description={t('journey.guidance.empty.description')} />
        </Card>
      ) : (
        <>
          <SegmentedControl
            className="mt-6"
            aria-label={t('journey.guidance.phaseLabel')}
            value={phase}
            onChange={setPhase}
            options={[
              { value: 'pre', label: t('journey.phase.pre') },
              { value: 'post', label: t('journey.phase.post') },
            ]}
          />
          {data && data.phase === phase ? <PhaseTasks data={data} /> : <TasksSkeleton />}
        </>
      )}
      <ReadingSheet taskId={readingParam} onClose={closeReading} readOnly={data?.readOnly} />
    </div>
  );
}

function PhaseTasks({ data }: { data: JourneyMeTasksResponse }) {
  const t = useT();
  const [, setParams] = useSearchParams();
  const [upload, setUpload] = useState<UploadTarget | null>(null);
  const current = useMyCurrentCase();
  const exams = current.data?.case?.id === data.caseId ? current.data?.case?.exams : undefined;
  const progressTitle = data.phase === 'pre' ? t('journey.guidance.progress.pre') : t('journey.guidance.progress.post');

  const openReading = (task: JourneyTaskDto) =>
    setParams(
      (prev) => {
        const out = new URLSearchParams(prev);
        out.set('tarefa', task.id);
        return out;
      },
      { replace: false },
    );

  return (
    <>
      <Card padding="none" className="mt-5 px-5 py-4">
        <div className="mb-3 flex items-baseline justify-between gap-3">
          <h2 className="font-heading text-[0.9375rem] font-bold leading-tight">{progressTitle}</h2>
          <span className="text-[0.9375rem] font-semibold text-text-muted">
            {t('journey.guidance.progress.count', { done: data.progress.done, total: data.progress.total })}
          </span>
        </div>
        <ProgressBar value={data.progress.done} max={data.progress.total} label={progressTitle} className="h-2" />
      </Card>

      {data.readOnly ? (
        <Notice tone="neutral" className="mt-4">
          {t('journey.guidance.readOnly')}
        </Notice>
      ) : null}

      {data.items.length === 0 ? (
        <Card padding="none" className="mt-5">
          <EmptyState compact icon={ClipboardList} title={t('journey.guidance.emptyPhase.title')} description={t('journey.guidance.emptyPhase.description')} />
        </Card>
      ) : (
        <ul className="mt-5 flex flex-col gap-3" aria-label={progressTitle}>
          {data.items.map((task) => (
            <li key={task.id}>
              <TaskCard
                task={task}
                readOnly={data.readOnly}
                onOpenReading={() => openReading(task)}
                onOpenUpload={() => setUpload({ taskId: task.id, title: task.title, description: task.description, phase: task.phase })}
              />
            </li>
          ))}
        </ul>
      )}

      {data.phase === 'pre' && exams && exams.total > 0 ? (
        <Link
          to={PATIENT_EXAMS_PATH}
          className="mt-3 flex min-h-11 items-center gap-3.5 rounded-card border border-border bg-surface p-4 pr-5 transition-colors hover:bg-surface-muted"
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-[min(0.75rem,var(--jr-radius-input))] bg-accent-soft text-accent-ink">
            <FileUp className="size-5" strokeWidth={1.75} aria-hidden="true" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[0.9375rem] font-semibold leading-snug">{t('journey.guidance.examsLink')}</span>
            <span className="block text-[0.8125rem] leading-snug text-text-muted">
              {t('journey.exams.sentOf', { sent: exams.sent, total: exams.total })}
              {exams.toSend > 0 ? ` · ${t.plural('journey.exams.toSendCount', exams.toSend)}` : ''}
            </span>
          </span>
          <ChevronRight className="size-5 shrink-0 text-text-muted" aria-hidden="true" />
        </Link>
      ) : null}

      <TaskUploadSheet target={upload} onClose={() => setUpload(null)} />
    </>
  );
}

/** Rounded-square check mark (prototype): filled dark when done. */
function CheckMark({ checked }: { checked: boolean }) {
  return (
    <span
      className={cn(
        'mt-px flex size-6 shrink-0 items-center justify-center rounded-[min(0.5rem,var(--jr-radius-input))] border-2 transition-colors duration-150',
        checked ? 'border-primary bg-primary text-primary-fg' : 'border-text-muted/45 bg-surface',
      )}
      aria-hidden="true"
    >
      {checked ? <Check className="size-3.5" strokeWidth={3} /> : null}
    </span>
  );
}

function TaskText({ task, done }: { task: JourneyTaskDto; done: boolean }) {
  const t = useT();
  return (
    <span className="min-w-0 flex-1">
      <span className={cn('block text-[0.9375rem] font-semibold leading-snug', done ? 'text-text/70 line-through decoration-[1.5px]' : 'text-text')}>
        {task.title}
        {task.overdue && !done ? (
          <Badge tone="danger" size="sm" className="ml-2 align-[0.125rem] no-underline">
            {t('journey.todo.overdue')}
          </Badge>
        ) : null}
      </span>
      {task.description ? <span className="mt-1 block text-[0.8125rem] leading-[1.45] text-text-muted">{task.description}</span> : null}
      {task.kind === 'upload' && task.files.length > 0 ? (
        <span className="mt-1.5 inline-flex items-center gap-1 text-[0.75rem] font-semibold text-text-muted">
          <Paperclip className="size-3.5" aria-hidden="true" />
          {t.plural('journey.files.count', task.files.length)}
        </span>
      ) : null}
    </span>
  );
}

function TaskCard({ task, readOnly, onOpenReading, onOpenUpload }: { task: JourneyTaskDto; readOnly: boolean; onOpenReading: () => void; onOpenUpload: () => void }) {
  const t = useT();
  const toast = useToast();
  const complete = useCompleteTask();
  const uncomplete = useUncompleteTask();
  const done = Boolean(task.completedAt);
  const cardClass = 'flex w-full items-start gap-3.5 rounded-card border border-border bg-surface py-4 pl-4 pr-5 text-left';

  if (task.kind === 'check') {
    const toggle = async () => {
      if (readOnly) return;
      try {
        if (done) await uncomplete.mutateAsync({ taskId: task.id, phase: task.phase });
        else await complete.mutateAsync({ taskId: task.id, phase: task.phase });
      } catch (error) {
        toast.error(t('journey.task.error'), errorMessage(error));
      }
    };
    return (
      <label className={cn(cardClass, readOnly ? 'cursor-default' : 'cursor-pointer transition-colors hover:bg-surface-muted/50', 'has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent')}>
        <input type="checkbox" className="sr-only" checked={done} disabled={readOnly} onChange={() => void toggle()} aria-describedby={task.description ? `task-${task.id}-desc` : undefined} />
        <CheckMark checked={done} />
        <TaskText task={task} done={done} />
        {task.description ? (
          <span id={`task-${task.id}-desc`} className="sr-only">
            {task.description}
          </span>
        ) : null}
      </label>
    );
  }

  const kindLabel = task.kind === 'reading' ? t('journey.task.kind.reading') : t('journey.task.kind.upload');
  const stateLabel = done ? t('journey.task.state.done') : t('journey.task.state.pending');
  const disabled = task.kind === 'upload' && (done || readOnly);
  return (
    <button
      type="button"
      onClick={task.kind === 'reading' ? onOpenReading : onOpenUpload}
      disabled={disabled}
      aria-label={`${task.title} — ${kindLabel}, ${stateLabel}`}
      className={cn(cardClass, !disabled && 'transition-colors hover:bg-surface-muted/50', 'disabled:cursor-default')}
    >
      <CheckMark checked={done} />
      <TaskText task={task} done={done} />
      {!disabled ? <ChevronRight className="mt-0.5 size-5 shrink-0 text-text-muted" aria-hidden="true" /> : null}
    </button>
  );
}

function TasksSkeleton() {
  return (
    <div className="mt-5 flex flex-col gap-3" aria-busy="true">
      <Skeleton className="h-[4.25rem] rounded-card" />
      {[0, 1, 2, 3].map((i) => (
        <Skeleton key={i} className="h-[5.25rem] rounded-card" />
      ))}
    </div>
  );
}
