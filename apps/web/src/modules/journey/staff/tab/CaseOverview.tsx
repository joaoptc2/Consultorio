/**
 * Header card of the patient's journey: procedure, phase, surgeon, surgery date, admission,
 * location, next step and the pending item, with edit / apply template / close actions.
 */
import type { JourneyCaseDetailDto } from '@jornada/shared';
import { CalendarCheck, CircleCheck, CircleX, LayoutTemplate, Pencil } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { formatLongDate, formatTime } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import { ActionsMenu, Badge, Button, Card, ConfirmDialog, Dialog, Notice, ProgressBar, Select, SectionLabel } from '@/core/ui';
import { journeyPaths } from '../../api';
import { PhaseBadge } from '../../components/PhaseBadge';
import { useTemplates } from '../../hooks/catalog';
import { ordinal, splitLocation } from '../../lib/format';
import { CaseFormSheet } from './CaseFormSheet';
import type { CaseActions } from './useCaseActions';

function Item({ label, children, className }: { label: string; children: ReactNode; className?: string }) {
  return (
    <div className={className}>
      <dt className="text-[0.8125rem] text-text-muted">{label}</dt>
      <dd className="mt-0.5 text-[0.9375rem] font-semibold leading-snug">{children}</dd>
    </div>
  );
}

function Meter({ label, done, total, tone = 'primary' }: { label: string; done: number; total: number; tone?: 'primary' | 'success' }) {
  const t = useT();
  const count = t('journey.overview.progress.count', { done, total });
  return (
    <div>
      <div className="mb-1.5 flex items-baseline justify-between gap-2 text-[0.8125rem]">
        <span className="text-text-muted">{label}</span>
        <span className="font-semibold">{count}</span>
      </div>
      <ProgressBar value={done} max={Math.max(total, 1)} tone={tone} size="sm" label={`${label}: ${count}`} />
    </div>
  );
}

function SurgeryWhen({ detail }: { detail: JourneyCaseDetailDto }) {
  const t = useT();
  const tz = useTimezone();
  if (!detail.surgeryAt) return <span className="text-text-muted">{t('journey.toBeDefined')}</span>;
  let relative: string | null = null;
  if (detail.active) {
    if (detail.daysUntilSurgery === 0) relative = t('journey.overview.today');
    else if (detail.daysUntilSurgery !== null && detail.daysUntilSurgery > 0) relative = t.plural('journey.overview.inDays', detail.daysUntilSurgery);
    else if (detail.postOpDay !== null && detail.postOpDay > 0) relative = t('journey.overview.postDay', { day: ordinal(detail.postOpDay) });
  }
  return (
    <>
      {formatLongDate(detail.surgeryAt, tz)}, {formatTime(detail.surgeryAt, tz)}
      {relative ? <span className="block text-[0.8125rem] font-normal text-text-muted">{relative}</span> : null}
    </>
  );
}

export function CaseOverview({ detail, actions, canManage }: { detail: JourneyCaseDetailDto; actions: CaseActions; canManage: boolean }) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  const [applying, setApplying] = useState(false);
  const [closing, setClosing] = useState<'completed' | 'cancelled' | null>(null);
  const location = splitLocation(detail.location);
  const editable = canManage && detail.active;

  const close = () => {
    if (!closing) return;
    void actions
      .attempt({ method: 'patch', path: journeyPaths.case(detail.id), body: { status: closing } }, t(`journey.overview.closed.${closing}`))
      .then((ok) => ok && setClosing(null));
  };

  const { examsSummary: exams, taskProgress } = detail;

  return (
    <Card padding="lg" as="section" aria-labelledby={`journey-case-${detail.id}`}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <SectionLabel>{t('journey.overview.eyebrow')}</SectionLabel>
          <h2 id={`journey-case-${detail.id}`} className="mt-1 text-[1.25rem] font-bold leading-tight tracking-[-0.01em]">
            {detail.procedureName}
          </h2>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <PhaseBadge phase={detail.phase} />
            {detail.phase.label !== detail.statusLabel ? (
              <Badge tone="neutral" size="sm">
                {detail.statusLabel}
              </Badge>
            ) : null}
          </div>
        </div>
        {canManage ? (
          <div className="flex items-center gap-1">
            <Button variant="secondary" size="sm" leftIcon={Pencil} onClick={() => setEditing(true)}>
              {detail.active ? t('journey.overview.edit') : t('journey.overview.reopen')}
            </Button>
            <ActionsMenu
              label={t('journey.overview.more')}
              items={[
                { id: 'template', label: t('journey.overview.applyTemplate'), icon: LayoutTemplate, onSelect: () => setApplying(true), hidden: !editable },
                { id: 'complete', label: t('journey.overview.complete'), icon: CircleCheck, onSelect: () => setClosing('completed'), hidden: !editable },
                { id: 'cancel', label: t('journey.overview.cancel'), icon: CircleX, tone: 'danger', onSelect: () => setClosing('cancelled'), hidden: !editable },
              ]}
            />
          </div>
        ) : null}
      </div>

      {!detail.active ? (
        <Notice tone="neutral" className="mt-4" icon={CalendarCheck}>
          {t(detail.status === 'completed' ? 'journey.overview.readOnlyCompleted' : 'journey.overview.readOnlyCancelled')}
        </Notice>
      ) : null}

      <dl className="mt-5 grid grid-cols-1 gap-x-6 gap-y-4 border-t border-border pt-5 sm:grid-cols-2">
        <Item label={t('journey.overview.surgeon')}>{detail.surgeon?.name ?? <span className="text-text-muted">{t('journey.toBeDefined')}</span>}</Item>
        <Item label={t('journey.overview.surgery')}>
          <SurgeryWhen detail={detail} />
        </Item>
        <Item label={t('journey.overview.admission')}>{detail.admissionTime ?? <span className="text-text-muted">—</span>}</Item>
        <Item label={t('journey.overview.location')}>
          {location ? (
            <>
              {location.main}
              {location.detail ? <span className="block text-[0.8125rem] font-normal text-text-muted">{location.detail}</span> : null}
            </>
          ) : (
            <span className="text-text-muted">—</span>
          )}
        </Item>
        <Item label={t('journey.overview.nextStep')} className="sm:col-span-2">
          {detail.nextStep ?? <span className="text-text-muted">—</span>}
          {detail.nextStep && detail.nextStepSource === 'computed' ? (
            <span className="ml-2 align-middle text-[0.75rem] font-normal text-text-muted">{t('journey.overview.computed')}</span>
          ) : null}
        </Item>
        {detail.pendingLabel ? (
          <Item label={t('journey.summary.pending')} className="sm:col-span-2">
            <span className="text-accent-ink">{detail.pendingLabel}</span>
          </Item>
        ) : null}
      </dl>

      <div className="mt-5 grid grid-cols-1 gap-4 border-t border-border pt-5 sm:grid-cols-3">
        <Meter
          label={t('journey.overview.progress.exams')}
          done={exams.sent}
          total={exams.total}
          tone={exams.total > 0 && exams.approved === exams.total ? 'success' : 'primary'}
        />
        <Meter label={t('journey.overview.progress.pre')} done={taskProgress.pre.done} total={taskProgress.pre.total} />
        <Meter label={t('journey.overview.progress.post')} done={taskProgress.post.done} total={taskProgress.post.total} />
      </div>

      {editing ? <CaseFormSheet mode="edit" detail={detail} actions={actions} onClose={() => setEditing(false)} /> : null}
      {applying ? <ApplyTemplateDialog detail={detail} actions={actions} onClose={() => setApplying(false)} /> : null}
      <ConfirmDialog
        open={closing !== null}
        onOpenChange={(open) => !open && setClosing(null)}
        title={t(closing === 'cancelled' ? 'journey.overview.cancelTitle' : 'journey.overview.completeTitle')}
        description={t(closing === 'cancelled' ? 'journey.overview.cancelDescription' : 'journey.overview.completeDescription')}
        confirmLabel={t(closing === 'cancelled' ? 'journey.overview.cancelConfirm' : 'journey.overview.completeConfirm')}
        confirmVariant={closing === 'cancelled' ? 'danger' : 'primary'}
        loading={actions.pending}
        onConfirm={close}
      />
    </Card>
  );
}

function ApplyTemplateDialog({ detail, actions, onClose }: { detail: JourneyCaseDetailDto; actions: CaseActions; onClose: () => void }) {
  const t = useT();
  const templates = useTemplates(false);
  const [templateId, setTemplateId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const apply = async () => {
    if (!templateId) {
      setError(t('journey.applyTemplate.required'));
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await actions.send({ method: 'post', path: journeyPaths.caseTemplate(detail.id), body: { templateId } }, t('journey.applyTemplate.done'));
      onClose();
    } catch (e) {
      setError(errorMessage(e, t('journey.form.error.save')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && !saving && onClose()}
      title={t('journey.applyTemplate.title')}
      description={t('journey.applyTemplate.description')}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            {t('journey.form.cancel')}
          </Button>
          <Button onClick={() => void apply()} loading={saving}>
            {t('journey.applyTemplate.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <Select
          label={t('journey.applyTemplate.template')}
          value={templateId}
          onChange={(e) => setTemplateId(e.target.value)}
          placeholder={templates.isPending ? t('journey.form.loading') : t('journey.applyTemplate.placeholder')}
          options={(templates.data?.items ?? []).map((tpl) => ({
            value: tpl.id,
            label: t('journey.applyTemplate.option', {
              name: tpl.name,
              stages: tpl.counts.stages,
              tasks: tpl.counts.preTasks + tpl.counts.postTasks,
              exams: tpl.counts.exams,
            }),
          }))}
        />
      </div>
    </Dialog>
  );
}
