import { Lock } from 'lucide-react';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { Card, ErrorState, Notice, Skeleton } from '@/core/ui';
import { useConversation, useConversationByPatient } from '../hooks/queries';
import { ConversationThread } from './ConversationThread';

/**
 * Patient record tab “Mensagens”: the patient's conversation embedded in the record (created on
 * first access, like `GET /patients/:id/conversation`), with the same composer and quick replies.
 */
export function PatientChatTab({ patientId }: { patientId: string }) {
  const t = useT();
  const { can } = useAuth();
  const allowed = can('chat.read');
  const byPatient = useConversationByPatient(patientId, allowed);
  // Live detail (kept fresh by sockets and mutations) once the id is known.
  const detail = useConversation(byPatient.data?.id);
  const conversation = detail.data ?? byPatient.data;

  if (!allowed) {
    return (
      <Notice tone="neutral" icon={Lock} className="mt-5">
        {t('chat.tab.forbidden')}
      </Notice>
    );
  }

  return (
    <Card padding="none" className="mt-5 flex h-[min(40rem,calc(100dvh-12rem))] min-h-[26rem] flex-col overflow-hidden">
      {conversation ? (
        <ConversationThread conversation={conversation} variant="embedded" className="flex-1" />
      ) : byPatient.isError ? (
        <div className="flex flex-1 items-center justify-center">
          <ErrorState error={byPatient.error} onRetry={() => void byPatient.refetch()} />
        </div>
      ) : (
        <div className="flex flex-1 flex-col" aria-busy="true">
          <span className="sr-only">{t('chat.tab.loading')}</span>
          <div className="flex items-center gap-3 border-b border-border px-5 py-4">
            <Skeleton className="h-5 w-48" />
          </div>
          <div className="flex flex-1 flex-col gap-4 bg-bg/50 p-5">
            <Skeleton className="h-14 w-2/3 rounded-[min(1rem,var(--jr-radius-card))]" />
            <Skeleton className="ml-auto h-11 w-1/2 rounded-[min(1rem,var(--jr-radius-card))]" />
          </div>
        </div>
      )}
    </Card>
  );
}
