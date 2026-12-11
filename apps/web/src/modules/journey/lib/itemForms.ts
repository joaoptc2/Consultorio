/**
 * Form values ⇄ API bodies of stages, tasks and exams (shared by the case tab and the template
 * editor). Pure functions: validation returns i18n keys per field.
 */
import type { JourneyStageKind, JourneyTaskKind, JourneyTaskPhase } from '@jornada/shared';
import { isValidDateInput, isoToZoned, zonedToIso } from './dates';
import { intOrNull, textOrNull } from './format';

export type ItemFormMode = 'case' | 'template';
export type FieldErrors<K extends string> = Partial<Record<K, string>>;
export type FormResult<B, K extends string> = { ok: true; body: B } | { ok: false; errors: FieldErrors<K> };

/** Manual due dates are stored at noon (clinic time zone): only the day matters. */
const MANUAL_TIME = '12:00';
const OFFSET_LIMIT = 3650;

function offsetError(value: number | null): string | null {
  if (value === null) return null;
  if (Number.isNaN(value) || Math.abs(value) > OFFSET_LIMIT) return 'journey.form.error.offset';
  return null;
}

function manualDue(values: { manualDate: string }, initialManual: boolean, tz: string): { dueAt?: string | null; error?: string } {
  const date = values.manualDate.trim();
  if (date) {
    if (!isValidDateInput(date)) return { error: 'journey.form.error.date' };
    return { dueAt: zonedToIso(date, MANUAL_TIME, tz) };
  }
  // Clearing a manual date puts the item back on the automatic date (surgery + offset).
  return initialManual ? { dueAt: null } : {};
}

// ------------------------------------------------------------------------------------------------ stages

export interface StageLike {
  title: string;
  description: string | null;
  kind: JourneyStageKind;
  offsetDays: number | null;
  dueAt?: string | null;
  manualDate?: boolean;
}

export interface StageFormValues {
  title: string;
  description: string;
  kind: JourneyStageKind;
  offsetDays: string;
  manualDate: string;
}

export type StageField = 'title' | 'offsetDays' | 'manualDate';

export interface StageBody {
  title: string;
  description: string | null;
  kind: JourneyStageKind;
  offsetDays: number | null;
  dueAt?: string | null;
}

export function stageValuesFrom(stage: StageLike | null, tz: string): StageFormValues {
  return {
    title: stage?.title ?? '',
    description: stage?.description ?? '',
    kind: stage?.kind ?? 'milestone',
    offsetDays: stage?.offsetDays === null || stage?.offsetDays === undefined ? '' : String(stage.offsetDays),
    manualDate: stage?.manualDate && stage.dueAt ? isoToZoned(stage.dueAt, tz).date : '',
  };
}

export function stageBodyFrom(values: StageFormValues, mode: ItemFormMode, initial: StageLike | null, tz: string): FormResult<StageBody, StageField> {
  const errors: FieldErrors<StageField> = {};
  const title = values.title.trim();
  if (!title) errors.title = 'journey.form.error.title';
  const offsetDays = intOrNull(values.offsetDays);
  const offErr = offsetError(offsetDays);
  if (offErr) errors.offsetDays = offErr;
  const body: StageBody = { title, description: textOrNull(values.description), kind: values.kind, offsetDays };
  if (mode === 'case') {
    const due = manualDue(values, Boolean(initial?.manualDate), tz);
    if (due.error) errors.manualDate = due.error;
    else if (due.dueAt !== undefined) body.dueAt = due.dueAt;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, body };
}

// ------------------------------------------------------------------------------------------------ tasks

export interface TaskLike {
  phase: JourneyTaskPhase;
  kind: JourneyTaskKind;
  title: string;
  description: string | null;
  content: string | null;
  estimatedMinutes: number | null;
  dueOffsetDays: number | null;
  required: boolean;
  uploadCategory: string | null;
  dueAt?: string | null;
  manualDate?: boolean;
}

export interface TaskFormValues {
  phase: JourneyTaskPhase;
  kind: JourneyTaskKind;
  title: string;
  description: string;
  content: string;
  estimatedMinutes: string;
  dueOffsetDays: string;
  required: boolean;
  uploadCategory: string;
  manualDate: string;
}

export type TaskField = 'title' | 'estimatedMinutes' | 'dueOffsetDays' | 'manualDate' | 'content';

export interface TaskBody {
  phase: JourneyTaskPhase;
  kind: JourneyTaskKind;
  title: string;
  description: string | null;
  content: string | null;
  estimatedMinutes: number | null;
  dueOffsetDays: number | null;
  required: boolean;
  uploadCategory: string | null;
  dueAt?: string | null;
}

export function taskValuesFrom(task: TaskLike | null, tz: string, defaults: { phase: JourneyTaskPhase }): TaskFormValues {
  return {
    phase: task?.phase ?? defaults.phase,
    kind: task?.kind ?? 'check',
    title: task?.title ?? '',
    description: task?.description ?? '',
    content: task?.content ?? '',
    estimatedMinutes: task?.estimatedMinutes ? String(task.estimatedMinutes) : '',
    dueOffsetDays: task?.dueOffsetDays === null || task?.dueOffsetDays === undefined ? '' : String(task.dueOffsetDays),
    required: task?.required ?? false,
    uploadCategory: task?.uploadCategory ?? '',
    manualDate: task?.manualDate && task.dueAt ? isoToZoned(task.dueAt, tz).date : '',
  };
}

export function taskBodyFrom(values: TaskFormValues, mode: ItemFormMode, initial: TaskLike | null, tz: string): FormResult<TaskBody, TaskField> {
  const errors: FieldErrors<TaskField> = {};
  const title = values.title.trim();
  if (!title) errors.title = 'journey.form.error.title';
  const minutes = intOrNull(values.estimatedMinutes);
  if (minutes !== null && (Number.isNaN(minutes) || minutes < 1 || minutes > 600)) errors.estimatedMinutes = 'journey.form.error.minutes';
  const dueOffsetDays = intOrNull(values.dueOffsetDays);
  const offErr = offsetError(dueOffsetDays);
  if (offErr) errors.dueOffsetDays = offErr;
  if (values.content.length > 20000) errors.content = 'journey.form.error.contentTooLong';
  const body: TaskBody = {
    phase: values.phase,
    kind: values.kind,
    title,
    description: textOrNull(values.description),
    // Content only matters for readings; other kinds keep it empty.
    content: values.kind === 'reading' ? textOrNull(values.content) : null,
    estimatedMinutes: minutes,
    dueOffsetDays,
    required: values.required,
    uploadCategory: values.kind === 'upload' ? textOrNull(values.uploadCategory) : null,
  };
  if (mode === 'case') {
    const due = manualDue(values, Boolean(initial?.manualDate), tz);
    if (due.error) errors.manualDate = due.error;
    else if (due.dueAt !== undefined) body.dueAt = due.dueAt;
  }
  if (Object.keys(errors).length > 0) return { ok: false, errors };
  return { ok: true, body };
}

// ------------------------------------------------------------------------------------------------ exams

export interface ExamLike {
  name: string;
  instructions: string | null;
  required: boolean;
}

export interface ExamFormValues {
  name: string;
  instructions: string;
  required: boolean;
}

export type ExamField = 'name';

export interface ExamBody {
  name: string;
  instructions: string | null;
  required: boolean;
}

export function examValuesFrom(exam: ExamLike | null): ExamFormValues {
  return { name: exam?.name ?? '', instructions: exam?.instructions ?? '', required: exam?.required ?? true };
}

export function examBodyFrom(values: ExamFormValues): FormResult<ExamBody, ExamField> {
  const name = values.name.trim();
  if (!name) return { ok: false, errors: { name: 'journey.form.error.examName' } };
  return { ok: true, body: { name, instructions: textOrNull(values.instructions), required: values.required } };
}
