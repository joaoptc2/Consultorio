import type { InviteResponse, PatientDto } from '@jornada/shared';
import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router';
import { errorMessage } from '@/core/api';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { useTimezone } from '@/core/tenant';
import { Button, Dialog, Notice } from '@/core/ui';
import { type FieldErrors, apiFieldErrors } from '../../common/forms';
import { InviteLinkPanel } from '../../common/InviteLinkPanel';
import { useCreatePatient, useInvitePatient } from '../queries';
import { EMPTY_PATIENT_FORM, type PatientField, PatientFields, type PatientFormState, validatePatientForm } from './PatientForm';

type Step = { kind: 'form' } | { kind: 'invite'; patient: PatientDto; invite: InviteResponse } | { kind: 'created'; patient: PatientDto; error: string | null };

/**
 * “Novo paciente”: registers the patient and immediately generates the invite (link + WhatsApp +
 * e-mail), shown in the same dialog so the team can send it right away.
 */
export function NewPatientDialog({
  open,
  onOpenChange,
  initial,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Prefilled fields (e.g. name/phone of an unidentified WhatsApp number, `?novo=1&nome=&telefone=`). */
  initial?: Partial<PatientFormState>;
}) {
  const t = useT();
  const tz = useTimezone();
  const navigate = useNavigate();
  const { can } = useAuth();
  const create = useCreatePatient();
  const invite = useInvitePatient();
  const [form, setForm] = useState<PatientFormState>(() => ({ ...EMPTY_PATIENT_FORM, ...initial }));
  const [errors, setErrors] = useState<FieldErrors<PatientField>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [step, setStep] = useState<Step>({ kind: 'form' });

  const reset = () => {
    setForm(EMPTY_PATIENT_FORM);
    setErrors({});
    setFormError(null);
    setStep({ kind: 'form' });
    create.reset();
    invite.reset();
  };

  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next) setTimeout(reset, 200); // after the close animation
  };

  const onChange = (field: PatientField, value: string) => {
    setForm((f) => ({ ...f, [field]: value }));
    if (errors[field]) setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const generateInvite = async (patient: PatientDto) => {
    try {
      const result = await invite.mutateAsync(patient.id);
      setStep({ kind: 'invite', patient, invite: result });
    } catch (error) {
      setStep({ kind: 'created', patient, error: errorMessage(error, t('patients.invite.error')) });
    }
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const { body, errors: nextErrors } = validatePatientForm(form);
    setErrors(nextErrors);
    if (!body) return;
    try {
      const patient = await create.mutateAsync(body);
      if (can('patients.invite')) await generateInvite(patient);
      else setStep({ kind: 'created', patient, error: null });
    } catch (error) {
      const fields = apiFieldErrors(error);
      setErrors(fields as FieldErrors<PatientField>);
      if (Object.keys(fields).length === 0) setFormError(errorMessage(error, t('common.error.generic')));
    }
  };

  const openRecord = (patient: PatientDto) => {
    close(false);
    navigate(`/painel/pacientes/${patient.id}`);
  };

  if (step.kind === 'invite' || step.kind === 'created') {
    const patient = step.patient;
    return (
      <Dialog
        open={open}
        onOpenChange={close}
        size="md"
        title={t('patients.new.createdTitle')}
        description={t('patients.new.createdDescription', { name: patient.name })}
        footer={
          <>
            <Button variant="secondary" onClick={() => openRecord(patient)}>
              {t('patients.new.openRecord')}
            </Button>
            <Button onClick={() => close(false)}>{t('common.done')}</Button>
          </>
        }
      >
        {step.kind === 'invite' ? (
          <InviteLinkPanel invite={step.invite} name={patient.name} timeZone={tz} />
        ) : step.error ? (
          <Notice
            tone="danger"
            title={t('patients.invite.error')}
            action={
              <Button size="sm" variant="secondary" loading={invite.isPending} onClick={() => void generateInvite(patient)}>
                {t('common.retry')}
              </Button>
            }
          >
            {step.error}
          </Notice>
        ) : (
          <Notice tone="info">{t('patients.new.noInvitePermission')}</Notice>
        )}
      </Dialog>
    );
  }

  const busy = create.isPending || invite.isPending;
  return (
    <Dialog
      open={open}
      onOpenChange={close}
      size="lg"
      title={t('patients.new.title')}
      description={t('patients.new.description')}
      footer={
        <>
          <Button variant="secondary" onClick={() => close(false)} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="new-patient-form" loading={busy}>
            {t('patients.new.submit')}
          </Button>
        </>
      }
    >
      <form id="new-patient-form" onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4 pt-2">
        {formError ? <Notice tone="danger">{formError}</Notice> : null}
        <PatientFields form={form} onChange={onChange} errors={errors} disabled={busy} autoFocus phoneCheck={{}} />
      </form>
    </Dialog>
  );
}
