/**
 * Template editor (`/painel/configuracoes/jornada?modelo=<id>`): name / description / active,
 * stages, pre/post guidance tasks (markdown content for readings) and exams. Each change is saved
 * right away (the API answers with the whole template). New journeys copy the template; existing
 * journeys are not changed.
 */
import type { JourneyTaskPhase, JourneyTemplateDetailDto, JourneyTemplateExamDto, JourneyTemplateStageDto, JourneyTemplateTaskDto } from '@jornada/shared';
import { ArrowDown, ArrowLeft, ArrowUp, Book, Camera, CircleDashed, FlaskConical, ListChecks, Pencil, Plus, SquareCheck, Trash2 } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import {
  ActionsMenu,
  Button,
  Card,
  CardHeader,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Input,
  Notice,
  SegmentedControl,
  Skeleton,
  Switch,
  Textarea,
  useToast,
} from '@/core/ui';
import type { TemplateItemKind } from '../../api';
import { type TemplateItemRequest, useTemplate, useTemplateItemEdit, useTemplateMutations } from '../../hooks/catalog';
import { useIsNarrow } from '../../hooks/media';
import { moveId, textOrNull } from '../../lib/format';
import { ExamFormSheet, StageFormSheet, TaskFormSheet } from '../forms/ItemForms';
import { countsLine } from './TemplatesCard';

type Translate = ReturnType<typeof useT>;

/** “7 dias antes da cirurgia” / “No dia da cirurgia” / “2 dias depois” / “Sem data automática”. */
export function offsetLabel(t: Translate, days: number | null): string {
  if (days === null) return t('journey.offset.none');
  if (days === 0) return t('journey.offset.zero');
  return days < 0 ? t.plural('journey.offset.before', -days) : t.plural('journey.offset.after', days);
}

const TASK_ICONS = { check: SquareCheck, reading: Book, upload: Camera } as const;

interface RowItem {
  id: string;
  title: string;
  meta: ReactNode;
  icon?: ReactNode;
}

function ItemList({
  items,
  onEdit,
  onMove,
  onDelete,
}: {
  items: RowItem[];
  onEdit: (id: string) => void;
  onMove: (index: number, delta: -1 | 1) => void;
  onDelete: (id: string) => void;
}) {
  const t = useT();
  return (
    <ul className="flex flex-col divide-y divide-border">
      {items.map((item, index) => (
        <li key={item.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
          {item.icon ? (
            <span className="flex size-9 shrink-0 items-center justify-center rounded-[min(0.625rem,var(--jr-radius-input))] bg-surface-muted text-text-muted" aria-hidden="true">
              {item.icon}
            </span>
          ) : (
            <span className="w-6 shrink-0 text-center text-[0.8125rem] font-semibold tabular-nums text-text-muted" aria-hidden="true">
              {index + 1}
            </span>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-[0.9375rem] font-semibold leading-snug">{item.title}</p>
            <p className="mt-0.5 text-[0.8125rem] text-text-muted">{item.meta}</p>
          </div>
          <Button variant="ghost" size="sm" onClick={() => onEdit(item.id)} aria-label={t('journey.item.editNamed', { name: item.title })} leftIcon={Pencil}>
            <span className="hidden sm:inline">{t('journey.item.edit')}</span>
          </Button>
          <ActionsMenu
            label={t('journey.item.actions', { name: item.title })}
            items={[
              { id: 'up', label: t('journey.item.moveUp'), icon: ArrowUp, disabled: index === 0, onSelect: () => onMove(index, -1) },
              { id: 'down', label: t('journey.item.moveDown'), icon: ArrowDown, disabled: index === items.length - 1, onSelect: () => onMove(index, 1) },
              { id: 'delete', label: t('journey.item.delete'), icon: Trash2, tone: 'danger', onSelect: () => onDelete(item.id) },
            ]}
          />
        </li>
      ))}
    </ul>
  );
}

function MetaForm({ template }: { template: JourneyTemplateDetailDto }) {
  const t = useT();
  const toast = useToast();
  const { updateMeta } = useTemplateMutations();
  const [name, setName] = useState(template.name);
  const [description, setDescription] = useState(template.description ?? '');
  const [nameError, setNameError] = useState<string | null>(null);
  const dirty = name.trim() !== template.name || textOrNull(description) !== template.description;

  const save = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setNameError(t('journey.config.templates.nameRequired'));
      return;
    }
    setNameError(null);
    updateMeta.mutate(
      { id: template.id, body: { name: trimmed, description: textOrNull(description) } },
      {
        onSuccess: () => toast.success(t('journey.config.templates.saved')),
        onError: (e) => toast.error(t('journey.case.error.save'), errorMessage(e)),
      },
    );
  };

  return (
    <Card padding="lg" as="section" aria-label={t('journey.config.editor.details')}>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          save();
        }}
        noValidate
      >
        <Input label={t('journey.config.templates.name')} value={name} onChange={(e) => setName(e.target.value)} error={nameError ?? undefined} maxLength={160} required />
        <Textarea label={t('journey.config.templates.description')} value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={1000} optional />
        <div className="flex flex-wrap items-center justify-between gap-4">
          <Switch
            label={t('journey.config.templates.active')}
            description={t('journey.config.templates.activeHint')}
            checked={template.active}
            disabled={updateMeta.isPending}
            onCheckedChange={(active) =>
              updateMeta.mutate(
                { id: template.id, body: { active } },
                { onError: (e) => toast.error(t('journey.case.error.save'), errorMessage(e)) },
              )
            }
          />
          <Button type="submit" disabled={!dirty} loading={updateMeta.isPending && dirty}>
            {t('journey.form.save')}
          </Button>
        </div>
      </form>
    </Card>
  );
}

type Editing =
  | { kind: 'stages'; item: JourneyTemplateStageDto | null }
  | { kind: 'tasks'; item: JourneyTemplateTaskDto | null }
  | { kind: 'exams'; item: JourneyTemplateExamDto | null }
  | null;

function Editor({ template }: { template: JourneyTemplateDetailDto }) {
  const t = useT();
  const narrow = useIsNarrow();
  const toast = useToast();
  const edit = useTemplateItemEdit(template.id);
  const [phase, setPhase] = useState<JourneyTaskPhase>('pre');
  const [editing, setEditing] = useState<Editing>(null);
  const [deleting, setDeleting] = useState<{ kind: TemplateItemKind; id: string; name: string } | null>(null);

  const run = (req: TemplateItemRequest, success?: string) =>
    edit.mutateAsync(req).then((detail) => {
      if (success) toast.success(success);
      return detail;
    });
  const fire = (req: TemplateItemRequest) => run(req).catch((e: unknown) => toast.error(t('journey.case.error.save'), errorMessage(e)));

  const tasks = template.tasks.filter((x) => x.phase === phase);
  const reorder = (kind: TemplateItemKind, ids: string[], index: number, delta: -1 | 1) => {
    const next = moveId(ids, index, delta);
    if (!next) return;
    void fire({ op: 'reorder', kind, body: kind === 'tasks' ? { ids: next, phase } : { ids: next } });
  };

  const submitItem = async (kind: TemplateItemKind, itemId: string | null, body: unknown) => {
    if (itemId) await run({ op: 'update', kind, itemId, body }, t('journey.item.saved'));
    else await run({ op: 'create', kind, body }, t('journey.item.added'));
    setEditing(null);
  };

  const addButton = (onClick: () => void, label: string) => (
    <Button variant="secondary" size="sm" leftIcon={Plus} onClick={onClick}>
      {label}
    </Button>
  );

  return (
    <>
      <Card padding="lg" as="section" aria-labelledby="journey-tpl-stages">
        <CardHeader title={<span id="journey-tpl-stages">{t('journey.stagesCard.title')}</span>} aside={addButton(() => setEditing({ kind: 'stages', item: null }), t('journey.stagesCard.add'))} />
        <p className="-mt-2 mb-4 text-[0.875rem] text-text-muted">{t('journey.config.editor.stagesHint')}</p>
        {template.stages.length === 0 ? (
          <EmptyState compact icon={CircleDashed} title={t('journey.stagesCard.empty.title')} description={t('journey.config.editor.emptyHint')} />
        ) : (
          <ItemList
            items={template.stages.map((s) => ({ id: s.id, title: s.title, meta: `${t(`journey.stageKind.${s.kind}`)} · ${offsetLabel(t, s.offsetDays)}` }))}
            onEdit={(id) => setEditing({ kind: 'stages', item: template.stages.find((s) => s.id === id) ?? null })}
            onMove={(i, d) =>
              reorder(
                'stages',
                template.stages.map((s) => s.id),
                i,
                d,
              )
            }
            onDelete={(id) => setDeleting({ kind: 'stages', id, name: template.stages.find((s) => s.id === id)?.title ?? '' })}
          />
        )}
      </Card>

      <Card padding="lg" as="section" aria-labelledby="journey-tpl-tasks">
        <CardHeader title={<span id="journey-tpl-tasks">{t('journey.tasksCard.title')}</span>} aside={addButton(() => setEditing({ kind: 'tasks', item: null }), t('journey.tasksCard.add'))} />
        <SegmentedControl
          aria-label={t('journey.guidance.phaseLabel')}
          value={phase}
          onChange={setPhase}
          className="mb-4"
          options={[
            { value: 'pre', label: t(narrow ? 'journey.phase.short.pre' : 'journey.phase.pre'), count: template.counts.preTasks },
            { value: 'post', label: t(narrow ? 'journey.phase.short.post' : 'journey.phase.post'), count: template.counts.postTasks },
          ]}
        />
        {tasks.length === 0 ? (
          <EmptyState compact icon={ListChecks} title={t('journey.tasksCard.empty.title')} description={t('journey.config.editor.emptyHint')} />
        ) : (
          <ItemList
            items={tasks.map((x) => {
              const Icon = TASK_ICONS[x.kind];
              const parts = [t(`journey.task.kind.${x.kind}`), offsetLabel(t, x.dueOffsetDays)];
              if (x.required) parts.push(t('journey.tasksCard.required'));
              if (x.estimatedMinutes) parts.push(t.plural('journey.minutes', x.estimatedMinutes));
              return { id: x.id, title: x.title, meta: parts.join(' · '), icon: <Icon className="size-[1.125rem]" strokeWidth={1.75} /> };
            })}
            onEdit={(id) => setEditing({ kind: 'tasks', item: template.tasks.find((x) => x.id === id) ?? null })}
            onMove={(i, d) =>
              reorder(
                'tasks',
                tasks.map((x) => x.id),
                i,
                d,
              )
            }
            onDelete={(id) => setDeleting({ kind: 'tasks', id, name: template.tasks.find((x) => x.id === id)?.title ?? '' })}
          />
        )}
      </Card>

      <Card padding="lg" as="section" aria-labelledby="journey-tpl-exams">
        <CardHeader title={<span id="journey-tpl-exams">{t('journey.examsCard.title')}</span>} aside={addButton(() => setEditing({ kind: 'exams', item: null }), t('journey.examsCard.add'))} />
        {template.exams.length === 0 ? (
          <EmptyState compact icon={FlaskConical} title={t('journey.examsCard.empty.title')} description={t('journey.config.editor.emptyHint')} />
        ) : (
          <ItemList
            items={template.exams.map((x) => ({
              id: x.id,
              title: x.name,
              meta: [x.required ? t('journey.config.editor.required') : t('journey.exams.optional'), x.instructions].filter(Boolean).join(' · '),
              icon: <FlaskConical className="size-[1.125rem]" strokeWidth={1.75} />,
            }))}
            onEdit={(id) => setEditing({ kind: 'exams', item: template.exams.find((x) => x.id === id) ?? null })}
            onMove={(i, d) =>
              reorder(
                'exams',
                template.exams.map((x) => x.id),
                i,
                d,
              )
            }
            onDelete={(id) => setDeleting({ kind: 'exams', id, name: template.exams.find((x) => x.id === id)?.name ?? '' })}
          />
        )}
      </Card>

      {editing?.kind === 'stages' ? (
        <StageFormSheet mode="template" initial={editing.item} onClose={() => setEditing(null)} onSubmit={(body) => submitItem('stages', editing.item?.id ?? null, body)} />
      ) : null}
      {editing?.kind === 'tasks' ? (
        <TaskFormSheet
          mode="template"
          initial={editing.item}
          defaultPhase={phase}
          onClose={() => setEditing(null)}
          onSubmit={async (body) => {
            await submitItem('tasks', editing.item?.id ?? null, body);
            if (body.phase !== phase) setPhase(body.phase);
          }}
        />
      ) : null}
      {editing?.kind === 'exams' ? (
        <ExamFormSheet initial={editing.item} onClose={() => setEditing(null)} onSubmit={(body) => submitItem('exams', editing.item?.id ?? null, body)} />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('journey.config.editor.deleteTitle', { name: deleting?.name ?? '' })}
        description={t('journey.config.editor.deleteDescription')}
        confirmLabel={t('journey.item.delete')}
        confirmVariant="danger"
        loading={edit.isPending}
        onConfirm={() => {
          if (!deleting) return;
          void run({ op: 'delete', kind: deleting.kind, itemId: deleting.id }, t('journey.item.deleted'))
            .then(() => setDeleting(null))
            .catch((e: unknown) => toast.error(t('journey.case.error.save'), errorMessage(e)));
        }}
      />
    </>
  );
}

export function TemplateEditor({ templateId, onBack }: { templateId: string; onBack: () => void }) {
  const t = useT();
  const template = useTemplate(templateId);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" size="sm" leftIcon={ArrowLeft} onClick={onBack} className="-ml-2">
          {t('journey.config.editor.back')}
        </Button>
        {template.data ? <span className="text-[0.8125rem] text-text-muted">{countsLine(t, template.data.counts)}</span> : null}
      </div>
      {template.isPending ? (
        <Card padding="lg" aria-busy="true">
          <Skeleton className="h-10 w-full" />
          <Skeleton className="mt-4 h-20 w-full" />
        </Card>
      ) : template.isError ? (
        <Card padding="lg">
          <ErrorState compact error={template.error} onRetry={() => void template.refetch()} />
        </Card>
      ) : (
        <>
          <Notice tone="info">{t('journey.config.editor.notice')}</Notice>
          <MetaForm key={template.data.updatedAt} template={template.data} />
          <Editor template={template.data} />
        </>
      )}
    </div>
  );
}
