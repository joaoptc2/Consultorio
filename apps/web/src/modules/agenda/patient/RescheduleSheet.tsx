/**
 * "Remarcar" bottom sheet of the patient: free message to the team + preferred periods (quick
 * chips and free text). The current time stays reserved until the team answers.
 */
import type { AgendaPatientAppointmentDto } from '@jornada/shared';
import { useEffect, useId, useState } from 'react';
import { isApiError } from '@/core/api';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { useTimezone } from '@/core/tenant';
import { Button, Input, Sheet, Textarea, useToast } from '@/core/ui';
import { useRequestReschedule } from '../hooks/queries';
import { patientWhenLine } from '../lib/format';

const PERIOD_KEYS = ['morning', 'afternoon', 'evening', 'weekdays', 'saturday'] as const;
type PeriodKey = (typeof PERIOD_KEYS)[number];

/** Joins the chosen chips and the free text ("Manhãs, Sábados · depois das 10h"). */
export function preferredPeriodsText(labels: string[], free: string): string | null {
  const chips = labels.join(', ');
  const text = free.trim();
  const out = [chips, text].filter(Boolean).join(' · ');
  return out ? out.slice(0, 300) : null;
}

export function RescheduleSheet({
  appointment,
  open,
  onOpenChange,
}: {
  appointment: AgendaPatientAppointmentDto | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT();
  const timeZone = useTimezone();
  const toast = useToast();
  const mutation = useRequestReschedule();
  const formId = useId();
  const [message, setMessage] = useState('');
  const [periods, setPeriods] = useState<PeriodKey[]>([]);
  const [free, setFree] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Fresh form for each appointment.
  useEffect(() => {
    if (open) {
      setMessage('');
      setPeriods([]);
      setFree('');
      setError(null);
    }
  }, [open, appointment?.id]);

  const togglePeriod = (key: PeriodKey) => setPeriods((current) => (current.includes(key) ? current.filter((k) => k !== key) : [...current, key]));

  const submit = () => {
    if (!appointment) return;
    const text = message.trim();
    if (!text) {
      setError(t('agenda.reschedule.messageRequired'));
      return;
    }
    setError(null);
    const labels = PERIOD_KEYS.filter((k) => periods.includes(k)).map((k) => t(`agenda.reschedule.period.${k}`));
    mutation.mutate(
      { id: appointment.id, body: { message: text, preferredPeriods: preferredPeriodsText(labels, free) } },
      {
        onSuccess: () => {
          toast.success(t('agenda.patient.requestSent'), t('agenda.reschedule.sent'));
          onOpenChange(false);
        },
        onError: (err) => {
          const fieldError = isApiError(err) ? err.fieldErrors.message : undefined;
          if (fieldError) setError(fieldError);
          else toast.error(t('agenda.reschedule.error'), isApiError(err) ? err.message : undefined);
        },
      },
    );
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => !mutation.isPending && onOpenChange(next)}
      side="bottom"
      title={t('agenda.reschedule.title')}
      description={t('agenda.reschedule.description')}
      footer={
        <Button type="submit" form={formId} fullWidth size="lg" loading={mutation.isPending}>
          {t('agenda.reschedule.submit')}
        </Button>
      }
    >
      {appointment ? (
        <form
          id={formId}
          className="flex flex-col gap-5 pt-2"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          noValidate
        >
          <div className="rounded-input bg-surface-muted px-4 py-3">
            <p className="text-[0.9375rem] font-bold leading-snug text-text">{appointment.label}</p>
            <p className="mt-0.5 text-sm text-text-muted">{patientWhenLine(t, appointment, timeZone)}</p>
          </div>
          <Textarea
            label={t('agenda.reschedule.message')}
            placeholder={t('agenda.reschedule.messagePlaceholder')}
            value={message}
            onChange={(event) => {
              setMessage(event.target.value);
              if (error) setError(null);
            }}
            maxLength={1000}
            rows={3}
            error={error}
            required
            autoFocus
          />
          <fieldset className="flex flex-col gap-2.5">
            <legend className="mb-1 text-sm font-semibold text-text">{t('agenda.reschedule.periods')}</legend>
            <p className="-mt-1 text-[0.8125rem] text-text-muted">{t('agenda.reschedule.periodsHint')}</p>
            <div className="flex flex-wrap gap-2">
              {PERIOD_KEYS.map((key) => {
                const active = periods.includes(key);
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={active}
                    onClick={() => togglePeriod(key)}
                    className={cn(
                      'inline-flex h-11 items-center rounded-control border-[1.5px] px-4 text-[0.875rem] font-semibold transition-colors',
                      active ? 'border-primary bg-primary text-primary-fg' : 'border-border bg-surface text-text hover:bg-surface-muted',
                    )}
                  >
                    {t(`agenda.reschedule.period.${key}`)}
                  </button>
                );
              })}
            </div>
            <Input
              aria-label={t('agenda.reschedule.periods')}
              placeholder={t('agenda.reschedule.periodsPlaceholder')}
              value={free}
              onChange={(event) => setFree(event.target.value)}
              maxLength={200}
            />
          </fieldset>
        </form>
      ) : null}
    </Sheet>
  );
}
