/**
 * Guidance task of kind `upload` (e.g. dressing photo): pick/take photos, then complete the task
 * with the uploaded file ids.
 */
import { JOURNEY_FILE_PURPOSES, type JourneyTaskPhase } from '@jornada/shared';
import { useT } from '@/core/i18n';
import { useToast } from '@/core/ui';
import { UploadSheet } from '../components/UploadSheet';
import { useCompleteTask } from '../hooks/patient';

export interface UploadTarget {
  taskId: string;
  title: string;
  description: string | null;
  phase?: JourneyTaskPhase;
}

/** Max files per guidance upload (API: `fileIds` max 10). */
const MAX_TASK_FILES = 10;

export function TaskUploadSheet({ target, onClose }: { target: UploadTarget | null; onClose: () => void }) {
  const t = useT();
  const toast = useToast();
  const complete = useCompleteTask();
  return (
    <UploadSheet
      open={target !== null}
      onOpenChange={(open) => (!open ? onClose() : undefined)}
      title={target?.title ?? t('journey.upload.title')}
      description={target?.description}
      purpose={JOURNEY_FILE_PURPOSES.taskUpload}
      maxFiles={MAX_TASK_FILES}
      submitLabel={t('journey.upload.submitTask')}
      onSubmit={async (fileIds) => {
        if (!target) return;
        await complete.mutateAsync({ taskId: target.taskId, phase: target.phase, fileIds });
        toast.success(t('journey.upload.taskDone'));
      }}
    />
  );
}
