/**
 * Exams of the case: status per exam, review sheet (preview + approve/reject), add / edit /
 * reorder / delete (`journey.cases.manage`), review needs `journey.exams.review`.
 */
import type { JourneyCaseDetailDto, JourneyExamDto } from '@jornada/shared';
import { ArrowDown, ArrowUp, FlaskConical, Paperclip, Pencil, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useT } from '@/core/i18n';
import { formatDayMonth } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import { ActionsMenu, Badge, Button, Card, CardHeader, ConfirmDialog, EmptyState } from '@/core/ui';
import { journeyPaths } from '../../api';
import { moveId, reorderBy } from '../../lib/format';
import { examStatusTone } from '../../lib/tones';
import { ExamFormSheet } from '../forms/ItemForms';
import { ExamReviewSheet } from './ExamReviewSheet';
import type { CaseActions } from './useCaseActions';

type FormState = { exam: JourneyExamDto | null } | null;

export function CaseExams({
  detail,
  actions,
  canManage,
  canReview,
}: {
  detail: JourneyCaseDetailDto;
  actions: CaseActions;
  canManage: boolean;
  canReview: boolean;
}) {
  const t = useT();
  const tz = useTimezone();
  const [form, setForm] = useState<FormState>(null);
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<JourneyExamDto | null>(null);
  const editable = canManage && detail.active;
  const { exams, examsSummary: summary } = detail;
  const ids = exams.map((e) => e.id);

  const move = (index: number, delta: -1 | 1) => {
    const next = moveId(ids, index, delta);
    if (!next) return;
    actions.fire({
      method: 'put',
      path: journeyPaths.caseExamsOrder(detail.id),
      body: { ids: next },
      optimistic: (d) => ({ ...d, exams: reorderBy(d.exams, next) }),
    });
  };

  const remove = () => {
    if (!deleting) return;
    void actions
      .attempt({ method: 'del', path: journeyPaths.caseExam(detail.id, deleting.id) }, t('journey.examsCard.deleted'))
      .then((ok) => ok && setDeleting(null));
  };

  return (
    <Card padding="lg" as="section" aria-labelledby={`journey-exams-${detail.id}`}>
      <CardHeader
        title={<span id={`journey-exams-${detail.id}`}>{t('journey.examsCard.title')}</span>}
        aside={
          summary.total > 0 ? (
            <span className="text-text-muted">{t('journey.examsCard.summary', { sent: summary.sent, total: summary.total })}</span>
          ) : null
        }
      />
      {summary.awaitingReview > 0 && canReview ? (
        <p className="-mt-2 mb-3 text-[0.8125rem] font-semibold text-info-ink">{t.plural('journey.examsCard.awaiting', summary.awaitingReview)}</p>
      ) : null}
      {exams.length === 0 ? (
        <EmptyState
          compact
          icon={FlaskConical}
          title={t('journey.examsCard.empty.title')}
          description={t('journey.examsCard.empty.description')}
          action={
            editable ? (
              <Button variant="secondary" size="sm" leftIcon={Plus} onClick={() => setForm({ exam: null })}>
                {t('journey.examsCard.add')}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <ul className="flex flex-col divide-y divide-border">
          {exams.map((exam, index) => {
            const reviewLabel =
              exam.status === 'submitted' && canReview && detail.active ? t('journey.examsCard.review') : t('journey.examsCard.view');
            return (
              <li key={exam.id} className="flex items-center gap-3 py-3 first:pt-0 last:pb-0">
                <span className="hidden size-10 shrink-0 items-center justify-center rounded-[min(0.75rem,var(--jr-radius-input))] bg-accent-soft text-accent-ink sm:flex" aria-hidden="true">
                  <FlaskConical className="size-5" strokeWidth={1.75} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[0.9375rem] font-semibold">
                    {exam.name}
                    {!exam.required ? <span className="ml-1.5 text-[0.75rem] font-normal text-text-muted">{t('journey.exams.optional')}</span> : null}
                  </p>
                  <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[0.8125rem] text-text-muted">
                    <Badge tone={examStatusTone(exam.status)} size="sm">
                      {t(`journey.exam.status.${exam.status}`)}
                    </Badge>
                    {exam.files.length > 0 ? (
                      <span className="inline-flex items-center gap-1 whitespace-nowrap">
                        <Paperclip className="size-3.5" aria-hidden="true" />
                        {t.plural('journey.files.count', exam.files.length)}
                      </span>
                    ) : null}
                    {exam.submittedAt ? <span className="whitespace-nowrap">{t('journey.examsCard.sentOn', { date: formatDayMonth(exam.submittedAt, tz) })}</span> : null}
                  </p>
                </div>
                <Button
                  variant={exam.status === 'submitted' && canReview && detail.active ? 'primary' : 'ghost'}
                  size="sm"
                  onClick={() => setReviewId(exam.id)}
                  aria-label={`${reviewLabel}: ${exam.name}`}
                >
                  {reviewLabel}
                </Button>
                {editable ? (
                  <ActionsMenu
                    label={t('journey.item.actions', { name: exam.name })}
                    items={[
                      { id: 'edit', label: t('journey.item.edit'), icon: Pencil, onSelect: () => setForm({ exam }) },
                      {
                        id: 'resend',
                        label: t('journey.review.resend'),
                        icon: RotateCcw,
                        hidden: exam.status === 'pending',
                        onSelect: () =>
                          actions.fire({ method: 'patch', path: journeyPaths.caseExam(detail.id, exam.id), body: { status: 'pending' } }, t('journey.review.resendDone')),
                      },
                      { id: 'up', label: t('journey.item.moveUp'), icon: ArrowUp, disabled: index === 0, onSelect: () => move(index, -1) },
                      { id: 'down', label: t('journey.item.moveDown'), icon: ArrowDown, disabled: index === exams.length - 1, onSelect: () => move(index, 1) },
                      { id: 'delete', label: t('journey.item.delete'), icon: Trash2, tone: 'danger', onSelect: () => setDeleting(exam) },
                    ]}
                  />
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
      {editable && exams.length > 0 ? (
        <Button variant="ghost" size="sm" leftIcon={Plus} onClick={() => setForm({ exam: null })} className="mt-3">
          {t('journey.examsCard.add')}
        </Button>
      ) : null}

      {form ? (
        <ExamFormSheet
          initial={form.exam}
          onClose={() => setForm(null)}
          onSubmit={async (body) => {
            if (form.exam) {
              await actions.send({ method: 'patch', path: journeyPaths.caseExam(detail.id, form.exam.id), body }, t('journey.item.saved'));
            } else {
              await actions.send({ method: 'post', path: journeyPaths.caseExams(detail.id), body }, t('journey.examsCard.added'));
            }
            setForm(null);
          }}
        />
      ) : null}
      {reviewId ? (
        <ExamReviewSheet detail={detail} examId={reviewId} actions={actions} canReview={canReview} canManage={canManage} onClose={() => setReviewId(null)} />
      ) : null}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={t('journey.examsCard.deleteTitle', { name: deleting?.name ?? '' })}
        description={t('journey.examsCard.deleteDescription')}
        confirmLabel={t('journey.item.delete')}
        confirmVariant="danger"
        loading={actions.pending}
        onConfirm={remove}
      />
    </Card>
  );
}
