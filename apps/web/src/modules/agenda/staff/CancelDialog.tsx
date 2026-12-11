/** "Cancelar agendamento" confirmation: optional reason + notify the patient. */
import type { AgendaAppointmentDto } from '@jornada/shared';
import { useEffect, useState } from 'react';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { useTimezone } from '@/core/tenant';
import { Button, Checkbox, Dialog, Textarea, useToast } from '@/core/ui';
import { useCancelAppointment } from '../hooks/queries';
import { itemName } from '../lib/format';
import { dayKeyOf, dayMonthLong, formatTimeRange, weekdayLong } from '../lib/time';

export function CancelDialog({
  appointment,
  open,
  onOpenChange,
  onCancelled,
}: {
  appointment: AgendaAppointmentDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCancelled?: (appointment: AgendaAppointmentDto) => void;
}) {
  const t = useT();
  const timeZone = useTimezone();
  const toast = useToast();
  const mutation = useCancelAppointment();
  const [reason, setReason] = useState('');
  const [notify, setNotify] = useState(true);

  useEffect(() => {
    if (open) {
      setReason('');
      setNotify(true);
    }
  }, [open]);

  if (!appointment) return null;
  const day = dayKeyOf(appointment.startsAt, timeZone);
  const when = `${weekdayLong(day)}, ${dayMonthLong(day)} · ${formatTimeRange(appointment.startsAt, appointment.endsAt, timeZone)}`;

  const confirm = () => {
    mutation.mutate(
      { id: appointment.id, body: { reason: reason.trim() || null, notifyPatient: appointment.patient ? notify : false } },
      {
        onSuccess: (cancelled) => {
          toast.success(t('agenda.cancel.done'));
          onOpenChange(false);
          onCancelled?.(cancelled);
        },
        onError: (error) => toast.error(t('agenda.cancel.error'), errorMessage(error)),
      },
    );
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !mutation.isPending && onOpenChange(next)}
      title={t('agenda.cancel.title')}
      description={t('agenda.cancel.description', { label: appointment.label, name: itemName(appointment), when })}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={mutation.isPending}>
            {t('agenda.cancel.keep')}
          </Button>
          <Button variant="danger" onClick={confirm} loading={mutation.isPending}>
            {t('agenda.cancel.confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Textarea
          label={t('agenda.cancel.reason')}
          placeholder={t('agenda.cancel.reasonPlaceholder')}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          rows={2}
          maxLength={500}
          optional
        />
        {appointment.patient ? <Checkbox label={t('agenda.cancel.notify')} checked={notify} onChange={(event) => setNotify(event.target.checked)} /> : null}
      </div>
    </Dialog>
  );
}
