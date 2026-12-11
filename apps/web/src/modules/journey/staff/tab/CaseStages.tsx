/**
 * Stages of the case (“Sua jornada” on the patient Home): status, date (automatic or manual),
 * progress of the exams stage; mark done / skip / back to automatic, add / edit / reorder / delete.
 */
import type { JourneyCaseDetailDto, JourneyStageDto } from '@jornada/shared';
import { ArrowDown, ArrowUp, Check, CircleDashed, Pencil, Plus, RotateCcw, SkipForward, Trash2, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { useTimezone } from '@/core/tenant';
import { ActionsMenu, Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState } from '@/core/ui';
import { journeyPaths } from '../../api';
import { MetaParts } from '../../components/MetaParts';
import { moveId, reorderBy, stageDate } from '../../lib/format';
import { StageFormSheet } from '../forms/ItemForms';
import type { CaseActions } from './useCaseActions';

type FormState = { stage: JourneyStageDto | null } | null;
type StageStatusChange = 'auto' | 'upcoming' | 'done' | 'skipped';

function StageDot({ status }: { status: JourneyStageDto['status'] }) {
  if (status === 'done') {
    return (
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary text-primary-fg" aria-hidden="true">
        <Check className="size-3.5" strokeWidth={3} />
      </span>
    );
  }
  if (status === 'current') {
    return (
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent-soft" aria-hidden="true">
        <span className="size-2.5 rounded-full bg-accent" />
      </span>
    );
  }
  if (status === 'skipped') {
    return (
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-dashed border-border text-text-muted" aria-hidden="true">
        <SkipForward className="size-3" />
      </span>
    );
  }
  return <span className="size-6 shrink-0 rounded-full border-2 border-border bg-surface" aria-hidden="true" />;
}

export function CaseStages({ detail, actions, canManage }: { detail: JourneyCaseDetailDto; actions: CaseActions; canManage: boolean }) {
  const t = useT();
  const tz = useTimezone();
  const [form, setForm] = useState<FormState>(null);
  const [deleting, setDeleting] = useState<JourneyStageDto | null>(null);
  const editable = canManage && detail.active;
  const { stages } = detail;
  const ids = stages.map((s) => s.id);
  const done = stages.filter((s) => s.status === 'done').length;

  const setStatus = (stage: JourneyStageDto, status: StageStatusChange) =>
    actions.fire(
      {
        method: 'patch',
        path: journeyPaths.caseStage(detail.id, stage.id),
        body: { status },
        optimistic:
          status === 'auto'
            ? undefined
            : (d) => ({ ...d, stages: d.stages.map((s) => (s.id === stage.id ? { ...s, status, statusLocked: true } : s)) }),
      },
      t(`journey.stagesCard.statusChanged.${status}`),
    );

  const move = (index: number, delta: -1 | 1) => {
    const next = moveId(ids, index, delta);
    if (!next) return;
    actions.fire({
      method: 'put',
      path: journeyPaths.caseStagesOrder(detail.id),
      body: { ids: next },
      optimistic: (d) => ({ ...d, stages: reorderBy(d.stages, next) }),
    });
  };

  const remove = () => {
    if (!deleting) return;
    void actions
      .attempt({ method: 'del', path: journeyPaths.caseStage(detail.id, deleting.id) }, t('journey.stagesCard.deleted'))
      .then((ok) => ok && setDeleting(null));
  };

  return (
    <Card padding="lg" as="section" aria-labelledby={`journey-stages-${detail.id}`}>
      <CardHeader
        title={<span id={`journey-stages-${detail.id}`}>{t('journey.stagesCard.title')}</span>}
        aside={stages.length > 0 ? <span className="text-text-muted">{t('journey.overview.progress.count', { done, total: stages.length })}</span> : null}
      />
      {stages.length === 0 ? (
        <EmptyState
          compact
          icon={CircleDashed}
          title={t('journey.stagesCard.empty.title')}
          description={t('journey.stagesCard.empty.description')}
          action={
            editable ? (
              <Button variant="secondary" size="sm" leftIcon={Plus} onClick={() => setForm({ stage: null })}>
                {t('journey.stagesCard.add')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ol className="flex flex-col" aria-label={t('journey.stagesCard.title')}>
          {stages.map((stage, index) => {
            const date = stageDate(stage, tz);
            const last = index === stages.length - 1;
            return (
              <li key={stage.id} className="relative flex gap-3.5 pb-4 last:pb-0">
                {!last ? <span className="absolute bottom-0 left-3 top-7 w-px -translate-x-1/2 bg-border" aria-hidden="true" /> : null}
                <StageDot status={stage.status} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className={cn('text-[0.9375rem] font-semibold leading-snug', stage.status === 'skipped' && 'text-text-muted line-through')}>
                        {stage.title}
                        <span className="sr-only">, {t(`journey.timeline.status.${stage.status}`)}</span>
                      </p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-1 gap-y-1 text-[0.8125rem] text-text-muted">
                        <MetaParts parts={[t(`journey.stageKind.${stage.kind}`), stage.progress?.label]} />
                        {stage.statusLocked ? (
                          <Badge tone="neutral" size="sm">
                            {t('journey.stagesCard.locked')}
                          </Badge>
                        ) : null}
                      </p>
                      {stage.description ? <p className="mt-1 text-[0.8125rem] leading-relaxed text-text-muted">{stage.description}</p> : null}
                    </div>
                    <div className="flex shrink-0 items-center gap-1">
                      <span className="text-right text-[0.8125rem] text-text-muted">
                        {date ? (date.until ? t('journey.timeline.until', { date: date.date }) : date.date) : t('journey.stagesCard.noDate')}
                        {stage.manualDate ? <span className="block text-[0.6875rem] uppercase tracking-[0.06em]">{t('journey.stagesCard.manual')}</span> : null}
                      </span>
                      {editable ? (
                        <ActionsMenu
                          label={t('journey.item.actions', { name: stage.title })}
                          items={[
                            { id: 'edit', label: t('journey.item.edit'), icon: Pencil, onSelect: () => setForm({ stage }) },
                            { id: 'done', label: t('journey.stagesCard.markDone'), icon: Check, hidden: stage.status === 'done', onSelect: () => setStatus(stage, 'done') },
                            { id: 'skip', label: t('journey.stagesCard.skip'), icon: SkipForward, hidden: stage.status === 'skipped', onSelect: () => setStatus(stage, 'skipped') },
                            {
                              id: 'upcoming',
                              label: t('journey.stagesCard.reopen'),
                              icon: Undo2,
                              hidden: stage.status !== 'done' && stage.status !== 'skipped',
                              onSelect: () => setStatus(stage, 'upcoming'),
                            },
                            { id: 'auto', label: t('journey.stagesCard.auto'), icon: RotateCcw, hidden: !stage.statusLocked, onSelect: () => setStatus(stage, 'auto') },
                            { id: 'up', label: t('journey.item.moveUp'), icon: ArrowUp, disabled: index === 0, onSelect: () => move(index, -1) },
                            { id: 'down', label: t('journey.item.moveDown'), icon: ArrowDown, disabled: last, onSelect: () => move(index, 1) },
                            { id: 'delete', label: t('journey.item.delete'), icon: Trash2, tone: 'danger', onSelect: () => setDeleting(stage) },
                          ]}
                        />
                      ) : null}
                    </div>
                  </div>
                </div>
              </li>
            );
          })}
        </ol>
      )}
      {editable && stages.length > 0 ? (
        <Button variant="ghost" size="sm" leftIcon={Plus} onClick={() => setForm({ stage: null })} className="mt-3">
          {t('journey.stagesCard.add')}
        </Button>
      ) : null}

      {form ? (
        <StageFormSheet
          mode="case"
          initial={form.stage}
          onClose={() => setForm(null)}
          onSubmit={async (body) => {
            if (form.stage) {
              await actions.send({ method: 'patch', path: journeyPaths.caseStage(detail.id, form.stage.id), body }, t('journey.item.saved'));
            } else {
              await actions.send({ method: 'post', path: journeyPaths.caseStages(detail.id), body }, t('journey.stagesCard.added'));
            }
            setForm(null);
          }}
        />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('journey.stagesCard.deleteTitle', { name: deleting?.title ?? '' })}
        description={t('journey.stagesCard.deleteDescription')}
        confirmLabel={t('journey.item.delete')}
        confirmVariant="danger"
        loading={actions.pending}
        onConfirm={remove}
      />
    </Card>
  );
}
