/**
 * `/orientacoes/exames` — the patient sends pre-op exams: per-exam status (pending, sent/under
 * review, approved, refused with reason), attached files and a camera-friendly upload sheet.
 * Respects the clinic settings (`uploadEnabled`, `maxFilesPerExam`) and closed cases (read-only).
 */
import { JOURNEY_FILE_PURPOSES, type JourneyExamDto, type JourneyMeExamsResponse } from '@jornada/shared';
import { CircleAlert, FileUp, FlaskConical } from 'lucide-react';
import { useState } from 'react';
import { useT } from '@/core/i18n';
import { formatDayMonth } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import { Badge, Button, Card, EmptyState, ErrorState, Notice, PageHeader, ProgressBar, Skeleton, useToast } from '@/core/ui';
import { PATIENT_GUIDANCE_PATH } from '../api';
import { FileList } from '../components/FileViews';
import { UploadSheet } from '../components/UploadSheet';
import { useMyExams, useSubmitExamFiles } from '../hooks/patient';
import { useJourneyRealtime } from '../hooks/realtime';
import { remainingSlots } from '../lib/files';
import { examStatusTone } from '../lib/tones';

export default function ExamsPage() {
  useJourneyRealtime();
  const t = useT();
  const query = useMyExams();
  const data = query.data;

  return (
    <div className="flex flex-col">
      <PageHeader
        backTo={PATIENT_GUIDANCE_PATH}
        backLabel={t('journey.guidance.title')}
        eyebrow={data?.procedureName ?? undefined}
        title={t('journey.exams.title')}
      />
      {query.isPending ? (
        <ExamsSkeleton />
      ) : query.isError ? (
        <Card padding="none" className="mt-6">
          <ErrorState compact error={query.error} onRetry={() => void query.refetch()} />
        </Card>
      ) : !data?.caseId || data.items.length === 0 ? (
        <Card padding="none" className="mt-6">
          <EmptyState icon={FlaskConical} title={t('journey.exams.empty.title')} description={t('journey.exams.empty.description')} />
        </Card>
      ) : (
        <ExamsContent data={data} />
      )}
    </div>
  );
}

function ExamsContent({ data }: { data: JourneyMeExamsResponse }) {
  const t = useT();
  const toast = useToast();
  const submit = useSubmitExamFiles();
  const [target, setTarget] = useState<JourneyExamDto | null>(null);
  const canSend = data.uploadEnabled && !data.readOnly;
  const { summary } = data;

  return (
    <>
      <Card padding="md" className="mt-6">
        <div className="mb-3.5 flex items-baseline justify-between gap-3">
          <h2 className="font-heading text-base font-bold leading-tight">{t('journey.exams.progress')}</h2>
          <span className="text-[0.9375rem] font-semibold text-text-muted">{t('journey.exams.sentOf', { sent: summary.sent, total: summary.total })}</span>
        </div>
        <ProgressBar value={summary.sent} max={summary.total} label={t('journey.exams.progress')} className="h-2" />
        <p className="mt-3.5 text-[0.8125rem] leading-relaxed text-text-muted">
          {summary.toSend > 0 ? t('journey.exams.hint.pending') : summary.awaitingReview > 0 ? t('journey.exams.hint.review') : t('journey.exams.hint.done')}
        </p>
      </Card>

      {data.readOnly ? (
        <Notice tone="neutral" className="mt-4">
          {t('journey.exams.readOnly')}
        </Notice>
      ) : !data.uploadEnabled ? (
        <Notice tone="info" className="mt-4">
          {t('journey.exams.uploadDisabled')}
        </Notice>
      ) : null}

      <ul className="mt-5 flex flex-col gap-3" aria-label={t('journey.exams.title')}>
        {data.items.map((exam) => (
          <li key={exam.id}>
            <ExamCard exam={exam} canSend={canSend} maxFiles={data.maxFilesPerExam} onSend={() => setTarget(exam)} />
          </li>
        ))}
      </ul>

      <UploadSheet
        open={target !== null}
        onOpenChange={(open) => (!open ? setTarget(null) : undefined)}
        title={target ? t('journey.exams.sendTitle', { name: target.name }) : t('journey.exams.title')}
        description={target?.instructions}
        purpose={JOURNEY_FILE_PURPOSES.exam}
        maxFiles={target ? remainingSlots(data.maxFilesPerExam, target.files.length) : data.maxFilesPerExam}
        submitLabel={t('journey.exams.submit')}
        onSubmit={async (fileIds) => {
          if (!target) return;
          await submit.mutateAsync({ examId: target.id, fileIds });
          toast.success(t('journey.exams.sent'), t('journey.exams.sentDescription'));
        }}
      />
    </>
  );
}

function ExamCard({ exam, canSend, maxFiles, onSend }: { exam: JourneyExamDto; canSend: boolean; maxFiles: number; onSend: () => void }) {
  const t = useT();
  const tz = useTimezone();
  const slots = remainingSlots(maxFiles, exam.files.length);
  const needsSending = exam.status === 'pending' || exam.status === 'rejected';
  const showSend = canSend && exam.status !== 'approved' && slots > 0;

  let statusLine: string | null = null;
  if (exam.status === 'submitted' && exam.submittedAt) statusLine = t('journey.exams.submittedAt', { date: formatDayMonth(exam.submittedAt, tz) });
  else if (exam.status === 'approved' && exam.reviewedAt) statusLine = t('journey.exams.approvedAt', { date: formatDayMonth(exam.reviewedAt, tz) });

  return (
    <Card padding="none" className="flex flex-col gap-3 p-4 pr-5">
      <div className="flex items-start gap-3.5">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-[min(0.75rem,var(--jr-radius-input))] bg-accent-soft text-accent-ink">
          <FlaskConical className="size-5" strokeWidth={1.75} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h3 className="font-heading text-[0.9375rem] font-semibold leading-snug">{exam.name}</h3>
            <Badge tone={examStatusTone(exam.status)} size="sm">
              {t(`journey.exam.status.${exam.status}`)}
            </Badge>
            {!exam.required ? (
              <Badge tone="neutral" size="sm">
                {t('journey.exams.optional')}
              </Badge>
            ) : null}
          </div>
          {exam.instructions ? <p className="mt-1 text-[0.8125rem] leading-[1.45] text-text-muted">{exam.instructions}</p> : null}
          {statusLine ? <p className="mt-1 text-[0.8125rem] font-medium text-text-muted">{statusLine}</p> : null}
        </div>
      </div>

      {exam.status === 'rejected' ? (
        <Notice tone="danger" icon={CircleAlert} role={null}>
          <span className="font-semibold">{t('journey.exams.rejected')}</span>
          {exam.rejectionReason ? ` ${exam.rejectionReason}` : null}
        </Notice>
      ) : null}

      <FileList files={exam.files} />

      {showSend ? (
        <Button
          variant={needsSending ? 'primary' : 'secondary'}
          leftIcon={FileUp}
          fullWidth
          onClick={onSend}
          aria-label={`${needsSending ? t('journey.exams.send') : t('journey.exams.sendMore')}: ${exam.name}`}
        >
          {needsSending ? (exam.status === 'rejected' ? t('journey.exams.resend') : t('journey.exams.send')) : t('journey.exams.sendMore')}
        </Button>
      ) : null}
    </Card>
  );
}

function ExamsSkeleton() {
  return (
    <div className="mt-6 flex flex-col gap-3" aria-busy="true">
      <Skeleton className="h-28 rounded-card" />
      {[0, 1, 2].map((i) => (
        <Skeleton key={i} className="h-32 rounded-card" />
      ))}
    </div>
  );
}
