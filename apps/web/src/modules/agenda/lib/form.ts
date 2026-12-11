/**
 * "Novo agendamento" / "Remarcar" form logic (pure): draft state in clinic wall time, defaults from
 * the appointment type, validation and conversion to the API bodies (only changed fields on edit).
 */
import type {
  AgendaAppointmentDto,
  AgendaAppointmentKind,
  AgendaAppointmentTypeDto,
  AgendaCreateAppointmentBody,
  AgendaUpdateAppointmentBody,
} from '@jornada/shared';
import { dayKeyOf, formatTimeOfDay, isDayKey, minutesOfDay, parseTimeOfDay, zonedIso } from './time';

export interface AppointmentDraft {
  /** Null = time block without patient ("Bloqueio de horário"). */
  patientId: string | null;
  patientName: string | null;
  isBlock: boolean;
  typeId: string;
  professionalId: string;
  /** `YYYY-MM-DD` in the clinic time zone. */
  date: string;
  /** "HH:MM" wall time. */
  start: string;
  end: string;
  /** Admission time ("HH:MM", surgeries); empty = none. */
  admission: string;
  /** Procedure (surgeries) or block title; empty = type name. */
  title: string;
  locationId: string;
  notes: string;
  patientNotes: string;
  notifyPatient: boolean;
  /** The end was typed by the user (type changes no longer move it). */
  endTouched: boolean;
  caseId: string | null;
}

export type DraftField = 'patientId' | 'typeId' | 'professionalId' | 'date' | 'start' | 'end' | 'admission' | 'title' | 'locationId' | 'notes' | 'patientNotes';
export type DraftErrors = Partial<Record<DraftField, string>>;

export const DEFAULT_DURATION_MIN = 60;
/** Default admission lead time for surgeries (prototype: 07:00 surgery, 06:00 admission). */
export const ADMISSION_LEAD_MIN = 60;

export function typeById(types: readonly AgendaAppointmentTypeDto[], id: string): AgendaAppointmentTypeDto | undefined {
  return types.find((t) => t.id === id);
}

/** Kind of the draft: from the type, or `other` for blocks without type. */
export function draftKind(draft: AppointmentDraft, types: readonly AgendaAppointmentTypeDto[]): AgendaAppointmentKind {
  return typeById(types, draft.typeId)?.kind ?? 'other';
}

function addMinutes(time: string, minutes: number): string {
  const base = parseTimeOfDay(time);
  if (!Number.isFinite(base)) return time;
  return formatTimeOfDay(Math.min(base + minutes, 24 * 60 - 1));
}

export interface NewDraftOptions {
  date: string;
  start?: string;
  professionalId?: string;
  patient?: { id: string; name: string } | null;
  type?: AgendaAppointmentTypeDto | null;
  locationId?: string;
}

/** Empty draft for "Novo agendamento" (type defaults applied). */
export function newDraft(options: NewDraftOptions): AppointmentDraft {
  const start = options.start ?? '09:00';
  const draft: AppointmentDraft = {
    patientId: options.patient?.id ?? null,
    patientName: options.patient?.name ?? null,
    isBlock: false,
    typeId: '',
    professionalId: options.professionalId ?? '',
    date: options.date,
    start,
    end: addMinutes(start, DEFAULT_DURATION_MIN),
    admission: '',
    title: '',
    locationId: options.locationId ?? '',
    notes: '',
    patientNotes: '',
    notifyPatient: true,
    endTouched: false,
    caseId: null,
  };
  return options.type ? applyType(draft, options.type) : draft;
}

/** Draft of an existing appointment ("Remarcar"/editar), in clinic wall time. */
export function draftFromAppointment(appointment: AgendaAppointmentDto, timeZone: string): AppointmentDraft {
  return {
    patientId: appointment.patient?.id ?? null,
    patientName: appointment.patient?.name ?? null,
    isBlock: !appointment.patient,
    typeId: appointment.typeId ?? '',
    professionalId: appointment.professional?.id ?? '',
    date: dayKeyOf(appointment.startsAt, timeZone),
    start: formatTimeOfDay(minutesOfDay(appointment.startsAt, timeZone)),
    end: formatTimeOfDay(minutesOfDay(appointment.endsAt, timeZone)),
    admission: appointment.admissionAt ? formatTimeOfDay(minutesOfDay(appointment.admissionAt, timeZone)) : '',
    title: appointment.title && appointment.title !== appointment.typeName ? appointment.title : '',
    locationId: appointment.location?.id ?? '',
    notes: appointment.notes ?? '',
    patientNotes: appointment.patientNotes ?? '',
    notifyPatient: true,
    endTouched: true,
    caseId: appointment.caseId,
  };
}

/** Selecting a type: default duration (unless the end was typed) and admission for surgeries. */
export function applyType(draft: AppointmentDraft, type: AgendaAppointmentTypeDto | undefined): AppointmentDraft {
  if (!type) return { ...draft, typeId: '' };
  const next: AppointmentDraft = { ...draft, typeId: type.id };
  if (!draft.endTouched) next.end = addMinutes(draft.start, type.defaultDurationMin || DEFAULT_DURATION_MIN);
  if (type.kind === 'surgery') {
    if (!draft.admission) next.admission = formatTimeOfDay(Math.max(0, parseTimeOfDay(draft.start) - ADMISSION_LEAD_MIN));
  } else {
    next.admission = '';
  }
  return next;
}

/** Moving the start keeps the duration (and the admission lead time of surgeries). */
export function applyStart(draft: AppointmentDraft, start: string): AppointmentDraft {
  const oldStart = parseTimeOfDay(draft.start);
  const newStart = parseTimeOfDay(start);
  if (!Number.isFinite(newStart)) return { ...draft, start };
  const next: AppointmentDraft = { ...draft, start };
  const oldEnd = parseTimeOfDay(draft.end);
  if (Number.isFinite(oldStart) && Number.isFinite(oldEnd) && oldEnd > oldStart) {
    next.end = formatTimeOfDay(Math.min(newStart + (oldEnd - oldStart), 24 * 60 - 1));
  }
  const admission = parseTimeOfDay(draft.admission);
  if (Number.isFinite(oldStart) && Number.isFinite(admission)) {
    next.admission = formatTimeOfDay(Math.max(0, newStart - (oldStart - admission)));
  }
  return next;
}

/** Duration of the draft in minutes (NaN while invalid). */
export function draftDuration(draft: AppointmentDraft): number {
  return parseTimeOfDay(draft.end) - parseTimeOfDay(draft.start);
}

export interface ValidationMessages {
  required: string;
  patient: string;
  title: string;
  time: string;
  endBeforeStart: string;
  admissionAfterStart: string;
  date: string;
}

export function validateDraft(draft: AppointmentDraft, types: readonly AgendaAppointmentTypeDto[], messages: ValidationMessages): DraftErrors {
  const errors: DraftErrors = {};
  if (!draft.isBlock && !draft.patientId) errors.patientId = messages.patient;
  if (!draft.isBlock && !draft.typeId) errors.typeId = messages.required;
  if (draft.isBlock && !draft.title.trim()) errors.title = messages.title;
  if (!draft.professionalId) errors.professionalId = messages.required;
  if (!isDayKey(draft.date)) errors.date = messages.date;
  const start = parseTimeOfDay(draft.start);
  const end = parseTimeOfDay(draft.end);
  if (!Number.isFinite(start)) errors.start = messages.time;
  if (!Number.isFinite(end)) errors.end = messages.time;
  else if (Number.isFinite(start) && end <= start) errors.end = messages.endBeforeStart;
  if (draftKind(draft, types) === 'surgery' && draft.admission) {
    const admission = parseTimeOfDay(draft.admission);
    if (!Number.isFinite(admission)) errors.admission = messages.time;
    else if (Number.isFinite(start) && admission > start) errors.admission = messages.admissionAfterStart;
  }
  return errors;
}

/** Fields of the API body derived from the draft (shared by create and update). */
function bodyFields(draft: AppointmentDraft, types: readonly AgendaAppointmentTypeDto[], timeZone: string) {
  const kind = draftKind(draft, types);
  const isSurgery = kind === 'surgery';
  return {
    patientId: draft.isBlock ? null : draft.patientId,
    professionalId: draft.professionalId,
    typeId: draft.typeId || null,
    title: draft.title.trim() || null,
    startsAt: zonedIso(draft.date, draft.start, timeZone),
    endsAt: zonedIso(draft.date, draft.end, timeZone),
    admissionAt: isSurgery && draft.admission ? zonedIso(draft.date, draft.admission, timeZone) : null,
    locationId: draft.locationId || null,
    notes: draft.notes.trim() || null,
    patientNotes: draft.isBlock ? null : draft.patientNotes.trim() || null,
  };
}

/** `POST /appointments` body. */
export function createBody(draft: AppointmentDraft, types: readonly AgendaAppointmentTypeDto[], timeZone: string, force = false): AgendaCreateAppointmentBody {
  const fields = bodyFields(draft, types, timeZone);
  const body: AgendaCreateAppointmentBody = {
    ...fields,
    ...(draft.isBlock ? { kind: 'other' as const, patientId: null } : {}),
    ...(draft.caseId ? { caseId: draft.caseId } : {}),
    notifyPatient: draft.isBlock ? false : draft.notifyPatient,
  };
  if (force) body.force = true;
  return body;
}

/** `PATCH /appointments/:id` body with only the fields that changed (empty object = nothing to save). */
export function updateBody(
  draft: AppointmentDraft,
  original: AppointmentDraft,
  types: readonly AgendaAppointmentTypeDto[],
  timeZone: string,
  force = false,
): AgendaUpdateAppointmentBody {
  const next = bodyFields(draft, types, timeZone);
  const prev = bodyFields(original, types, timeZone);
  const body: Record<string, unknown> = {};
  for (const key of Object.keys(next) as (keyof typeof next)[]) {
    if (next[key] !== prev[key]) body[key] = next[key];
  }
  // The time window travels together so the API validates start/end as a pair.
  if ('startsAt' in body || 'endsAt' in body) {
    body.startsAt = next.startsAt;
    body.endsAt = next.endsAt;
  }
  if (Object.keys(body).length > 0) {
    if (!draft.isBlock) body.notifyPatient = draft.notifyPatient;
    if (force) body.force = true;
  }
  return body as AgendaUpdateAppointmentBody;
}

/** Maps API validation paths (`startsAt`, `patientId`…) to form fields. */
export function draftErrorsFromApi(fieldErrors: Record<string, string>): DraftErrors {
  const map: Record<string, DraftField> = {
    patientId: 'patientId',
    professionalId: 'professionalId',
    typeId: 'typeId',
    title: 'title',
    startsAt: 'start',
    endsAt: 'end',
    durationMin: 'end',
    admissionAt: 'admission',
    locationId: 'locationId',
    notes: 'notes',
    patientNotes: 'patientNotes',
  };
  const out: DraftErrors = {};
  for (const [path, message] of Object.entries(fieldErrors)) {
    const field = map[path.split('.')[0] ?? path];
    if (field && !out[field]) out[field] = message;
  }
  return out;
}
