/**
 * Thin wrapper over `useCaseEdit`: `send` (awaitable, throws — used by forms) and `fire`
 * (fire-and-forget with an error toast — used by quick actions such as checkboxes and moves).
 */
import type { JourneyCaseDetailDto } from '@jornada/shared';
import { useCallback } from 'react';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { useToast } from '@/core/ui';
import { type CaseRequest, useCaseEdit } from '../../hooks/staff';

export interface CaseActions {
  send: (req: CaseRequest, success?: string) => Promise<JourneyCaseDetailDto>;
  fire: (req: CaseRequest, success?: string) => void;
  /** Like `fire`, resolving to whether it worked (close a dialog only on success). */
  attempt: (req: CaseRequest, success?: string) => Promise<boolean>;
  pending: boolean;
}

export function useCaseActions(caseId: string): CaseActions {
  const edit = useCaseEdit(caseId);
  const toast = useToast();
  const t = useT();
  const { mutateAsync } = edit;

  const send = useCallback(
    async (req: CaseRequest, success?: string) => {
      const detail = await mutateAsync(req);
      if (success) toast.success(success);
      return detail;
    },
    [mutateAsync, toast],
  );

  const attempt = useCallback(
    (req: CaseRequest, success?: string) =>
      send(req, success).then(
        () => true,
        (err: unknown) => {
          toast.error(t('journey.case.error.save'), errorMessage(err));
          return false;
        },
      ),
    [send, toast, t],
  );

  const fire = useCallback(
    (req: CaseRequest, success?: string) => {
      void attempt(req, success);
    },
    [attempt],
  );

  return { send, fire, attempt, pending: edit.isPending };
}
