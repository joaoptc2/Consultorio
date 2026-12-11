import { Send } from 'lucide-react';
import { useState } from 'react';
import type { AgendaAppointmentReminderSlotProps } from '@/core/modules';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { useModuleSettings } from '@/core/modules';
import { primaryActionButtonClasses } from '../components/styles';
import { useWhatsAppPatient } from '../hooks/queries';
import { TemplateDialog } from './TemplateDialog';

/**
 * Slot `agenda.appointment.reminder`: when the clinic's number is connected, the patient
 * authorized WhatsApp and `jr_lembrete_compromisso` is approved, the reminder goes as that template
 * (with “Confirmar presença” / “Preciso remarcar”, answered back into the agenda). Otherwise —
 * or while loading — the agenda's wa.me fallback is shown; it also stays as a secondary link.
 */
export function AppointmentReminder({ appointmentId, patientId, patientName, whatsappUrl, fallback, onReminded }: AgendaAppointmentReminderSlotProps) {
  const t = useT();
  const { can } = useAuth();
  const connected = useModuleSettings<{ connected?: boolean }>('whatsapp').connected === true;
  const allowed = connected && can('whatsapp.templates.send');
  const query = useWhatsAppPatient(patientId, allowed);
  const [open, setOpen] = useState(false);
  const status = query.data;
  const template = status?.templates.find((tpl) => tpl.key === 'jr_lembrete_compromisso');
  const ready = allowed && !!status && status.connected && status.templateBlockedReason === null && !!template?.approved;
  if (!ready) return <>{fallback}</>;

  return (
    <>
      <button type="button" className={primaryActionButtonClasses} onClick={() => setOpen(true)}>
        <Send className="size-[1.125rem]" aria-hidden="true" />
        {t('whatsapp.reminder.send')}
      </button>
      <p className="-mt-1 text-[0.8125rem] leading-relaxed text-text-muted">
        {t('whatsapp.reminder.hint')}
        {whatsappUrl ? (
          <>
            {' '}
            <a href={whatsappUrl} target="_blank" rel="noopener noreferrer" className="font-semibold text-text underline underline-offset-2" onClick={onReminded}>
              {t('whatsapp.reminder.manual')}
            </a>
          </>
        ) : null}
      </p>
      {open && status ? (
        <TemplateDialog
          open={open}
          onOpenChange={setOpen}
          patientId={patientId}
          patientName={patientName}
          status={status}
          initialKey="jr_lembrete_compromisso"
          initialAppointmentId={appointmentId}
          onSent={onReminded}
        />
      ) : null}
    </>
  );
}
