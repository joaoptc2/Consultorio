/**
 * Detail panel of the staff agenda (prototype 6, right column): kind, patient, Quando,
 * Profissional, Procedimento, Status (+ journey context) and the actions — WhatsApp reminder
 * (slot `agenda.appointment.reminder`, e.g. an approved template through the clinic's number, with
 * the wa.me link as fallback), app reminder (chat on), the `patient.actions` slot ("Abrir conversa"), Remarcar and
 * Cancelar. The list item renders instantly; the audited detail fills reminders and journey.
 */
import type { AgendaAppointmentDetail, AgendaAppointmentDto } from '@jornada/shared';
import { Ban, CalendarCheck2, CalendarX2, Download, MessageCircleMore, RefreshCw, TriangleAlert, UserRound, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { errorMessage, isApiError } from '@/core/api';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { formatDateTime, formatRelative, formatTime } from '@/core/lib/format';
import { Slot } from '@/core/modules';
import { useTimezone } from '@/core/tenant';
import { ActionsMenu, Button, Card, IconButton, Skeleton, useToast } from '@/core/ui';
import { agendaPaths, patientRecordAgendaPath } from '../api';
import { InfoRow, panelButtonClasses, panelPrimaryButtonClasses } from '../components/parts';
import { useAppointment, useRemind, useResolveReschedule, useUpdateAppointment } from '../hooks/queries';
import { isActiveStatus, isSafeWhatsappUrl, itemName, statusLabel } from '../lib/format';
import { dayKeyOf, dayMonthNumeric, formatTimeRange, weekdayShort } from '../lib/time';

export interface AppointmentDetailPanelProps {
  appointmentId: string;
  /** Row of the week list (shown while the detail loads). */
  item?: AgendaAppointmentDto | null;
  onClose: () => void;
  onEdit: (appointment: AgendaAppointmentDto) => void;
  onCancel: (appointment: AgendaAppointmentDto) => void;
  /** `card`: right column of the page (xl+); `sheet`: inside a Sheet (own title/close). */
  variant?: 'card' | 'sheet';
  className?: string;
}

/** "Ter 15/12 · 07:00–11:30" */
export function whenLabel(appointment: Pick<AgendaAppointmentDto, 'startsAt' | 'endsAt'>, timeZone: string): string {
  const day = dayKeyOf(appointment.startsAt, timeZone);
  const weekday = weekdayShort(day);
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${dayMonthNumeric(day)} · ${formatTimeRange(appointment.startsAt, appointment.endsAt, timeZone)}`;
}

export function AppointmentDetailPanel({ appointmentId, item, onClose, onEdit, onCancel, variant = 'card', className }: AppointmentDetailPanelProps) {
  const t = useT();
  const timeZone = useTimezone();
  const toast = useToast();
  const { can } = useAuth();
  const navigate = useNavigate();
  const canWrite = can('agenda.write');
  const query = useAppointment(appointmentId);
  const remind = useRemind();
  const resolve = useResolveReschedule();
  const update = useUpdateAppointment();

  const detail: AgendaAppointmentDetail | undefined = query.data;
  const appointment: AgendaAppointmentDto | null = detail ?? item ?? null;
  const notFound = query.isError && isApiError(query.error) && query.error.status === 404;

  const shell = (children: ReactNode) =>
    variant === 'card' ? (
      <Card as="section" padding="md" aria-label={t('agenda.detail.label')} className={cn('relative', className)}>
        {children}
      </Card>
    ) : (
      <div className={cn('relative', className)}>{children}</div>
    );

  if (!appointment) {
    if (query.isError) {
      return shell(
        <div className="flex flex-col items-start gap-3">
          <p className="text-[0.9375rem] text-text-muted">{notFound ? t('agenda.staff.notFound') : t('agenda.detail.loadError')}</p>
          <div className="flex gap-2">
            {!notFound ? (
              <Button variant="secondary" size="sm" onClick={() => void query.refetch()}>
                {t('common.retry')}
              </Button>
            ) : null}
            <Button variant="ghost" size="sm" onClick={onClose}>
              {t('agenda.detail.close')}
            </Button>
          </div>
        </div>,
      );
    }
    return shell(
      <div className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-3.5 w-24" />
        <Skeleton className="h-7 w-48" />
        <Skeleton className="mt-2 h-4 w-full" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-3/4" />
        <Skeleton className="mt-4 h-11 w-full rounded-control" />
        <Skeleton className="h-11 w-full rounded-control" />
      </div>,
    );
  }

  const active = isActiveStatus(appointment.status);
  const started = new Date(appointment.startsAt).getTime() <= Date.now();
  const isSurgery = appointment.kind === 'surgery';
  const procedure = isSurgery && appointment.title && appointment.title !== appointment.typeName ? appointment.title : null;
  const request = appointment.status === 'reschedule_requested' ? appointment.rescheduleRequest : null;
  const whatsappUrl = detail?.reminder.whatsappUrl;
  const safeWhatsapp = isSafeWhatsappUrl(whatsappUrl) ? whatsappUrl : null;
  const lastReminderAt = detail?.lastReminderAt ?? appointment.lastReminderAt;

  // wa.me reminder (staff's own WhatsApp): used as is, or as the fallback of the reminder slot.
  const manualReminder = safeWhatsapp ? (
    <a
      href={safeWhatsapp}
      target="_blank"
      rel="noopener noreferrer"
      className={panelPrimaryButtonClasses}
      onClick={() => remind.mutate({ id: appointment.id, via: 'whatsapp' })}
    >
      {t('agenda.detail.whatsapp')}
    </a>
  ) : (
    <>
      <button type="button" className={panelPrimaryButtonClasses} disabled>
        {t('agenda.detail.whatsapp')}
      </button>
      <p className="-mt-1 text-[0.8125rem] text-text-muted">{t('agenda.detail.whatsappNoPhone')}</p>
    </>
  );

  const sendApp = () =>
    remind.mutate(
      { id: appointment.id, via: 'app' },
      {
        onSuccess: (result) => toast.success(result.chatMessageId ? t('agenda.detail.appSentChat') : t('agenda.detail.appSent')),
        onError: (error) => toast.error(t('agenda.detail.remindError'), errorMessage(error)),
      },
    );

  const setStatus = (status: 'completed' | 'no_show') =>
    update.mutate(
      { id: appointment.id, body: { status } },
      {
        onSuccess: () => toast.success(t('agenda.detail.statusSaved')),
        onError: (error) => toast.error(t('agenda.form.error'), errorMessage(error)),
      },
    );

  const keepTime = () => {
    if (!request) return;
    resolve.mutate(
      { id: request.id, body: { resolution: 'kept' } },
      {
        onSuccess: () => toast.success(t('agenda.detail.request.kept')),
        onError: (error) => toast.error(t('agenda.detail.request.error'), errorMessage(error)),
      },
    );
  };

  const menuItems = [
    { id: 'completed', label: t('agenda.detail.markCompleted'), icon: CalendarCheck2, onSelect: () => setStatus('completed'), hidden: !canWrite || !active || !started },
    { id: 'no_show', label: t('agenda.detail.markNoShow'), icon: CalendarX2, onSelect: () => setStatus('no_show'), hidden: !canWrite || !active || !started || !appointment.patient },
    {
      id: 'ics',
      label: t('agenda.detail.downloadIcs'),
      icon: Download,
      onSelect: () => {
        window.location.assign(agendaPaths.ics(appointment.id));
      },
    },
    {
      id: 'patient',
      label: t('agenda.detail.openPatient'),
      icon: UserRound,
      onSelect: () => {
        if (appointment.patient) navigate(patientRecordAgendaPath(appointment.patient.id));
      },
      hidden: !appointment.patient || !can('patients.read'),
    },
    { id: 'cancel', label: t('agenda.detail.cancel'), icon: Ban, tone: 'danger' as const, onSelect: () => onCancel(appointment), hidden: !canWrite || !active },
  ];

  const eyebrow = appointment.patient ? appointment.typeName : t('agenda.block');

  return shell(
    <>
      <div className={cn('absolute flex items-center', variant === 'card' ? 'right-2.5 top-2.5' : '-right-2 -top-2')}>
        <ActionsMenu items={menuItems} label={t('agenda.detail.more')} />
        {variant === 'card' ? <IconButton icon={X} variant="ghost" size="sm" aria-label={t('agenda.detail.close')} onClick={onClose} /> : null}
      </div>
      <p className="pr-20 text-[0.6875rem] font-semibold uppercase leading-4 tracking-[0.22em] text-text-muted">{eyebrow}</p>
      <h2 className="font-heading mt-[0.6875rem] text-[1.25rem] font-bold leading-tight text-text">{itemName(appointment)}</h2>

      <dl className="mt-[0.9375rem] flex flex-col gap-2">
        <InfoRow label={t('agenda.detail.when')}>{whenLabel(appointment, timeZone)}</InfoRow>
        {appointment.admissionAt ? <InfoRow label={t('agenda.detail.admission')}>{formatTime(appointment.admissionAt, timeZone)}</InfoRow> : null}
        {appointment.professional ? <InfoRow label={t('agenda.detail.professional')}>{appointment.professional.name}</InfoRow> : null}
        {appointment.patient ? (
          procedure ? (
            <InfoRow label={t('agenda.detail.procedure')}>{procedure}</InfoRow>
          ) : isSurgery ? null : (
            <InfoRow label={t('agenda.detail.type')}>{appointment.typeName}</InfoRow>
          )
        ) : null}
        <InfoRow label={t('agenda.detail.status')}>
          {[statusLabel(t, appointment.status), detail?.journey?.phaseLabel].filter(Boolean).join(' · ')}
        </InfoRow>
        {detail?.journey?.pendingLabel ? (
          <InfoRow label={t('agenda.detail.pending')}>
            <span className="text-accent-ink">{detail.journey.pendingLabel}</span>
          </InfoRow>
        ) : null}
        {appointment.location ? <InfoRow label={t('agenda.detail.location')}>{appointment.location.name}</InfoRow> : null}
      </dl>

      {appointment.status === 'cancelled' ? (
        <div className="mt-4 rounded-input bg-danger-soft px-3.5 py-2.5 text-sm text-danger-ink">
          {appointment.cancelledAt ? <p className="font-semibold">{t('agenda.detail.cancelledAt', { when: formatDateTime(appointment.cancelledAt, timeZone) })}</p> : null}
          {appointment.cancelReason ? <p>{t('agenda.detail.cancelReason', { reason: appointment.cancelReason })}</p> : null}
        </div>
      ) : null}

      {request ? (
        <div className="mt-4 rounded-input bg-warning-soft px-3.5 py-3 text-sm text-warning-ink" role="status">
          <p className="flex items-center gap-1.5 font-semibold">
            <TriangleAlert className="size-4 shrink-0" aria-hidden="true" />
            {t('agenda.detail.request.title')}
          </p>
          <p className="mt-1 whitespace-pre-line text-text">“{request.message}”</p>
          {request.preferredPeriods ? <p className="mt-1 text-text-muted">{t('agenda.detail.request.periods', { periods: request.preferredPeriods })}</p> : null}
          {canWrite ? (
            <div className="mt-2.5 flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" loading={resolve.isPending} onClick={keepTime}>
                {t('agenda.detail.request.keep')}
              </Button>
              <button
                type="button"
                className="inline-flex h-9 items-center justify-center rounded-control px-3.5 text-[0.8125rem] font-semibold text-danger-ink outline-none transition-colors hover:bg-danger-soft focus-visible:ring-2 focus-visible:ring-danger"
                onClick={() => onCancel(appointment)}
              >
                {t('agenda.detail.request.cancel')}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {appointment.notes ? (
        <div className="mt-4">
          <p className="text-[0.75rem] font-semibold text-text-muted">{t('agenda.detail.notes')}</p>
          <p className="mt-0.5 whitespace-pre-line text-[0.8125rem] leading-[1.45] text-text">{appointment.notes}</p>
        </div>
      ) : null}
      {appointment.patientNotes ? (
        <div className="mt-3">
          <p className="text-[0.75rem] font-semibold text-text-muted">{t('agenda.detail.patientNotes')}</p>
          <p className="mt-0.5 whitespace-pre-line text-[0.8125rem] leading-[1.45] text-text">{appointment.patientNotes}</p>
        </div>
      ) : null}

      {appointment.patient || (canWrite && active) ? (
        // `empty:hidden`: a finished appointment of a patient may end up with no action at all
        // (e.g. without the chat module the `patient.actions` slot renders nothing).
        <div className="mt-4 flex flex-col gap-[0.5625rem] border-t border-border pt-3.5 empty:hidden [&_a]:w-full [&_button]:w-full">
          {appointment.patient && active ? (
            detail ? (
              // A module may send the reminder itself (e.g. WhatsApp template through the clinic's
              // number); the wa.me link below stays as the fallback.
              <Slot
                name="agenda.appointment.reminder"
                props={{
                  appointmentId: appointment.id,
                  patientId: appointment.patient.id,
                  patientName: appointment.patient.name,
                  whatsappUrl: safeWhatsapp,
                  fallback: manualReminder,
                  onReminded: () => remind.mutate({ id: appointment.id, via: 'whatsapp' }),
                }}
                fallback={manualReminder}
              />
            ) : (
              <Skeleton className="h-11 w-full rounded-control" />
            )
          ) : null}
          {appointment.patient && active && detail?.reminder.chatEnabled && detail.reminder.canSendInApp ? (
            <button type="button" className={panelButtonClasses} onClick={sendApp} disabled={remind.isPending}>
              <MessageCircleMore className="size-[1.125rem]" strokeWidth={1.75} aria-hidden="true" />
              {t('agenda.detail.app')}
            </button>
          ) : null}
          {appointment.patient ? <Slot name="patient.actions" props={{ patientId: appointment.patient.id }} /> : null}
          {canWrite && active ? (
            <button type="button" className={panelButtonClasses} onClick={() => onEdit(appointment)}>
              {t('agenda.detail.reschedule')}
            </button>
          ) : null}
          {canWrite && active ? (
            <button
              type="button"
              className="inline-flex h-11 w-full items-center justify-center rounded-control px-4 text-[0.8125rem] font-semibold text-danger-ink outline-none transition-colors hover:bg-danger-soft focus-visible:ring-2 focus-visible:ring-danger"
              onClick={() => onCancel(appointment)}
            >
              {t('agenda.detail.cancel')}
            </button>
          ) : null}
        </div>
      ) : null}

      {lastReminderAt || appointment.sync.state === 'pending' || appointment.sync.state === 'error' || appointment.origin === 'google' ? (
        <div className="mt-4 flex flex-col gap-1 text-[0.8125rem] text-text-muted">
          {lastReminderAt ? <p>{t('agenda.detail.lastReminder', { when: formatRelative(lastReminderAt, timeZone) })}</p> : null}
          {appointment.sync.state === 'pending' ? (
            <p className="inline-flex items-center gap-1.5">
              <RefreshCw className="size-3.5" aria-hidden="true" />
              {t('agenda.detail.sync.pending')}
            </p>
          ) : appointment.sync.state === 'error' ? (
            <p className="text-danger-ink">{t('agenda.detail.sync.error', { error: appointment.sync.error ?? '' })}</p>
          ) : null}
          {appointment.origin === 'google' ? <p>{t('agenda.detail.fromGoogle')}</p> : null}
        </div>
      ) : null}
    </>,
  );
}
