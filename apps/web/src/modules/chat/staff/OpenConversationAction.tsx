import { MessageCircle } from 'lucide-react';
import { Link, useLocation } from 'react-router';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { STAFF_INBOX_PATH, staffPatientConversationPath } from '../api';
import { panelButtonClasses } from './styles';

/**
 * Slot `patient.actions` → “Abrir conversa”: opens the patient's conversation in the inbox (created
 * on first access). Hidden for users without `chat.read` and inside the inbox itself.
 */
export function OpenConversationAction({ patientId }: { patientId: string }) {
  const t = useT();
  const { can } = useAuth();
  const { pathname } = useLocation();
  if (!patientId || !can('chat.read') || pathname.startsWith(STAFF_INBOX_PATH)) return null;
  return (
    <Link to={staffPatientConversationPath(patientId)} className={panelButtonClasses}>
      <MessageCircle className="size-[1.125rem]" strokeWidth={1.75} aria-hidden="true" />
      {t('chat.action.openConversation')}
    </Link>
  );
}
