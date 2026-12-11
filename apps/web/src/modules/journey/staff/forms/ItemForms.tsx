/**
 * Stage / task / exam forms, shared by the patient “Jornada” tab (mode `case`: may set a manual
 * due date) and the template editor (mode `template`). Mount them only while open (state starts
 * from `initial`); `onSubmit` throws to keep the sheet open with the error.
 */
import { JOURNEY_STAGE_KINDS, JOURNEY_TASK_KINDS, JOURNEY_TASK_PHASES } from '@jornada/shared';
import type { JourneyStageKind, JourneyTaskKind, JourneyTaskPhase } from '@jornada/shared';
import { useState } from 'react';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { useTimezone } from '@/core/tenant';
import { Checkbox, Input, Select, Textarea } from '@/core/ui';
import {
  type ExamBody,
  type ExamField,
  type ExamLike,
  type FieldErrors,
  type ItemFormMode,
  type StageBody,
  type StageField,
  type StageLike,
  type TaskBody,
  type TaskField,
  type TaskLike,
  examBodyFrom,
  examValuesFrom,
  stageBodyFrom,
  stageValuesFrom,
  taskBodyFrom,
  taskValuesFrom,
} from '../../lib/itemForms';
import { FormSheet } from './FormSheet';
import { MarkdownField } from './MarkdownField';

interface BaseProps<L, B> {
  onClose: () => void;
  mode: ItemFormMode;
  /** null = create. */
  initial: L | null;
  onSubmit: (body: B) => Promise<void>;
}

function useSubmitState() {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (fn: () => Promise<void>, fallback: string) => {
    setSaving(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err, fallback));
    } finally {
      setSaving(false);
    }
  };
  return { saving, error, run };
}

// ------------------------------------------------------------------------------------------------ stage

export function StageFormSheet({ onClose, mode, initial, onSubmit }: BaseProps<StageLike, StageBody>) {
  const t = useT();
  const tz = useTimezone();
  const [values, setValues] = useState(() => stageValuesFrom(initial, tz));
  const [errors, setErrors] = useState<FieldErrors<StageField>>({});
  const { saving, error, run } = useSubmitState();
  const set = <K extends keyof typeof values>(key: K, value: (typeof values)[K]) => setValues((v) => ({ ...v, [key]: value }));
  const err = (k: StageField) => (errors[k] ? t(errors[k]) : undefined);

  const submit = () => {
    const result = stageBodyFrom(values, mode, initial, tz);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    void run(() => onSubmit(result.body), t('journey.form.error.save'));
  };

  return (
    <FormSheet
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(initial ? 'journey.stageForm.editTitle' : 'journey.stageForm.newTitle')}
      submitLabel={t(initial ? 'journey.form.save' : 'journey.form.add')}
      saving={saving}
      error={error}
      onSubmit={submit}
    >
      <Input label={t('journey.stageForm.title')} value={values.title} onChange={(e) => set('title', e.target.value)} error={err('title')} maxLength={160} required autoFocus />
      <Select
        label={t('journey.stageForm.kind')}
        value={values.kind}
        onChange={(e) => set('kind', e.target.value as JourneyStageKind)}
        options={JOURNEY_STAGE_KINDS.map((k) => ({ value: k, label: t(`journey.stageKind.${k}`) }))}
        hint={t('journey.stageForm.kindHint')}
      />
      <Textarea label={t('journey.stageForm.description')} value={values.description} onChange={(e) => set('description', e.target.value)} rows={3} maxLength={1000} optional />
      <Input
        label={t('journey.form.offsetDays')}
        hint={t('journey.form.offsetDaysHint')}
        value={values.offsetDays}
        onChange={(e) => set('offsetDays', e.target.value)}
        error={err('offsetDays')}
        inputMode="text"
        optional
      />
      {mode === 'case' ? (
        <Input
          type="date"
          label={t('journey.form.manualDate')}
          hint={t('journey.form.manualDateHint')}
          value={values.manualDate}
          onChange={(e) => set('manualDate', e.target.value)}
          error={err('manualDate')}
          optional
        />
      ) : null}
    </FormSheet>
  );
}

// ------------------------------------------------------------------------------------------------ task

export function TaskFormSheet({
  onClose,
  mode,
  initial,
  onSubmit,
  defaultPhase,
}: BaseProps<TaskLike, TaskBody> & { defaultPhase: JourneyTaskPhase }) {
  const t = useT();
  const tz = useTimezone();
  const [values, setValues] = useState(() => taskValuesFrom(initial, tz, { phase: defaultPhase }));
  const [errors, setErrors] = useState<FieldErrors<TaskField>>({});
  const { saving, error, run } = useSubmitState();
  const set = <K extends keyof typeof values>(key: K, value: (typeof values)[K]) => setValues((v) => ({ ...v, [key]: value }));
  const err = (k: TaskField) => (errors[k] ? t(errors[k]) : undefined);

  const submit = () => {
    const result = taskBodyFrom(values, mode, initial, tz);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    void run(() => onSubmit(result.body), t('journey.form.error.save'));
  };

  return (
    <FormSheet
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(initial ? 'journey.taskForm.editTitle' : 'journey.taskForm.newTitle')}
      submitLabel={t(initial ? 'journey.form.save' : 'journey.form.add')}
      saving={saving}
      error={error}
      onSubmit={submit}
      widthClassName="md:max-w-xl"
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Select
          label={t('journey.taskForm.phase')}
          value={values.phase}
          onChange={(e) => set('phase', e.target.value as JourneyTaskPhase)}
          options={JOURNEY_TASK_PHASES.map((p) => ({ value: p, label: t(`journey.phase.${p}`) }))}
        />
        <Select
          label={t('journey.taskForm.kind')}
          value={values.kind}
          onChange={(e) => set('kind', e.target.value as JourneyTaskKind)}
          options={JOURNEY_TASK_KINDS.map((k) => ({ value: k, label: t(`journey.task.kind.${k}`) }))}
        />
      </div>
      <p className="-mt-2 text-[0.8125rem] text-text-muted">{t(`journey.taskForm.kindHint.${values.kind}`)}</p>
      <Input label={t('journey.taskForm.title')} value={values.title} onChange={(e) => set('title', e.target.value)} error={err('title')} maxLength={160} required autoFocus />
      <Input
        label={t('journey.taskForm.description')}
        hint={t('journey.taskForm.descriptionHint')}
        value={values.description}
        onChange={(e) => set('description', e.target.value)}
        maxLength={1000}
        optional
      />
      {values.kind === 'reading' ? (
        <MarkdownField label={t('journey.taskForm.content')} value={values.content} onChange={(v) => set('content', v)} error={err('content')} />
      ) : null}
      {values.kind === 'upload' ? (
        <Input
          label={t('journey.taskForm.uploadCategory')}
          hint={t('journey.taskForm.uploadCategoryHint')}
          value={values.uploadCategory}
          onChange={(e) => set('uploadCategory', e.target.value)}
          maxLength={60}
          optional
        />
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Input
          label={t('journey.taskForm.minutes')}
          value={values.estimatedMinutes}
          onChange={(e) => set('estimatedMinutes', e.target.value)}
          error={err('estimatedMinutes')}
          inputMode="numeric"
          optional
        />
        <Input
          label={t('journey.form.offsetDays')}
          value={values.dueOffsetDays}
          onChange={(e) => set('dueOffsetDays', e.target.value)}
          error={err('dueOffsetDays')}
          inputMode="text"
          optional
        />
      </div>
      <p className="-mt-2 text-[0.8125rem] text-text-muted">{t('journey.form.offsetDaysHint')}</p>
      {mode === 'case' ? (
        <Input
          type="date"
          label={t('journey.form.manualDate')}
          hint={t('journey.form.manualDateHint')}
          value={values.manualDate}
          onChange={(e) => set('manualDate', e.target.value)}
          error={err('manualDate')}
          optional
        />
      ) : null}
      <Checkbox
        label={t('journey.taskForm.required')}
        description={t('journey.taskForm.requiredHint')}
        checked={values.required}
        onChange={(e) => set('required', e.target.checked)}
      />
    </FormSheet>
  );
}

// ------------------------------------------------------------------------------------------------ exam

export function ExamFormSheet({ onClose, initial, onSubmit }: Omit<BaseProps<ExamLike, ExamBody>, 'mode'>) {
  const t = useT();
  const [values, setValues] = useState(() => examValuesFrom(initial));
  const [errors, setErrors] = useState<FieldErrors<ExamField>>({});
  const { saving, error, run } = useSubmitState();
  const set = <K extends keyof typeof values>(key: K, value: (typeof values)[K]) => setValues((v) => ({ ...v, [key]: value }));

  const submit = () => {
    const result = examBodyFrom(values);
    if (!result.ok) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    void run(() => onSubmit(result.body), t('journey.form.error.save'));
  };

  return (
    <FormSheet
      open
      onOpenChange={(open) => !open && onClose()}
      title={t(initial ? 'journey.examForm.editTitle' : 'journey.examForm.newTitle')}
      submitLabel={t(initial ? 'journey.form.save' : 'journey.form.add')}
      saving={saving}
      error={error}
      onSubmit={submit}
    >
      <Input
        label={t('journey.examForm.name')}
        value={values.name}
        onChange={(e) => set('name', e.target.value)}
        error={errors.name ? t(errors.name) : undefined}
        maxLength={120}
        required
        autoFocus
      />
      <Textarea
        label={t('journey.examForm.instructions')}
        hint={t('journey.examForm.instructionsHint')}
        value={values.instructions}
        onChange={(e) => set('instructions', e.target.value)}
        rows={3}
        maxLength={1000}
        optional
      />
      <Checkbox
        label={t('journey.examForm.required')}
        description={t('journey.examForm.requiredHint')}
        checked={values.required}
        onChange={(e) => set('required', e.target.checked)}
      />
    </FormSheet>
  );
}
