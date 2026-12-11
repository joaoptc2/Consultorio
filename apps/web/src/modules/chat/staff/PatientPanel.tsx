import type { ChatConversationDetail } from '@jornada/shared';
import { ArchiveRestore, ArrowUpRight, Lock, Mail, Phone, UserRoundCheck, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { errorMessage } from '@/core/api';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { formatPhone } from '@/core/lib/format';
import { Slot, useHasSlot } from '@/core/modules';
import { useToast } from '@/core/ui';
import { useAssignConversation, useSetConversationStatus } from '../hooks/queries';
import { AssignDialog } from './AssignDialog';
import { panelButtonClasses } from './styles';

/**
 * Right column of the inbox (prototype 7, “PACIENTE”): name, the `patient.summary` slot (journey),
 * the `patient.actions` slot (agenda “Ver na agenda”…) and the chat actions “Encaminhar ao médico” /
 * “Encerrar conversa”. Without the summary slot it shows the patient's contacts instead.
 */
export function PatientPanel({ conversation, className }: { conversation: ChatConversationDetail; className?: string }) {
  const t = useT();
  const { can } = useAuth();
  const toast = useToast();
  const hasSummary = useHasSlot('patient.summary');
  const hasActions = useHasSlot('patient.actions');
  const setStatus = useSetConversationStatus();
  const assign = useAssignConversation();
  const [assignOpen, setAssignOpen] = useState(false);
  const closed = conversation.status === 'closed';
  const { patient } = conversation;

  const toggleStatus = async () => {
    try {
      await setStatus.mutateAsync({ id: conversation.id, status: closed ? 'open' : 'closed' });
      toast.success(closed ? t('chat.thread.reopened') : t('chat.thread.closed'));
    } catch (error) {
      toast.error(t('chat.thread.statusError'), errorMessage(error));
    }
  };

  const clearAssignee = async () => {
    try {
      await assign.mutateAsync({ id: conversation.id, userId: null });
      toast.success(t('chat.assign.cleared'));
    } catch (error) {
      toast.error(t('chat.assign.error'), errorMessage(error));
    }
  };

  return (
    <div className={cn('flex flex-col', className)}>
      <p className="eyebrow text-[0.625rem] text-text-muted">{t('chat.panel.eyebrow')}</p>
      <h2 className="mt-3 break-words text-lg font-bold leading-tight">
        {can('patients.read') ? (
          <Link to={`/painel/pacientes/${encodeURIComponent(patient.id)}`} className="rounded-sm hover:underline hover:underline-offset-4">
            {patient.name}
          </Link>
        ) : (
          patient.name
        )}
      </h2>

      <div className="mt-3.5">
        {hasSummary ? (
          <Slot name="patient.summary" props={{ patientId: patient.id }} />
        ) : (
          <dl className="flex flex-col gap-3">
            {patient.email ? (
            <div>
              <dt className="text-[0.875rem] text-text-muted">{t('chat.panel.email')}</dt>
              <dd className="mt-0.5 break-all text-[0.9375rem] font-semibold">
                <a href={`mailto:${patient.email}`} className="inline-flex items-center gap-1.5 hover:underline">
                  <Mail className="size-4 shrink-0 text-text-muted" aria-hidden="true" />
                  {patient.email}
                </a>
              </dd>
            </div>
            ) : null}
            {patient.phone ? (
              <div>
                <dt className="text-[0.875rem] text-text-muted">{t('chat.panel.phone')}</dt>
                <dd className="mt-0.5 text-[0.9375rem] font-semibold">
                  <a href={`tel:${patient.phone}`} className="inline-flex items-center gap-1.5 hover:underline">
                    <Phone className="size-4 shrink-0 text-text-muted" aria-hidden="true" />
                    {formatPhone(patient.phone)}
                  </a>
                </dd>
              </div>
            ) : null}
          </dl>
        )}
      </div>

      {conversation.assignedTo ? (
        <div className="mt-4 flex items-center gap-2 rounded-input bg-info-soft px-3 py-2.5 text-[0.8125rem] text-info-ink">
          <UserRoundCheck className="size-4 shrink-0" aria-hidden="true" />
          <p className="min-w-0 flex-1">
            {t('chat.panel.assignedTo')} <strong className="font-semibold">{conversation.assignedTo.name}</strong>
          </p>
          {can('chat.assign') ? (
            <button
              type="button"
              onClick={() => void clearAssignee()}
              disabled={assign.isPending}
              className="-my-1 -mr-1 flex size-8 shrink-0 items-center justify-center rounded-control hover:bg-info/10 disabled:opacity-50"
              aria-label={t('chat.panel.clearAssignee', { name: conversation.assignedTo.name })}
            >
              <X className="size-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
      ) : null}

      <div className="mt-4 flex flex-col gap-4 border-t border-border pt-4 [&_a]:w-full [&_button]:w-full">
        {hasActions ? <Slot name="patient.actions" props={{ patientId: patient.id }} /> : null}
        {can('chat.assign') ? (
          <button type="button" className={panelButtonClasses} onClick={() => setAssignOpen(true)}>
            {conversation.assignedTo ? t('chat.assign.change') : t('chat.assign.action')}
          </button>
        ) : null}
      </div>

      {can('chat.reply') ? (
        <button
          type="button"
          onClick={() => void toggleStatus()}
          disabled={setStatus.isPending}
          className="mt-3 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-control px-4 text-[0.875rem] font-semibold text-text-muted transition-colors hover:bg-surface-muted hover:text-text disabled:opacity-50"
        >
          {closed ? <ArchiveRestore className="size-4" aria-hidden="true" /> : <Lock className="size-4" aria-hidden="true" />}
          {closed ? t('chat.thread.reopen') : t('chat.thread.close')}
        </button>
      ) : null}

      {can('patients.read') ? (
        <Link
          to={`/painel/pacientes/${encodeURIComponent(patient.id)}`}
          className="mt-1 inline-flex min-h-11 w-full items-center justify-center gap-1.5 rounded-control px-4 text-[0.875rem] font-semibold text-text-muted transition-colors hover:bg-surface-muted hover:text-text"
        >
          {t('chat.thread.openRecord')}
          <ArrowUpRight className="size-4" aria-hidden="true" />
        </Link>
      ) : null}

      {can('chat.assign') ? <AssignDialog open={assignOpen} onOpenChange={setAssignOpen} conversation={conversation} /> : null}
    </div>
  );
}
