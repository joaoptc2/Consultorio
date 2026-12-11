/**
 * "Novo agendamento" / "Remarcar agendamento" dialog: patient search (or time block), type,
 * professional, date, start/end (type default duration), admission for surgeries, location,
 * notes, free slots of the day and the conflict warning with "Agendar mesmo assim".
 */
import type { AgendaAppointmentDto, AgendaConflict, AgendaPublicSettings } from '@jornada/shared';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { errorMessage, isApiError } from '@/core/api';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { formatTime } from '@/core/lib/format';
import { useModuleSettings } from '@/core/modules';
import { useTimezone } from '@/core/tenant';
import { Button, Checkbox, Dialog, Input, Notice, Select, Skeleton, Textarea, useToast } from '@/core/ui';
import { useAppointmentTypes, useAvailability, useCreateAppointment, useLocations, usePatientRef, useProfessionals, useUpdateAppointment } from '../hooks/queries';
import { conflictLine, conflictsOf } from '../lib/format';
import {
  type AppointmentDraft,
  type DraftErrors,
  applyStart,
  applyType,
  createBody,
  draftDuration,
  draftErrorsFromApi,
  draftFromAppointment,
  draftKind,
  newDraft,
  typeById,
  updateBody,
  validateDraft,
} from '../lib/form';
import { dayKeyOf, formatDuration } from '../lib/time';
import { PatientPicker } from './PatientPicker';

export interface AppointmentDialogDefaults {
  date?: string;
  start?: string;
  professionalId?: string | null;
  /** Preselected patient (slot "Novo agendamento" on the patient record). */
  patientId?: string | null;
}

export interface AppointmentDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Edit ("Remarcar") when given; create otherwise. */
  appointment?: AgendaAppointmentDto | null;
  defaults?: AppointmentDialogDefaults;
  onSaved?: (appointment: AgendaAppointmentDto, mode: 'create' | 'edit') => void;
}

const MAX_SLOT_CHIPS = 16;

export function AppointmentDialog({ open, onOpenChange, appointment, defaults, onSaved }: AppointmentDialogProps) {
  const t = useT();
  const editing = Boolean(appointment);
  const [busy, setBusy] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => !busy && onOpenChange(next)}
      title={editing ? t('agenda.form.editTitle') : t('agenda.form.newTitle')}
      description={editing ? t('agenda.form.editDescription') : undefined}
      size="lg"
    >
      {open ? (
        <AppointmentForm
          appointment={appointment ?? null}
          defaults={defaults}
          onBusyChange={setBusy}
          onCancel={() => onOpenChange(false)}
          onSaved={(saved, mode) => {
            onOpenChange(false);
            onSaved?.(saved, mode);
          }}
        />
      ) : null}
    </Dialog>
  );
}

function AppointmentForm({
  appointment,
  defaults,
  onBusyChange,
  onCancel,
  onSaved,
}: {
  appointment: AgendaAppointmentDto | null;
  defaults?: AppointmentDialogDefaults;
  onBusyChange: (busy: boolean) => void;
  onCancel: () => void;
  onSaved: (appointment: AgendaAppointmentDto, mode: 'create' | 'edit') => void;
}) {
  const t = useT();
  const timeZone = useTimezone();
  const toast = useToast();
  const { user } = useAuth();
  const settings = useModuleSettings<Partial<AgendaPublicSettings>>('agenda');
  const formId = useId();
  const editing = Boolean(appointment);

  const typesQuery = useAppointmentTypes(false);
  const professionalsQuery = useProfessionals();
  const locationsQuery = useLocations(false);
  const preselected = usePatientRef(editing ? null : (defaults?.patientId ?? null));
  const create = useCreateAppointment();
  const update = useUpdateAppointment();
  const saving = create.isPending || update.isPending;

  const types = useMemo(() => typesQuery.data?.items ?? [], [typesQuery.data]);
  const professionals = professionalsQuery.data?.items ?? [];
  const locations = locationsQuery.data?.items ?? [];

  const original = useMemo(() => (appointment ? draftFromAppointment(appointment, timeZone) : null), [appointment, timeZone]);
  const [draft, setDraft] = useState<AppointmentDraft>(
    () =>
      original ??
      newDraft({
        date: defaults?.date ?? dayKeyOf(new Date(), timeZone),
        start: defaults?.start,
        professionalId: defaults?.professionalId ?? undefined,
      }),
  );
  const [errors, setErrors] = useState<DraftErrors>({});
  const [conflicts, setConflicts] = useState<AgendaConflict[] | null>(null);
  const initialized = useRef(editing);

  useEffect(() => onBusyChange(saving), [saving, onBusyChange]);

  // Defaults that depend on the catalog: first active type, the current professional, the clinic.
  useEffect(() => {
    if (initialized.current || !typesQuery.data || !professionalsQuery.data || !locationsQuery.data) return;
    initialized.current = true;
    setDraft((current) => {
      let next = current;
      const firstType = typesQuery.data.items.find((type) => type.active);
      if (!next.typeId && firstType) next = applyType(next, firstType);
      if (!next.professionalId) {
        const list = professionalsQuery.data.items;
        const mine = list.find((p) => p.id === user?.id);
        const only = list.length === 1 ? list[0] : undefined;
        next = { ...next, professionalId: mine?.id ?? only?.id ?? '' };
      }
      if (!next.locationId) {
        const clinic = locationsQuery.data.items.find((l) => l.active && l.kind === 'clinic');
        if (clinic) next = { ...next, locationId: clinic.id };
      }
      return next;
    });
  }, [typesQuery.data, professionalsQuery.data, locationsQuery.data, user?.id]);

  // Preselected patient (name resolved from the core patient cache / API).
  useEffect(() => {
    if (preselected.data && !draft.patientId && !draft.isBlock) {
      setDraft((current) => ({ ...current, patientId: preselected.data.id, patientName: preselected.data.name }));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the reference resolves
  }, [preselected.data]);

  const kind = draftKind(draft, types);
  const duration = draftDuration(draft);
  const slotMinutes = settings.slotMinutes ?? 30;
  const availability = useAvailability(
    { professionalId: draft.professionalId, date: draft.date, durationMin: Number.isFinite(duration) && duration > 0 ? duration : 0, excludeId: appointment?.id ?? null },
    !draft.isBlock || Boolean(draft.professionalId),
  );

  const change = (patch: Partial<AppointmentDraft>, field?: keyof DraftErrors) => {
    setDraft((current) => ({ ...current, ...patch }));
    setConflicts(null);
    if (field && errors[field]) setErrors((current) => ({ ...current, [field]: undefined }));
  };

  const validationMessages = {
    required: t('agenda.form.required'),
    patient: t('agenda.form.patientRequired'),
    title: t('agenda.form.titleRequired'),
    time: t('agenda.form.invalidTime'),
    endBeforeStart: t('agenda.form.endBeforeStart'),
    admissionAfterStart: t('agenda.form.admissionAfterStart'),
    date: t('agenda.form.invalidDate'),
  };

  const submit = (force: boolean) => {
    const found = validateDraft(draft, types, validationMessages);
    setErrors(found);
    if (Object.keys(found).length > 0) return;

    const handleError = (error: unknown) => {
      const list = conflictsOf(error);
      if (list) {
        setConflicts(list);
        return;
      }
      if (isApiError(error)) {
        const fieldErrors = draftErrorsFromApi(error.fieldErrors);
        if (Object.keys(fieldErrors).length > 0) {
          setErrors(fieldErrors);
          return;
        }
      }
      toast.error(t('agenda.form.error'), errorMessage(error));
    };

    if (appointment && original) {
      const body = updateBody(draft, original, types, timeZone, force);
      if (Object.keys(body).length === 0) {
        toast.toast({ title: t('agenda.form.noChanges'), tone: 'info' });
        onCancel();
        return;
      }
      update.mutate(
        { id: appointment.id, body },
        {
          onSuccess: (saved) => {
            toast.success(t('agenda.form.saved'));
            onSaved(saved, 'edit');
          },
          onError: handleError,
        },
      );
    } else {
      create.mutate(createBody(draft, types, timeZone, force), {
        onSuccess: (saved) => onSaved(saved, 'create'),
        onError: handleError,
      });
    }
  };

  const catalogLoading = typesQuery.isPending || professionalsQuery.isPending || locationsQuery.isPending;
  const catalogError = typesQuery.isError || professionalsQuery.isError || locationsQuery.isError;

  if (catalogLoading) {
    return (
      <div className="flex flex-col gap-4 py-2" aria-busy="true">
        <Skeleton className="h-12 w-full" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
        <div className="grid gap-4 sm:grid-cols-3">
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
          <Skeleton className="h-12" />
        </div>
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (catalogError) {
    return (
      <Notice tone="danger" title={t('agenda.form.catalogError')}>
        <button
          type="button"
          className="mt-2 font-semibold underline underline-offset-4"
          onClick={() => {
            void typesQuery.refetch();
            void professionalsQuery.refetch();
            void locationsQuery.refetch();
          }}
        >
          {t('common.retry')}
        </button>
      </Notice>
    );
  }

  const typeOptions = types
    .filter((type) => type.active || type.id === draft.typeId)
    .map((type) => ({ value: type.id, label: `${type.name} · ${formatDuration(type.defaultDurationMin)}` }));
  const professionalOptions = professionals.map((p) => ({ value: p.id, label: p.jobTitle ? `${p.name} · ${p.jobTitle}` : p.name }));
  if (appointment?.professional && !professionals.some((p) => p.id === appointment.professional?.id)) {
    professionalOptions.push({ value: appointment.professional.id, label: appointment.professional.name });
  }
  const locationOptions = locations.filter((l) => l.active || l.id === draft.locationId).map((l) => ({ value: l.id, label: l.name }));
  const freeSlots = (availability.data?.slots ?? []).filter((slot) => slot.available).slice(0, MAX_SLOT_CHIPS);
  const selectedStartIso = availability.data ? availability.data.slots.find((s) => formatTime(s.startsAt, timeZone) === draft.start)?.startsAt : undefined;

  return (
    <form
      id={formId}
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit(Boolean(conflicts));
      }}
      className="flex flex-col gap-5 pt-1"
    >
      {/* Patient / block */}
      {editing ? (
        <div className="rounded-input bg-surface-muted px-4 py-3">
          <p className="text-[0.8125rem] text-text-muted">{draft.isBlock ? t('agenda.block') : t('agenda.form.patient')}</p>
          <p className="text-[0.9375rem] font-bold text-text">{draft.isBlock ? draft.title || appointment?.typeName : draft.patientName}</p>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {!draft.isBlock ? (
            <PatientPicker
              value={draft.patientId && draft.patientName ? { id: draft.patientId, name: draft.patientName } : null}
              onChange={(patient) => change({ patientId: patient?.id ?? null, patientName: patient?.name ?? null, caseId: null }, 'patientId')}
              error={errors.patientId}
            />
          ) : null}
          <Checkbox
            label={t('agenda.form.block')}
            description={t('agenda.form.blockHint')}
            checked={draft.isBlock}
            onChange={(event) => {
              const isBlock = event.target.checked;
              change({ isBlock, ...(isBlock ? { patientId: null, patientName: null } : {}) });
              setErrors({});
            }}
          />
        </div>
      )}

      {draft.isBlock ? (
        <Input
          label={t('agenda.form.blockTitle')}
          placeholder={t('agenda.form.blockTitlePlaceholder')}
          value={draft.title}
          onChange={(event) => change({ title: event.target.value }, 'title')}
          error={errors.title}
          maxLength={200}
          required
        />
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        {!draft.isBlock ? (
          <Select
            label={t('agenda.form.type')}
            placeholder={t('agenda.form.typePlaceholder')}
            options={typeOptions}
            value={draft.typeId}
            onChange={(event) => {
              setDraft((current) => applyType(current, typeById(types, event.target.value)));
              setConflicts(null);
              setErrors((current) => ({ ...current, typeId: undefined, end: undefined }));
            }}
            error={errors.typeId}
            required
          />
        ) : null}
        <Select
          label={t('agenda.form.professional')}
          placeholder={t('agenda.form.professionalPlaceholder')}
          options={professionalOptions}
          value={draft.professionalId}
          onChange={(event) => change({ professionalId: event.target.value }, 'professionalId')}
          error={errors.professionalId ?? (professionals.length === 0 ? t('agenda.form.noProfessionals') : undefined)}
          required
          className={draft.isBlock ? 'sm:col-span-2' : undefined}
        />
      </div>

      <div className="flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_minmax(0,1fr)]">
          <Input
            type="date"
            label={t('agenda.form.date')}
            value={draft.date}
            onChange={(event) => change({ date: event.target.value }, 'date')}
            error={errors.date}
            className="col-span-2 sm:col-span-1"
            required
          />
          <Input
            type="time"
            label={t('agenda.form.start')}
            value={draft.start}
            step={slotMinutes * 60}
            onChange={(event) => {
              setDraft((current) => applyStart(current, event.target.value));
              setConflicts(null);
              setErrors((current) => ({ ...current, start: undefined, end: undefined, admission: undefined }));
            }}
            error={errors.start}
            required
          />
          <Input
            type="time"
            label={t('agenda.form.end')}
            value={draft.end}
            step={300}
            onChange={(event) => change({ end: event.target.value, endTouched: true }, 'end')}
            error={errors.end}
            required
          />
        </div>
        {Number.isFinite(duration) && duration > 0 ? (
          <p className="text-[0.8125rem] text-text-muted" aria-live="polite">
            {t('agenda.form.duration', { duration: formatDuration(duration) })}
          </p>
        ) : null}
      </div>

      {draft.professionalId && availability.data ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-1 text-sm font-semibold text-text">{t('agenda.form.slots')}</legend>
          {!availability.data.workingDay ? (
            <p className="text-[0.8125rem] text-text-muted">{t('agenda.form.slotsClosed')}</p>
          ) : freeSlots.length === 0 ? (
            <p className="text-[0.8125rem] text-text-muted">{t('agenda.form.slotsNone')}</p>
          ) : (
            <div className="flex flex-wrap gap-2">
              {freeSlots.map((slot) => {
                const label = formatTime(slot.startsAt, timeZone);
                const selected = slot.startsAt === selectedStartIso;
                return (
                  <button
                    key={slot.startsAt}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => {
                      setDraft((current) => applyStart(current, label));
                      setConflicts(null);
                    }}
                    className={cn(
                      'inline-flex h-10 items-center rounded-control border-[1.5px] px-3.5 text-[0.875rem] font-semibold tabular-nums transition-colors',
                      selected ? 'border-primary bg-primary text-primary-fg' : 'border-border bg-surface text-text hover:bg-surface-muted',
                    )}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}
        </fieldset>
      ) : null}

      {kind === 'surgery' ? (
        <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <Input
            type="time"
            label={t('agenda.form.admission')}
            hint={t('agenda.form.admissionHint')}
            value={draft.admission}
            step={300}
            onChange={(event) => change({ admission: event.target.value }, 'admission')}
            error={errors.admission}
            optional
          />
          <Input
            label={t('agenda.form.title')}
            hint={t('agenda.form.titleHint')}
            value={draft.title}
            onChange={(event) => change({ title: event.target.value }, 'title')}
            error={errors.title}
            maxLength={200}
            optional
          />
        </div>
      ) : null}

      <Select
        label={t('agenda.form.location')}
        placeholder={t('agenda.form.locationPlaceholder')}
        options={locationOptions}
        value={draft.locationId}
        onChange={(event) => change({ locationId: event.target.value }, 'locationId')}
        error={errors.locationId}
        optional
      />

      <div className={cn('grid gap-4', !draft.isBlock && 'sm:grid-cols-2')}>
        <Textarea
          label={t('agenda.form.notes')}
          hint={t('agenda.form.notesHint')}
          value={draft.notes}
          onChange={(event) => change({ notes: event.target.value }, 'notes')}
          error={errors.notes}
          rows={3}
          maxLength={5000}
          optional
        />
        {!draft.isBlock ? (
          <Textarea
            label={t('agenda.form.patientNotes')}
            hint={t('agenda.form.patientNotesHint')}
            value={draft.patientNotes}
            onChange={(event) => change({ patientNotes: event.target.value }, 'patientNotes')}
            error={errors.patientNotes}
            rows={3}
            maxLength={2000}
            optional
          />
        ) : null}
      </div>

      {!draft.isBlock ? (
        <Checkbox label={t('agenda.form.notify')} checked={draft.notifyPatient} onChange={(event) => change({ notifyPatient: event.target.checked })} />
      ) : null}

      {conflicts ? (
        <Notice tone="warning" title={t('agenda.conflict.title')} role="alert">
          <p>{t('agenda.conflict.description')}</p>
          <ul className="mt-1.5 list-disc pl-5">
            {conflicts.map((conflict) => (
              <li key={`${conflict.type}-${conflict.id}`}>{conflictLine(t, conflict, timeZone)}</li>
            ))}
          </ul>
          <p className="mt-1.5">{t('agenda.conflict.hint')}</p>
        </Notice>
      ) : null}

      <div className="-mx-6 -mb-6 mt-1 flex flex-wrap justify-end gap-3 border-t border-border bg-surface px-6 py-4 sm:sticky sm:bottom-[-1.5rem]">
        <Button variant="secondary" onClick={onCancel} disabled={saving}>
          {t('common.cancel')}
        </Button>
        {conflicts ? (
          <Button variant="accent" type="submit" loading={saving}>
            {t('agenda.form.force')}
          </Button>
        ) : (
          <Button type="submit" loading={saving}>
            {editing ? t('agenda.form.submitEdit') : t('agenda.form.submitNew')}
          </Button>
        )}
      </div>
    </form>
  );
}
