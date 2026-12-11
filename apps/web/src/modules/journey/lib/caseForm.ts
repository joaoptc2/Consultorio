/**
 * Case form (create / edit) values ⇄ API bodies. Edit bodies only carry changed fields, so the
 * API audit lists exactly what the team changed and manual dates are not recalculated for nothing.
 */
import type {
  JourneyCaseDetailDto,
  JourneyCaseStatusValue,
  JourneyCreateCaseBody,
  JourneyProcedureDto,
  JourneyUpdateCaseBody,
} from '@jornada/shared';
import { isValidDateInput, isValidTimeInput, isoToZoned, zonedToIso } from './dates';
import { textOrNull } from './format';
import type { FieldErrors } from './itemForms';

/** Procedure select: a catalog id, or “other” (free name). */
export const OTHER_PROCEDURE = '__other';
/** Template select: the procedure's default template, or none (empty journey). */
export const DEFAULT_TEMPLATE = '__default';
export const NO_TEMPLATE = '__none';

export interface CaseFormValues {
  procedureId: string;
  procedureName: string;
  template: string;
  surgeonId: string;
  date: string;
  time: string;
  admissionTime: string;
  location: string;
  nextStepNote: string;
  /** '' = automatic (create) / unchanged. */
  status: JourneyCaseStatusValue | '';
}

export type CaseField = 'procedureId' | 'procedureName' | 'date' | 'time' | 'admissionTime' | 'location' | 'nextStepNote';

export function emptyCaseValues(): CaseFormValues {
  return {
    procedureId: '',
    procedureName: '',
    template: DEFAULT_TEMPLATE,
    surgeonId: '',
    date: '',
    time: '',
    admissionTime: '',
    location: '',
    nextStepNote: '',
    status: '',
  };
}

export function caseValuesFrom(detail: JourneyCaseDetailDto, tz: string): CaseFormValues {
  const { date, time } = isoToZoned(detail.surgeryAt, tz);
  return {
    procedureId: detail.procedureId ?? OTHER_PROCEDURE,
    procedureName: detail.procedureName,
    template: NO_TEMPLATE,
    surgeonId: detail.surgeon?.id ?? '',
    date,
    time,
    admissionTime: detail.admissionTime ?? '',
    location: detail.location ?? '',
    nextStepNote: detail.nextStepNote ?? '',
    status: detail.status,
  };
}

/** Template choice to show when the procedure changes (its default template, else none). */
export function templateChoiceFor(procedureId: string, procedures: readonly Pick<JourneyProcedureDto, 'id' | 'defaultTemplateId'>[]): string {
  const procedure = procedures.find((p) => p.id === procedureId);
  return procedure?.defaultTemplateId ? DEFAULT_TEMPLATE : NO_TEMPLATE;
}

interface Common {
  surgeryAt: string | null;
  errors: FieldErrors<CaseField>;
}

function validateCommon(values: CaseFormValues, tz: string): Common {
  const errors: FieldErrors<CaseField> = {};
  const date = values.date.trim();
  const time = values.time.trim();
  let surgeryAt: string | null = null;
  if (date || time) {
    if (!date) errors.date = 'journey.caseForm.error.dateMissing';
    else if (!isValidDateInput(date)) errors.date = 'journey.form.error.date';
    if (!time) errors.time = 'journey.caseForm.error.timeMissing';
    else if (!isValidTimeInput(time)) errors.time = 'journey.caseForm.error.time';
    if (!errors.date && !errors.time) surgeryAt = zonedToIso(date, time, tz);
  }
  if (!values.procedureId) errors.procedureId = 'journey.caseForm.error.procedure';
  if (values.procedureId === OTHER_PROCEDURE && !values.procedureName.trim()) errors.procedureName = 'journey.caseForm.error.procedureName';
  if (values.admissionTime.trim().length > 40) errors.admissionTime = 'journey.form.error.tooLong';
  if (values.location.trim().length > 200) errors.location = 'journey.form.error.tooLong';
  if (values.nextStepNote.trim().length > 500) errors.nextStepNote = 'journey.form.error.tooLong';
  return { surgeryAt, errors };
}

export type CaseFormResult<B> = { ok: true; body: B } | { ok: false; errors: FieldErrors<CaseField> };

export function createCaseBody(values: CaseFormValues, patientId: string, tz: string): CaseFormResult<JourneyCreateCaseBody> {
  const { surgeryAt, errors } = validateCommon(values, tz);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const body: JourneyCreateCaseBody = { patientId };
  if (values.procedureId === OTHER_PROCEDURE) {
    body.procedureId = null;
    body.procedureName = values.procedureName.trim();
  } else {
    body.procedureId = values.procedureId;
  }
  if (values.template === NO_TEMPLATE) body.templateId = null;
  else if (values.template !== DEFAULT_TEMPLATE) body.templateId = values.template;
  // DEFAULT_TEMPLATE without a catalog procedure means “no template”.
  else if (values.procedureId === OTHER_PROCEDURE) body.templateId = null;
  if (values.surgeonId) body.surgeonId = values.surgeonId;
  if (surgeryAt) body.surgeryAt = surgeryAt;
  const admission = textOrNull(values.admissionTime);
  if (admission) body.admissionTime = admission;
  const location = textOrNull(values.location);
  if (location) body.location = location;
  const note = textOrNull(values.nextStepNote);
  if (note) body.nextStepNote = note;
  if (values.status && values.status !== 'completed' && values.status !== 'cancelled') body.status = values.status;
  return { ok: true, body };
}

/** Only the fields that differ from `initial` (empty object = nothing to save). */
export function updateCaseBody(values: CaseFormValues, initial: JourneyCaseDetailDto, tz: string): CaseFormResult<JourneyUpdateCaseBody> {
  const { surgeryAt, errors } = validateCommon(values, tz);
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  const body: JourneyUpdateCaseBody = {};
  if (values.procedureId === OTHER_PROCEDURE) {
    if (initial.procedureId !== null) body.procedureId = null;
    const name = values.procedureName.trim();
    if (name !== initial.procedureName) body.procedureName = name;
  } else if (values.procedureId !== initial.procedureId) {
    body.procedureId = values.procedureId;
  }
  const surgeonId = values.surgeonId || null;
  if (surgeonId !== (initial.surgeon?.id ?? null)) body.surgeonId = surgeonId;
  const before = initial.surgeryAt ? new Date(initial.surgeryAt).getTime() : null;
  const after = surgeryAt ? new Date(surgeryAt).getTime() : null;
  if (before !== after) body.surgeryAt = surgeryAt;
  const admission = textOrNull(values.admissionTime);
  if (admission !== initial.admissionTime) body.admissionTime = admission;
  const location = textOrNull(values.location);
  if (location !== initial.location) body.location = location;
  const note = textOrNull(values.nextStepNote);
  if (note !== initial.nextStepNote) body.nextStepNote = note;
  if (values.status && values.status !== initial.status) body.status = values.status;
  return { ok: true, body };
}
