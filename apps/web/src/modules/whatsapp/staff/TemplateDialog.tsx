import type { WhatsAppPatientStatus, WhatsAppStaffTemplateKey } from '@jornada/shared';
import { Send } from 'lucide-react';
import { useState } from 'react';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { formatDayMonth, formatTime } from '@/core/lib/format';
import { useBootstrap, useTimezone } from '@/core/tenant';
import { Button, Dialog, EmptyState, Notice, Select, useToast } from '@/core/ui';
import { useSendTemplate } from '../hooks/queries';
import { templateParamLabels, templatePreview } from '../lib/format';

/** WhatsApp-like bubble with the filled template and its buttons. */
export function TemplatePreview({ text, buttons }: { text: string; buttons: string[] }) {
  const t = useT();
  return (
    <figure className="flex flex-col gap-1 rounded-input bg-surface-muted p-3" aria-label={t('whatsapp.template.preview')}>
      <div className="max-w-[22rem] self-start rounded-input rounded-tl-none border border-border bg-surface px-3.5 py-2.5 shadow-sm">
        <p className="whitespace-pre-line text-[0.875rem] leading-relaxed">{text}</p>
      </div>
      {buttons.length > 0 ? (
        <div className="flex max-w-[22rem] flex-col gap-1">
          {buttons.map((b) => (
            <span key={b} className="rounded-input border border-border bg-surface px-3 py-1.5 text-center text-[0.8125rem] font-semibold">
              {b}
            </span>
          ))}
        </div>
      ) : null}
    </figure>
  );
}

/**
 * Approved-template picker (outside the 24 h window): approved templates only, the parameters the
 * server will fill (first name, clinic, date/time of the chosen appointment) with a live preview,
 * and the consent requirement. Sends `POST /patients/:id/templates/send`.
 */
export function TemplateDialog({
  open,
  onOpenChange,
  patientId,
  patientName,
  status,
  initialKey,
  initialAppointmentId,
  onSent,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  patientId: string;
  patientName: string;
  status: WhatsAppPatientStatus;
  initialKey?: WhatsAppStaffTemplateKey;
  initialAppointmentId?: string;
  onSent?: () => void;
}) {
  const t = useT();
  const tz = useTimezone();
  const brand = useBootstrap().theme.brand.name;
  const toast = useToast();
  const send = useSendTemplate(patientId);
  const approved = status.templates.filter((tpl) => tpl.approved);
  const [key, setKey] = useState<WhatsAppStaffTemplateKey | null>(
    (initialKey && approved.some((a) => a.key === initialKey) ? initialKey : approved[0]?.key) ?? null,
  );
  const [appointmentId, setAppointmentId] = useState<string>(initialAppointmentId ?? status.appointments[0]?.id ?? '');
  const selected = approved.find((tpl) => tpl.key === key) ?? null;
  const needsAppointment = !!selected?.needs.includes('appointmentId');
  const appointment = status.appointments.find((a) => a.id === appointmentId) ?? null;
  const consentRequired = status.templateBlockedReason === 'consent_required';
  const blocked = status.templateBlockedReason !== null;
  const preview = key
    ? templatePreview(key, {
        patientName,
        brand,
        appointmentStartsAt: needsAppointment ? appointment?.startsAt : null,
        timeZone: tz,
        labels: templateParamLabels(key, t),
      })
    : null;
  const canSend = !!selected && !blocked && (!needsAppointment || !!appointment);

  const submit = async () => {
    if (!selected || !canSend) return;
    try {
      await send.mutateAsync({ key: selected.key, params: needsAppointment && appointment ? { appointmentId: appointment.id } : {} });
      toast.success(t('whatsapp.template.sent'), t('whatsapp.template.sentHint'));
      onSent?.();
      onOpenChange(false);
    } catch (error) {
      toast.error(t('whatsapp.template.sendError'), errorMessage(error));
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('whatsapp.template.title')}
      description={t('whatsapp.template.description')}
      size="lg"
      footer={
        approved.length > 0 ? (
          <>
            <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={send.isPending}>
              {t('common.cancel')}
            </Button>
            <Button leftIcon={Send} disabled={!canSend} loading={send.isPending} onClick={() => void submit()}>
              {t('whatsapp.template.send')}
            </Button>
          </>
        ) : undefined
      }
    >
      {approved.length === 0 ? (
        <EmptyState compact title={t('whatsapp.template.noneApproved')} description={t('whatsapp.template.noneApprovedHint')} />
      ) : (
        <div className="flex flex-col gap-4">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm font-semibold">{t('whatsapp.template.pick')}</legend>
            {approved.map((tpl) => {
              const checked = tpl.key === key;
              return (
                <label
                  key={tpl.key}
                  className={cn(
                    'flex cursor-pointer items-start gap-3 rounded-input border px-3.5 py-3 transition-colors',
                    checked ? 'border-primary bg-primary/5' : 'border-border hover:bg-surface-muted',
                  )}
                >
                  <input
                    type="radio"
                    name="wa-template"
                    value={tpl.key}
                    checked={checked}
                    onChange={() => setKey(tpl.key)}
                    className="mt-1 size-4 shrink-0 accent-[var(--jr-primary)]"
                  />
                  <span className="min-w-0">
                    <span className="block text-[0.9375rem] font-semibold">{t(`whatsapp.template.${tpl.key}`)}</span>
                    <span className="block text-[0.8125rem] leading-relaxed text-text-muted">{t(`whatsapp.template.${tpl.key}.description`)}</span>
                  </span>
                </label>
              );
            })}
          </fieldset>

          {needsAppointment ? (
            status.appointments.length > 0 ? (
              <Select
                label={t('whatsapp.template.appointment')}
                value={appointmentId}
                onChange={(e) => setAppointmentId(e.target.value)}
                options={status.appointments.map((a) => ({
                  value: a.id,
                  label: [`${formatDayMonth(a.startsAt, tz)}, ${formatTime(a.startsAt, tz)}`, a.title, a.professionalName].filter(Boolean).join(' · '),
                }))}
              />
            ) : (
              <Notice tone="warning">{t('whatsapp.template.noAppointments')}</Notice>
            )
          ) : null}

          {preview ? (
            <div className="flex flex-col gap-2">
              <span className="text-sm font-semibold">{t('whatsapp.template.preview')}</span>
              <TemplatePreview text={preview.text} buttons={preview.buttons} />
              <dl className="grid gap-x-4 gap-y-1 text-[0.8125rem] sm:grid-cols-2">
                {preview.params.map((p) => (
                  <div key={p.label} className="flex gap-1.5">
                    <dt className="text-text-muted">{p.label}:</dt>
                    <dd className="font-medium">{p.value ?? '—'}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-[0.75rem] text-text-muted">{t('whatsapp.template.paramsHint')}</p>
            </div>
          ) : null}

          {consentRequired ? (
            <Notice tone="warning" title={t('whatsapp.template.consentRequired')}>
              {t('whatsapp.template.consentRequiredHint')}
            </Notice>
          ) : blocked ? (
            <Notice tone="warning">{t(`whatsapp.template.blocked.${status.templateBlockedReason}`)}</Notice>
          ) : (
            <p className="text-[0.8125rem] text-text-muted">{t('whatsapp.template.consentOk')}</p>
          )}
        </div>
      )}
    </Dialog>
  );
}
