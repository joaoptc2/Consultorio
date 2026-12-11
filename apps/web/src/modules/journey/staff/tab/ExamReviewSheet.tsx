/**
 * Exam review: large preview of the sent files (images inline, PDFs in a same-origin iframe via
 * `/api/files/:id`), approve / reject with a reason / ask to resend, and attach files on behalf of
 * the patient (documents received by e-mail or at the front desk).
 */
import { JOURNEY_FILE_PURPOSES } from '@jornada/shared';
import type { JourneyCaseDetailDto, JourneyExamDto, JourneyPublicSettings } from '@jornada/shared';
import { Check, Paperclip, RotateCcw, X } from 'lucide-react';
import { useState } from 'react';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { formatDateTime } from '@/core/lib/format';
import { useModuleSettings } from '@/core/modules';
import { useTimezone } from '@/core/tenant';
import { Badge, Button, EmptyState, Notice, Sheet, Textarea } from '@/core/ui';
import { journeyPaths } from '../../api';
import { FilePreview } from '../../components/FileViews';
import { UploadSheet } from '../../components/UploadSheet';
import { remainingSlots } from '../../lib/files';
import { examStatusTone } from '../../lib/tones';
import type { CaseActions } from './useCaseActions';

const DEFAULT_MAX_FILES = 10;

export function ExamReviewSheet({
  detail,
  examId,
  actions,
  canReview,
  canManage,
  onClose,
}: {
  detail: JourneyCaseDetailDto;
  examId: string;
  actions: CaseActions;
  canReview: boolean;
  canManage: boolean;
  onClose: () => void;
}) {
  const t = useT();
  const tz = useTimezone();
  const settings = useModuleSettings<Partial<JourneyPublicSettings>>('journey');
  const maxFiles = settings.maxFilesPerExam ?? DEFAULT_MAX_FILES;
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'approve' | 'reject' | 'resend' | null>(null);
  const [attaching, setAttaching] = useState(false);

  const exam: JourneyExamDto | undefined = detail.exams.find((e) => e.id === examId);
  const open = detail.active;

  const run = async (kind: 'approve' | 'reject' | 'resend', fn: () => Promise<unknown>) => {
    setBusy(kind);
    setError(null);
    try {
      await fn();
      setRejecting(false);
      setReason('');
    } catch (e) {
      setError(errorMessage(e, t('journey.form.error.save')));
    } finally {
      setBusy(null);
    }
  };

  if (!exam) {
    return (
      <Sheet open onOpenChange={(o) => !o && onClose()} title={t('journey.review.title')} widthClassName="md:max-w-2xl">
        <EmptyState compact title={t('journey.review.gone')} />
      </Sheet>
    );
  }

  const approve = () =>
    run('approve', () =>
      actions.send({ method: 'post', path: journeyPaths.caseExamReview(detail.id, exam.id), body: { decision: 'approve' } }, t('journey.review.approved', { name: exam.name })),
    );

  const reject = () => {
    const text = reason.trim();
    if (!text) {
      setReasonError(t('journey.review.reasonRequired'));
      return;
    }
    setReasonError(null);
    void run('reject', () =>
      actions.send(
        { method: 'post', path: journeyPaths.caseExamReview(detail.id, exam.id), body: { decision: 'reject', reason: text } },
        t('journey.review.rejected', { name: exam.name }),
      ),
    );
  };

  const resend = () =>
    run('resend', () =>
      actions.send({ method: 'patch', path: journeyPaths.caseExam(detail.id, exam.id), body: { status: 'pending' } }, t('journey.review.resendDone')),
    );

  const slots = remainingSlots(maxFiles, exam.files.length);
  const canDecide = open && canReview;
  const canApprove = canDecide && exam.status !== 'approved';
  const canReject = canDecide && (exam.status === 'submitted' || exam.status === 'approved');
  const canResend = open && canManage && exam.status !== 'pending';
  const canAttach = open && canManage && exam.status !== 'approved' && slots > 0;

  const footer =
    canApprove || canReject || canResend ? (
      rejecting ? (
        <div className="flex w-full flex-wrap justify-end gap-3">
          <Button variant="ghost" onClick={() => setRejecting(false)} disabled={busy !== null}>
            {t('journey.form.cancel')}
          </Button>
          <Button variant="danger" leftIcon={X} onClick={reject} loading={busy === 'reject'}>
            {t('journey.review.rejectConfirm')}
          </Button>
        </div>
      ) : (
        <div className="flex w-full flex-wrap items-center justify-end gap-3">
          {canResend ? (
            <Button variant="ghost" leftIcon={RotateCcw} onClick={() => void resend()} loading={busy === 'resend'} disabled={busy !== null && busy !== 'resend'} className="mr-auto">
              {t('journey.review.resend')}
            </Button>
          ) : null}
          {canReject ? (
            <Button variant="secondary" leftIcon={X} onClick={() => setRejecting(true)} disabled={busy !== null}>
              {t('journey.review.reject')}
            </Button>
          ) : null}
          {canApprove ? (
            <Button leftIcon={Check} onClick={() => void approve()} loading={busy === 'approve'} disabled={busy !== null && busy !== 'approve'}>
              {t('journey.review.approve')}
            </Button>
          ) : null}
        </div>
      )
    ) : undefined;

  return (
    <>
      <Sheet
        open={!attaching}
        onOpenChange={(o) => !o && busy === null && onClose()}
        title={exam.name}
        description={detail.patient.name}
        widthClassName="md:max-w-2xl"
        footer={footer}
      >
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone={examStatusTone(exam.status)}>{t(`journey.exam.status.${exam.status}`)}</Badge>
            {!exam.required ? <Badge tone="neutral">{t('journey.exams.optional')}</Badge> : null}
            {exam.submittedAt ? (
              <span className="text-[0.8125rem] text-text-muted">{t('journey.exams.submittedAt', { date: formatDateTime(exam.submittedAt, tz) })}</span>
            ) : null}
          </div>
          {exam.instructions ? <p className="text-sm leading-relaxed text-text-muted">{exam.instructions}</p> : null}
          {exam.reviewedAt && exam.reviewedBy && exam.status !== 'submitted' ? (
            <p className="text-[0.8125rem] text-text-muted">
              {t(exam.status === 'rejected' ? 'journey.review.rejectedBy' : 'journey.review.approvedBy', {
                name: exam.reviewedBy.name,
                date: formatDateTime(exam.reviewedAt, tz),
              })}
            </p>
          ) : null}
          {exam.status === 'rejected' && exam.rejectionReason ? (
            <Notice tone="danger" role={null} title={t('journey.review.reasonLabel')}>
              {exam.rejectionReason}
            </Notice>
          ) : null}
          {error ? <Notice tone="danger">{error}</Notice> : null}
          {rejecting ? (
            <Textarea
              label={t('journey.review.reason')}
              hint={t('journey.review.reasonHint')}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              error={reasonError ?? undefined}
              rows={3}
              maxLength={500}
              autoFocus
            />
          ) : null}
          {exam.files.length > 0 ? (
            <FilePreview files={exam.files} />
          ) : (
            <EmptyState compact title={t('journey.review.noFiles')} description={t('journey.review.noFilesDescription')} />
          )}
          {canAttach ? (
            <Button variant="secondary" leftIcon={Paperclip} onClick={() => setAttaching(true)} className="self-start">
              {t('journey.review.attach')}
            </Button>
          ) : null}
        </div>
      </Sheet>
      {attaching ? (
        <UploadSheet
          open
          onOpenChange={(o) => !o && setAttaching(false)}
          title={t('journey.review.attachTitle', { name: exam.name })}
          description={t('journey.review.attachDescription')}
          purpose={JOURNEY_FILE_PURPOSES.exam}
          patientId={detail.patient.id}
          maxFiles={slots}
          hideCamera
          submitLabel={t('journey.review.attachSubmit')}
          onSubmit={async (fileIds) => {
            await actions.send({ method: 'post', path: journeyPaths.caseExamFiles(detail.id, exam.id), body: { fileIds } }, t('journey.review.attached'));
          }}
        />
      ) : null}
    </>
  );
}
