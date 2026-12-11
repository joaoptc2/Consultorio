/**
 * Guidance tasks of the case (“Orientações”), pre / post: mark done on behalf of the patient
 * (optimistic), files sent by the patient, add / edit / reorder / delete.
 */
import type { JourneyCaseDetailDto, JourneyTaskDto, JourneyTaskPhase } from '@jornada/shared';
import { ArrowDown, ArrowUp, Book, Camera, ListChecks, Pencil, Plus, SquareCheck, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { formatDateTime, formatDayMonth } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import { ActionsMenu, Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState, SegmentedControl } from '@/core/ui';
import { journeyPaths } from '../../api';
import { FileList } from '../../components/FileViews';
import { MetaParts } from '../../components/MetaParts';
import { useIsNarrow } from '../../hooks/media';
import { moveId, reorderBy } from '../../lib/format';
import { TaskFormSheet } from '../forms/ItemForms';
import type { CaseActions } from './useCaseActions';

type FormState = { task: JourneyTaskDto | null } | null;

const KIND_ICONS = { check: SquareCheck, reading: Book, upload: Camera } as const;

/** Optimistic completion toggle (task + progress counters). */
export function toggleTaskIn(detail: JourneyCaseDetailDto, taskId: string, completed: boolean, now = new Date().toISOString()): JourneyCaseDetailDto {
  const task = detail.tasks.find((x) => x.id === taskId);
  if (!task || Boolean(task.completedAt) === completed) return detail;
  const delta = completed ? 1 : -1;
  const progress = detail.taskProgress[task.phase];
  return {
    ...detail,
    tasks: detail.tasks.map((x) => (x.id === taskId ? { ...x, completedAt: completed ? now : null, overdue: completed ? false : x.overdue } : x)),
    taskProgress: { ...detail.taskProgress, [task.phase]: { ...progress, done: Math.max(0, Math.min(progress.total, progress.done + delta)) } },
  };
}

function TaskRow({
  task,
  index,
  count,
  editable,
  onToggle,
  onEdit,
  onMove,
  onDelete,
}: {
  task: JourneyTaskDto;
  index: number;
  count: number;
  editable: boolean;
  onToggle: (completed: boolean) => void;
  onEdit: () => void;
  onMove: (delta: -1 | 1) => void;
  onDelete: () => void;
}) {
  const t = useT();
  const tz = useTimezone();
  const checkId = useId();
  const Icon = KIND_ICONS[task.kind];
  const done = Boolean(task.completedAt);
  return (
    <li className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
      <label htmlFor={checkId} className={cn('flex min-h-11 min-w-11 items-center justify-center -my-2.5 -ml-2.5', editable ? 'cursor-pointer' : 'cursor-default')}>
        <input
          id={checkId}
          type="checkbox"
          checked={done}
          disabled={!editable}
          onChange={(e) => onToggle(e.target.checked)}
          className="peer sr-only"
          aria-label={t(done ? 'journey.tasksCard.markUndone' : 'journey.tasksCard.markDone', { name: task.title })}
        />
        <span
          className={cn(
            'flex size-6 items-center justify-center rounded-[min(0.5rem,var(--jr-radius-input))] border-2 transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-2',
            done ? 'border-primary bg-primary text-primary-fg' : 'border-border bg-surface',
            !editable && 'opacity-70',
          )}
          aria-hidden="true"
        >
          {done ? (
            <svg viewBox="0 0 16 16" className="size-3.5" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
              <path d="M3.5 8.5l3 3 6-7" />
            </svg>
          ) : null}
        </span>
      </label>
      <div className="min-w-0 flex-1">
        <p className={cn('text-[0.9375rem] font-semibold leading-snug', done && 'text-text-muted line-through')}>{task.title}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-x-1 gap-y-1 text-[0.8125rem] text-text-muted">
          <MetaParts
            parts={[
              <>
                <Icon className="size-3.5" aria-hidden="true" />
                {t(`journey.task.kind.${task.kind}`)}
              </>,
              task.dueAt ? t('journey.tasksCard.due', { date: formatDayMonth(task.dueAt, tz) }) : null,
              task.required ? t('journey.tasksCard.required') : null,
            ]}
          />
          {task.overdue ? (
            <Badge tone="danger" size="sm">
              {t('journey.todo.overdue')}
            </Badge>
          ) : null}
        </p>
        {done && task.completedAt ? (
          <p className="mt-1 text-[0.75rem] text-text-muted">
            {task.completedBy
              ? t('journey.tasksCard.doneBy', { name: task.completedBy.name, date: formatDateTime(task.completedAt, tz) })
              : t('journey.tasksCard.doneAt', { date: formatDateTime(task.completedAt, tz) })}
          </p>
        ) : null}
        {task.files.length > 0 ? <FileList files={task.files} className="mt-2" /> : null}
      </div>
      {editable ? (
        <ActionsMenu
          label={t('journey.item.actions', { name: task.title })}
          items={[
            { id: 'edit', label: t('journey.item.edit'), icon: Pencil, onSelect: onEdit },
            { id: 'up', label: t('journey.item.moveUp'), icon: ArrowUp, disabled: index === 0, onSelect: () => onMove(-1) },
            { id: 'down', label: t('journey.item.moveDown'), icon: ArrowDown, disabled: index === count - 1, onSelect: () => onMove(1) },
            { id: 'delete', label: t('journey.item.delete'), icon: Trash2, tone: 'danger', onSelect: onDelete },
          ]}
        />
      ) : null}
    </li>
  );
}

export function CaseTasks({ detail, actions, canManage }: { detail: JourneyCaseDetailDto; actions: CaseActions; canManage: boolean }) {
  const t = useT();
  const narrow = useIsNarrow();
  const defaultPhase: JourneyTaskPhase = detail.status === 'post_op' || detail.phase.key === 'post' ? 'post' : 'pre';
  const [phase, setPhase] = useState<JourneyTaskPhase>(defaultPhase);
  const [form, setForm] = useState<FormState>(null);
  const [deleting, setDeleting] = useState<JourneyTaskDto | null>(null);
  const editable = canManage && detail.active;
  const tasks = detail.tasks.filter((x) => x.phase === phase);
  const ids = tasks.map((x) => x.id);
  const progress = detail.taskProgress[phase];

  const toggle = (task: JourneyTaskDto, completed: boolean) =>
    actions.fire({
      method: 'patch',
      path: journeyPaths.caseTask(detail.id, task.id),
      body: { completed },
      optimistic: (d) => toggleTaskIn(d, task.id, completed),
    });

  const move = (index: number, delta: -1 | 1) => {
    const next = moveId(ids, index, delta);
    if (!next) return;
    actions.fire({
      method: 'put',
      path: journeyPaths.caseTasksOrder(detail.id),
      body: { phase, ids: next },
      optimistic: (d) => {
        const others = d.tasks.filter((x) => x.phase !== phase);
        const moved = reorderBy(
          d.tasks.filter((x) => x.phase === phase),
          next,
        );
        return { ...d, tasks: phase === 'pre' ? [...moved, ...others] : [...others, ...moved] };
      },
    });
  };

  const remove = () => {
    if (!deleting) return;
    void actions
      .attempt({ method: 'del', path: journeyPaths.caseTask(detail.id, deleting.id) }, t('journey.tasksCard.deleted'))
      .then((ok) => ok && setDeleting(null));
  };

  return (
    <Card padding="lg" as="section" aria-labelledby={`journey-tasks-${detail.id}`}>
      <CardHeader
        title={<span id={`journey-tasks-${detail.id}`}>{t('journey.tasksCard.title')}</span>}
        aside={<span className="text-text-muted">{t('journey.overview.progress.count', { done: progress.done, total: progress.total })}</span>}
      />
      <SegmentedControl
        aria-label={t('journey.guidance.phaseLabel')}
        value={phase}
        onChange={setPhase}
        className="mb-4"
        options={[
          { value: 'pre', label: t(narrow ? 'journey.phase.short.pre' : 'journey.phase.pre'), count: detail.taskProgress.pre.total },
          { value: 'post', label: t(narrow ? 'journey.phase.short.post' : 'journey.phase.post'), count: detail.taskProgress.post.total },
        ]}
      />
      {tasks.length === 0 ? (
        <EmptyState
          compact
          icon={ListChecks}
          title={t('journey.tasksCard.empty.title')}
          description={t('journey.tasksCard.empty.description')}
          action={
            editable ? (
              <Button variant="secondary" size="sm" leftIcon={Plus} onClick={() => setForm({ task: null })}>
                {t('journey.tasksCard.add')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {tasks.map((task, index) => (
            <TaskRow
              key={task.id}
              task={task}
              index={index}
              count={tasks.length}
              editable={editable}
              onToggle={(completed) => toggle(task, completed)}
              onEdit={() => setForm({ task })}
              onMove={(delta) => move(index, delta)}
              onDelete={() => setDeleting(task)}
            />
          ))}
        </ul>
      )}
      {editable && tasks.length > 0 ? (
        <Button variant="ghost" size="sm" leftIcon={Plus} onClick={() => setForm({ task: null })} className="mt-3">
          {t('journey.tasksCard.add')}
        </Button>
      ) : null}

      {form ? (
        <TaskFormSheet
          mode="case"
          initial={form.task}
          defaultPhase={phase}
          onClose={() => setForm(null)}
          onSubmit={async (body) => {
            if (form.task) {
              await actions.send({ method: 'patch', path: journeyPaths.caseTask(detail.id, form.task.id), body }, t('journey.item.saved'));
            } else {
              await actions.send({ method: 'post', path: journeyPaths.caseTasks(detail.id), body }, t('journey.tasksCard.added'));
            }
            if (body.phase !== phase) setPhase(body.phase);
            setForm(null);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('journey.tasksCard.deleteTitle', { name: deleting?.title ?? '' })}
        description={t('journey.tasksCard.deleteDescription')}
        confirmLabel={t('journey.item.delete')}
        confirmVariant="danger"
        loading={actions.pending}
        onConfirm={remove}
      />
    </Card>
  );
}
