/**
 * `/painel/agenda` — team agenda (prototype 6): week range + "Agenda", Google sync chip,
 * "+ Novo agendamento", professional filter chips, legend, week navigation, the week grid
 * (md+) or the day list (small screens) and the detail panel (right column from xl, sheet below).
 *
 * URL state: `?semana=<day>` week, `?profissional=<id>` filter, `?appointment=<id>` selection
 * (notification links), `?dia=<day>` day of the mobile list, `?novo=1&paciente=<id>` new dialog.
 */
import type { AgendaAppointmentDto, AgendaPublicSettings, AgendaRescheduleRequestDto } from '@jornada/shared';
import { CalendarClock, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { useModuleSettings } from '@/core/modules';
import { useTimezone } from '@/core/tenant';
import { Card, ErrorState, Sheet } from '@/core/ui';
import { AGENDA_PARAMS } from '../api';
import { KindLegend, chipClasses, primaryActionClasses } from '../components/parts';
import { useMediaQuery, useNow } from '../hooks/dom';
import { useGoogleCallbackNotice } from '../hooks/googleCallback';
import { useAppointment, useAppointments, useExternalEvents, useProfessionals, useRescheduleRequests } from '../hooks/queries';
import { useAgendaStaffRealtime } from '../hooks/realtime';
import { addDays, dayKeyOf, formatDayRange, formatTimeOfDay, isDayKey, minutesOfDay, mondayOf, rangeIso } from '../lib/time';
import { buildWeekLayout } from '../lib/week';
import { AppointmentDetailPanel } from './AppointmentDetailPanel';
import { type AppointmentDialogDefaults, AppointmentDialog } from './AppointmentDialog';
import { CancelDialog } from './CancelDialog';
import { DayList, DayStrip } from './DayList';
import { GoogleSheet, GoogleSyncChip } from './GoogleSyncChip';
import { RescheduleRequestsList } from './RescheduleRequests';
import { WeekGrid } from './WeekGrid';

type DialogState = { mode: 'create'; defaults: AppointmentDialogDefaults } | { mode: 'edit'; appointment: AgendaAppointmentDto } | null;

/** Round outlined button of the week navigation (44px target). */
const navButtonClasses =
  'inline-flex size-11 shrink-0 items-center justify-center rounded-control border-[1.5px] border-border bg-surface text-text outline-none transition-colors hover:bg-surface-muted ' +
  'focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg disabled:pointer-events-none disabled:opacity-45';

/** Viewport from which the appointment detail sits beside the week grid (Tailwind `min-[100rem]:`). */
export const SIDE_PANEL_QUERY = '(min-width: 100rem)';

export default function AgendaPage() {
  useAgendaStaffRealtime();
  const t = useT();
  const timeZone = useTimezone();
  const { can } = useAuth();
  const canWrite = can('agenda.write');
  const settings = useModuleSettings<Partial<AgendaPublicSettings>>('agenda');
  const [params, setParams] = useSearchParams();
  const now = useNow();
  const today = dayKeyOf(now, timeZone);
  const isWide = useMediaQuery('(min-width: 48rem)');
  // Side detail column only on very wide screens: below 100rem (1600px) it would squeeze the six
  // day columns to ~120px (names cut at 1440px), so the detail opens as an overlay sheet instead.
  const isXl = useMediaQuery(SIDE_PANEL_QUERY);
  const googleResult = useGoogleCallbackNotice();

  const selectedId = params.get(AGENDA_PARAMS.appointment);
  const weekParam = params.get(AGENDA_PARAMS.week);
  const professionalId = params.get(AGENDA_PARAMS.professional);
  const dayParam = params.get(AGENDA_PARAMS.day);
  const createFromUrl = params.get(AGENDA_PARAMS.create) === '1';
  const createPatientId = params.get(AGENDA_PARAMS.patient);

  const [dialog, setDialog] = useState<DialogState>(null);
  const [cancelTarget, setCancelTarget] = useState<AgendaAppointmentDto | null>(null);
  const [googleOpen, setGoogleOpen] = useState(false);
  const [requestsOpen, setRequestsOpen] = useState(false);

  // Back from the Google consent screen: show the result in the Google sheet.
  useEffect(() => {
    if (googleResult) setGoogleOpen(true);
  }, [googleResult]);

  // Week: explicit param → the selected appointment's week (notification links) → today.
  const selectedDetail = useAppointment(selectedId);
  const resolvingWeek = Boolean(selectedId) && !isDayKey(weekParam) && selectedDetail.isPending;
  const anchor = isDayKey(weekParam) ? weekParam : selectedDetail.data ? dayKeyOf(selectedDetail.data.startsAt, timeZone) : today;
  const monday = mondayOf(anchor);
  const range = useMemo(() => rangeIso(monday, addDays(monday, 6), timeZone), [monday, timeZone]);
  const rangeParams = { ...range, professionalId };

  const appointmentsQuery = useAppointments(rangeParams, !resolvingWeek);
  const externalQuery = useExternalEvents(rangeParams, !resolvingWeek);
  const professionalsQuery = useProfessionals();
  const requestsQuery = useRescheduleRequests('open');

  const appointments = useMemo(() => appointmentsQuery.data?.items ?? [], [appointmentsQuery.data]);
  const externalEvents = useMemo(() => externalQuery.data?.items ?? [], [externalQuery.data]);
  const professionals = professionalsQuery.data?.items ?? [];
  const professionalMap = useMemo(() => new Map((professionalsQuery.data?.items ?? []).map((p) => [p.id, p])), [professionalsQuery.data]);

  const layout = useMemo(
    () =>
      buildWeekLayout({
        monday,
        weekDays: settings.weekDays ?? [1, 2, 3, 4, 5, 6],
        dayStart: settings.dayStart,
        dayEnd: settings.dayEnd,
        appointments,
        externalEvents,
        timeZone,
      }),
    [monday, settings.weekDays, settings.dayStart, settings.dayEnd, appointments, externalEvents, timeZone],
  );
  const firstDay = layout.days[0] ?? monday;
  const lastDay = layout.days[layout.days.length - 1] ?? addDays(monday, 5);
  const rangeLabel = formatDayRange(firstDay, lastDay);
  const isCurrentWeek = monday === mondayOf(today);
  const mobileDay = isDayKey(dayParam) && layout.days.includes(dayParam) ? dayParam : layout.days.includes(today) ? today : firstDay;
  const selectedItem = selectedId ? (appointments.find((a) => a.id === selectedId) ?? null) : null;
  const loading = resolvingWeek || appointmentsQuery.isPending;
  const openRequests = requestsQuery.data?.items.length ?? 0;

  const updateParams = (mutate: (next: URLSearchParams) => void, replace = true) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        mutate(next);
        return next;
      },
      { replace },
    );

  const select = (id: string) => updateParams((p) => p.set(AGENDA_PARAMS.appointment, id));
  const closeDetail = () => updateParams((p) => p.delete(AGENDA_PARAMS.appointment));
  const goToWeek = (day: string | null) =>
    updateParams((p) => {
      if (day) p.set(AGENDA_PARAMS.week, day);
      else p.delete(AGENDA_PARAMS.week);
      p.delete(AGENDA_PARAMS.day);
      p.delete(AGENDA_PARAMS.appointment);
    }, false);
  const setFilter = (id: string | null) =>
    updateParams((p) => {
      if (id) p.set(AGENDA_PARAMS.professional, id);
      else p.delete(AGENDA_PARAMS.professional);
    });
  const showAppointment = (appointment: Pick<AgendaAppointmentDto, 'id' | 'startsAt'>) =>
    updateParams((p) => {
      const day = dayKeyOf(appointment.startsAt, timeZone);
      p.set(AGENDA_PARAMS.week, day);
      p.set(AGENDA_PARAMS.day, day);
      p.set(AGENDA_PARAMS.appointment, appointment.id);
      p.delete(AGENDA_PARAMS.create);
      p.delete(AGENDA_PARAMS.patient);
    }, false);

  const openCreate = (defaults: AppointmentDialogDefaults = {}) =>
    setDialog({
      mode: 'create',
      defaults: {
        date: defaults.date ?? (isWide ? (layout.days.includes(today) ? today : firstDay) : mobileDay),
        start: defaults.start,
        professionalId: defaults.professionalId ?? professionalId,
        patientId: defaults.patientId,
      },
    });
  const closeCreateFromUrl = () =>
    updateParams((p) => {
      p.delete(AGENDA_PARAMS.create);
      p.delete(AGENDA_PARAMS.patient);
    });

  const dialogOpen = dialog !== null || createFromUrl;
  const dialogAppointment = dialog?.mode === 'edit' ? dialog.appointment : null;
  const dialogDefaults: AppointmentDialogDefaults | undefined =
    dialog?.mode === 'create' ? dialog.defaults : createFromUrl ? { date: today, professionalId, patientId: createPatientId } : undefined;

  const openRequest = (request: AgendaRescheduleRequestDto) => {
    setRequestsOpen(false);
    showAppointment(request.appointment);
  };

  const detailPanel = (variant: 'card' | 'sheet') =>
    selectedId ? (
      <AppointmentDetailPanel
        key={selectedId}
        appointmentId={selectedId}
        item={selectedItem}
        variant={variant}
        onClose={closeDetail}
        onEdit={(appointment) => setDialog({ mode: 'edit', appointment })}
        onCancel={setCancelTarget}
      />
    ) : null;

  return (
    <div className="pb-10">
      {/* Header: range · title | week navigation · Google chip · new */}
      <header className="flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
        <div className="min-w-0">
          <p className="text-[0.8125rem] leading-snug text-text-muted" aria-live="polite">
            {rangeLabel}
          </p>
          <h1 className="mt-1 font-heading text-[1.875rem] font-bold leading-[1.15] tracking-[-0.01em] text-text">{t('agenda.staff.title')}</h1>
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2.5">
          <div role="group" aria-label={t('agenda.staff.weekNav')} className="flex items-center gap-1.5">
            <button type="button" onClick={() => goToWeek(addDays(monday, -7))} aria-label={t('agenda.staff.prevWeek')} className={navButtonClasses}>
              <ChevronLeft className="size-5" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={() => goToWeek(null)}
              disabled={isCurrentWeek}
              title={isCurrentWeek ? undefined : t('agenda.staff.backToToday')}
              className={cn(navButtonClasses, 'w-auto px-4 text-[0.8125rem] font-semibold')}
            >
              {t('agenda.staff.today')}
            </button>
            <button type="button" onClick={() => goToWeek(addDays(monday, 7))} aria-label={t('agenda.staff.nextWeek')} className={navButtonClasses}>
              <ChevronRight className="size-5" aria-hidden="true" />
            </button>
          </div>
          <GoogleSyncChip onOpen={() => setGoogleOpen(true)} />
          {canWrite ? (
            <button type="button" className={primaryActionClasses} onClick={() => openCreate()}>
              <Plus className="size-[1.125rem]" strokeWidth={2.25} aria-hidden="true" />
              {t('agenda.staff.new')}
            </button>
          ) : null}
        </div>
      </header>

      {/* Professional filter · reschedule requests · legend */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <div role="group" aria-label={t('agenda.staff.filters')} className="-mx-1 flex max-w-full gap-2 overflow-x-auto px-1 py-1">
          <button type="button" aria-pressed={!professionalId} onClick={() => setFilter(null)} className={chipClasses(!professionalId)}>
            {t('agenda.staff.filterAll')}
          </button>
          {professionals.map((professional) => {
            const active = professionalId === professional.id;
            return (
              <button
                key={professional.id}
                type="button"
                aria-pressed={active}
                title={professional.name}
                onClick={() => setFilter(active ? null : professional.id)}
                className={chipClasses(active)}
              >
                {professional.shortName}
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
          {openRequests > 0 ? (
            <button
              type="button"
              onClick={() => setRequestsOpen(true)}
              className={cn(
                "relative inline-flex h-10 items-center gap-2 rounded-control bg-warning-soft px-4 text-[0.8125rem] font-semibold text-warning-ink outline-none transition-opacity hover:opacity-85 after:absolute after:-inset-y-0.5 after:inset-x-0 after:content-['']",
                'focus-visible:ring-2 focus-visible:ring-warning focus-visible:ring-offset-2 focus-visible:ring-offset-bg',
                isXl && !selectedId && 'min-[100rem]:hidden',
              )}
            >
              <CalendarClock className="size-4" aria-hidden="true" />
              {t.plural('agenda.staff.requestsButton', openRequests)}
            </button>
          ) : null}
          <KindLegend className="hidden md:flex" />
        </div>
      </div>

      {/* Grid / list + detail */}
      <div className="mt-[1.125rem] min-[100rem]:grid min-[100rem]:grid-cols-[minmax(0,1fr)_20rem] min-[100rem]:items-start min-[100rem]:gap-[1.375rem]">
        <div className="min-w-0">
          {appointmentsQuery.isError && !appointmentsQuery.data ? (
            <Card padding="none">
              <ErrorState title={t('agenda.staff.loadError')} error={appointmentsQuery.error} onRetry={() => void appointmentsQuery.refetch()} />
            </Card>
          ) : isWide ? (
            <WeekGrid
              layout={layout}
              today={today}
              timeZone={timeZone}
              selectedId={selectedId}
              onSelect={select}
              onCreateAt={canWrite ? (day, minutes) => openCreate({ date: day, start: formatTimeOfDay(minutes) }) : undefined}
              slotMinutes={settings.slotMinutes ?? 30}
              professionals={professionalMap}
              nowMinutes={minutesOfDay(now, timeZone)}
              label={t('agenda.grid.label', { range: rangeLabel })}
              loading={loading}
            />
          ) : (
            <div className="flex flex-col gap-4">
              <DayStrip days={layout.days} day={mobileDay} today={today} onChange={(day) => updateParams((p) => p.set(AGENDA_PARAMS.day, day))} />
              <DayList
                layout={layout}
                day={mobileDay}
                timeZone={timeZone}
                selectedId={selectedId}
                onSelect={select}
                professionals={professionalMap}
                loading={loading}
              />
              <KindLegend className="mt-1" />
            </div>
          )}
        </div>

        {isXl ? (
          <aside className="flex flex-col gap-6 min-[100rem]:sticky min-[100rem]:top-8" aria-label={t('agenda.detail.label')}>
            {selectedId ? (
              detailPanel('card')
            ) : (
              <>
                <Card padding="md">
                  <h2 className="font-heading text-base font-bold text-text">{t('agenda.staff.selectHint.title')}</h2>
                  <p className="mt-1.5 text-sm leading-relaxed text-text-muted">{t('agenda.staff.selectHint.description')}</p>
                </Card>
                {openRequests > 0 ? (
                  <Card as="section" padding="md" aria-labelledby="agenda-requests-title">
                    <h2 id="agenda-requests-title" className="font-heading text-base font-bold text-text">
                      {t('agenda.requests.title')}
                    </h2>
                    <p className="mb-3 mt-1 text-sm text-text-muted">{t('agenda.requests.description')}</p>
                    <RescheduleRequestsList onOpen={openRequest} compact />
                  </Card>
                ) : null}
              </>
            )}
          </aside>
        ) : null}
      </div>

      {!isXl ? (
        <Sheet
          open={Boolean(selectedId)}
          onOpenChange={(open) => !open && closeDetail()}
          title={t('agenda.detail.label')}
          widthClassName="md:max-w-[26rem]"
        >
          <div className="pt-1">{detailPanel('sheet')}</div>
        </Sheet>
      ) : null}

      <Sheet open={requestsOpen} onOpenChange={setRequestsOpen} title={t('agenda.requests.title')} description={t('agenda.requests.description')}>
        <div className="pt-2">
          <RescheduleRequestsList onOpen={openRequest} />
        </div>
      </Sheet>

      <GoogleSheet open={googleOpen} onOpenChange={setGoogleOpen} />

      <AppointmentDialog
        open={dialogOpen}
        onOpenChange={(open) => {
          if (open) return;
          setDialog(null);
          if (createFromUrl) closeCreateFromUrl();
        }}
        appointment={dialogAppointment}
        defaults={dialogDefaults}
        onSaved={(saved) => showAppointment(saved)}
      />
      <CancelDialog appointment={cancelTarget} open={Boolean(cancelTarget)} onOpenChange={(open) => !open && setCancelTarget(null)} />
    </div>
  );
}
