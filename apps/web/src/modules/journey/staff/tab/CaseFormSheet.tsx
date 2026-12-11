/**
 * Create a journey (procedure + template) or edit the case header: procedure, surgeon, surgery
 * date/time (clinic time zone), admission, location, next step and status.
 */
import { JOURNEY_CASE_STATUSES } from '@jornada/shared';
import type { JourneyCaseDetailDto, JourneyCaseStatusValue } from '@jornada/shared';
import { useMemo, useState } from 'react';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { useTimezone } from '@/core/tenant';
import { Input, Notice, Select, Textarea, useToast } from '@/core/ui';
import { journeyPaths } from '../../api';
import { useProcedures, useTemplates } from '../../hooks/catalog';
import { useCreateCase, useProfessionals } from '../../hooks/staff';
import {
  type CaseField,
  type CaseFormValues,
  DEFAULT_TEMPLATE,
  NO_TEMPLATE,
  OTHER_PROCEDURE,
  caseValuesFrom,
  createCaseBody,
  emptyCaseValues,
  templateChoiceFor,
  updateCaseBody,
} from '../../lib/caseForm';
import type { FieldErrors } from '../../lib/itemForms';
import { FormSheet } from '../forms/FormSheet';
import type { CaseActions } from './useCaseActions';

const CREATABLE: JourneyCaseStatusValue[] = ['evaluation', 'pre_op', 'surgery_scheduled', 'post_op'];

type Props =
  | { mode: 'create'; patientId: string; onClose: () => void; onCreated: (caseId: string) => void }
  | { mode: 'edit'; detail: JourneyCaseDetailDto; actions: CaseActions; onClose: () => void };

export function CaseFormSheet(props: Props) {
  const t = useT();
  const tz = useTimezone();
  const toast = useToast();
  const isEdit = props.mode === 'edit';
  const [values, setValues] = useState<CaseFormValues>(() => (props.mode === 'edit' ? caseValuesFrom(props.detail, tz) : emptyCaseValues()));
  const [errors, setErrors] = useState<FieldErrors<CaseField>>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const procedures = useProcedures(false);
  const templates = useTemplates(false, !isEdit);
  const professionals = useProfessionals();
  const createCase = useCreateCase();

  const set = <K extends keyof CaseFormValues>(key: K, value: CaseFormValues[K]) => setValues((v) => ({ ...v, [key]: value }));
  const err = (k: CaseField) => (errors[k] ? t(errors[k]) : undefined);

  const procedureItems = procedures.data?.items ?? [];
  const selectedProcedure = procedureItems.find((p) => p.id === values.procedureId);

  const procedureOptions = useMemo(() => {
    const options = procedureItems.map((p) => ({ value: p.id, label: p.name }));
    // Editing a case whose procedure was deactivated: keep it selectable.
    if (props.mode === 'edit' && props.detail.procedureId && !options.some((o) => o.value === props.detail.procedureId)) {
      options.unshift({ value: props.detail.procedureId, label: props.detail.procedureName });
    }
    options.push({ value: OTHER_PROCEDURE, label: t('journey.caseForm.otherProcedure') });
    return options;
  }, [procedureItems, props, t]);

  const templateOptions = useMemo(() => {
    const options: { value: string; label: string }[] = [];
    if (selectedProcedure?.defaultTemplateName) {
      options.push({ value: DEFAULT_TEMPLATE, label: t('journey.caseForm.defaultTemplate', { name: selectedProcedure.defaultTemplateName }) });
    }
    options.push({ value: NO_TEMPLATE, label: t('journey.caseForm.noTemplate') });
    for (const tpl of templates.data?.items ?? []) {
      if (tpl.id !== selectedProcedure?.defaultTemplateId) options.push({ value: tpl.id, label: tpl.name });
    }
    return options;
  }, [selectedProcedure, templates.data, t]);

  const surgeonOptions = useMemo(() => {
    const options = (professionals.data ?? []).map((s) => ({ value: s.id, label: s.name }));
    if (props.mode === 'edit' && props.detail.surgeon && !options.some((o) => o.value === props.detail.surgeon!.id)) {
      options.unshift({ value: props.detail.surgeon.id, label: props.detail.surgeon.name });
    }
    return [{ value: '', label: t('journey.toBeDefined') }, ...options];
  }, [professionals.data, props, t]);

  const statusOptions = useMemo(() => {
    if (props.mode === 'create') {
      return [{ value: '', label: t('journey.caseForm.statusAuto') }, ...CREATABLE.map((s) => ({ value: s, label: t(`journey.cases.filter.${s}`) }))];
    }
    return JOURNEY_CASE_STATUSES.map((s) => ({ value: s, label: t(`journey.cases.filter.${s}`) }));
  }, [props.mode, t]);

  const onProcedureChange = (procedureId: string) => {
    setValues((v) => ({ ...v, procedureId, template: templateChoiceFor(procedureId, procedureItems) }));
  };

  const submit = async () => {
    setError(null);
    if (props.mode === 'create') {
      const result = createCaseBody(values, props.patientId, tz);
      if (!result.ok) return setErrors(result.errors);
      setErrors({});
      setSaving(true);
      try {
        const detail = await createCase.mutateAsync(result.body);
        toast.success(t('journey.caseForm.created'));
        props.onCreated(detail.id);
      } catch (e) {
        setError(errorMessage(e, t('journey.form.error.save')));
      } finally {
        setSaving(false);
      }
      return;
    }
    const result = updateCaseBody(values, props.detail, tz);
    if (!result.ok) return setErrors(result.errors);
    setErrors({});
    if (Object.keys(result.body).length === 0) return props.onClose();
    setSaving(true);
    try {
      await props.actions.send({ method: 'patch', path: journeyPaths.case(props.detail.id), body: result.body }, t('journey.caseForm.saved'));
      props.onClose();
    } catch (e) {
      setError(errorMessage(e, t('journey.form.error.save')));
    } finally {
      setSaving(false);
    }
  };

  const closing = isEdit && (values.status === 'completed' || values.status === 'cancelled') && values.status !== props.detail.status;
  const reopening = isEdit && !props.detail.active && values.status !== props.detail.status && values.status !== 'completed' && values.status !== 'cancelled';

  return (
    <FormSheet
      open
      onOpenChange={(open) => !open && props.onClose()}
      title={t(isEdit ? 'journey.caseForm.editTitle' : 'journey.caseForm.newTitle')}
      description={t(isEdit ? 'journey.caseForm.editDescription' : 'journey.caseForm.newDescription')}
      submitLabel={t(isEdit ? 'journey.form.save' : 'journey.caseForm.create')}
      saving={saving}
      error={error}
      onSubmit={() => void submit()}
      widthClassName="md:max-w-xl"
    >
      {procedures.isError ? <Notice tone="danger">{errorMessage(procedures.error)}</Notice> : null}
      <Select
        label={t('journey.caseForm.procedure')}
        value={values.procedureId}
        onChange={(e) => onProcedureChange(e.target.value)}
        options={procedureOptions}
        placeholder={procedures.isPending ? t('journey.form.loading') : t('journey.caseForm.procedurePlaceholder')}
        error={err('procedureId')}
        required
      />
      {values.procedureId === OTHER_PROCEDURE ? (
        <Input
          label={t('journey.caseForm.procedureName')}
          value={values.procedureName}
          onChange={(e) => set('procedureName', e.target.value)}
          error={err('procedureName')}
          maxLength={160}
          required
        />
      ) : null}
      {!isEdit ? (
        <Select
          label={t('journey.caseForm.template')}
          hint={t('journey.caseForm.templateHint')}
          value={values.template}
          onChange={(e) => set('template', e.target.value)}
          options={templateOptions}
        />
      ) : null}
      <Select
        label={t('journey.caseForm.surgeon')}
        value={values.surgeonId}
        onChange={(e) => set('surgeonId', e.target.value)}
        options={surgeonOptions}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <Input type="date" label={t('journey.caseForm.date')} value={values.date} onChange={(e) => set('date', e.target.value)} error={err('date')} optional />
        <Input type="time" label={t('journey.caseForm.time')} value={values.time} onChange={(e) => set('time', e.target.value)} error={err('time')} optional />
      </div>
      <p className="-mt-2 text-[0.8125rem] text-text-muted">{t('journey.caseForm.dateHint', { tz })}</p>
      {isEdit && props.detail.surgeryAppointmentId ? (
        <Notice tone="info">{t('journey.caseForm.fromAgenda')}</Notice>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-[10rem_minmax(0,1fr)]">
        <Input
          label={t('journey.caseForm.admission')}
          placeholder={t('journey.caseForm.admissionPlaceholder')}
          value={values.admissionTime}
          onChange={(e) => set('admissionTime', e.target.value)}
          error={err('admissionTime')}
          maxLength={40}
          optional
        />
        <Input
          label={t('journey.caseForm.location')}
          placeholder={t('journey.caseForm.locationPlaceholder')}
          value={values.location}
          onChange={(e) => set('location', e.target.value)}
          error={err('location')}
          maxLength={200}
          optional
        />
      </div>
      <Textarea
        label={t('journey.caseForm.nextStep')}
        hint={t('journey.caseForm.nextStepHint')}
        value={values.nextStepNote}
        onChange={(e) => set('nextStepNote', e.target.value)}
        error={err('nextStepNote')}
        rows={2}
        maxLength={500}
        optional
      />
      <Select
        label={t('journey.caseForm.status')}
        hint={isEdit ? undefined : t('journey.caseForm.statusHint')}
        value={values.status}
        onChange={(e) => set('status', e.target.value as CaseFormValues['status'])}
        options={statusOptions}
      />
      {closing ? <Notice tone="warning">{t('journey.caseForm.closingNotice')}</Notice> : null}
      {reopening ? <Notice tone="info">{t('journey.caseForm.reopenNotice')}</Notice> : null}
    </FormSheet>
  );
}
