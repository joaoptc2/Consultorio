import { CreatePatientBodySchema, type CreatePatientBody, type PatientDto } from '@jornada/shared';
import { useT } from '@/core/i18n';
import { Input, Textarea } from '@/core/ui';
import { type FieldErrors, emptyToNull, zodFieldErrors } from '../../common/forms';

export interface PatientFormState {
  name: string;
  email: string;
  phone: string;
  birthDate: string;
  cpf: string;
  notes: string;
}

export type PatientField = keyof PatientFormState;

export const EMPTY_PATIENT_FORM: PatientFormState = { name: '', email: '', phone: '', birthDate: '', cpf: '', notes: '' };

/** Formats stored CPF digits as 000.000.000-00 for editing. */
export function formatCpf(cpf: string | null | undefined): string {
  const d = (cpf ?? '').replace(/\D/g, '');
  if (d.length !== 11) return cpf ?? '';
  return `${d.slice(0, 3)}.${d.slice(3, 6)}.${d.slice(6, 9)}-${d.slice(9)}`;
}

export function patientToForm(patient: PatientDto): PatientFormState {
  return {
    name: patient.name,
    email: patient.email,
    phone: patient.phone ?? '',
    birthDate: patient.birthDate ?? '',
    cpf: formatCpf(patient.cpf),
    notes: patient.notes ?? '',
  };
}

/** Builds the API body and validates it with the shared schema (same rules as the server). */
export function validatePatientForm(form: PatientFormState): { body: CreatePatientBody | null; errors: FieldErrors<PatientField> } {
  const body: CreatePatientBody = {
    name: form.name.trim(),
    email: form.email.trim(),
    phone: emptyToNull(form.phone),
    birthDate: emptyToNull(form.birthDate),
    cpf: emptyToNull(form.cpf),
    notes: emptyToNull(form.notes),
  };
  const parsed = CreatePatientBodySchema.safeParse(body);
  if (!parsed.success) return { body: null, errors: zodFieldErrors(parsed.error) as FieldErrors<PatientField> };
  return { body, errors: {} };
}

/** Patient fields (name, e-mail, phone, birth date, CPF, notes). */
export function PatientFields({
  form,
  onChange,
  errors,
  disabled,
  autoFocus,
}: {
  form: PatientFormState;
  onChange: (field: PatientField, value: string) => void;
  errors: FieldErrors<PatientField>;
  disabled?: boolean;
  autoFocus?: boolean;
}) {
  const t = useT();
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Input
        className="sm:col-span-2"
        label={t('patients.field.name')}
        autoComplete="off"
        autoFocus={autoFocus}
        value={form.name}
        onChange={(e) => onChange('name', e.target.value)}
        error={errors.name}
        disabled={disabled}
      />
      <Input
        label={t('patients.field.email')}
        type="email"
        inputMode="email"
        autoCapitalize="none"
        spellCheck={false}
        autoComplete="off"
        value={form.email}
        onChange={(e) => onChange('email', e.target.value)}
        error={errors.email}
        disabled={disabled}
      />
      <Input
        label={t('patients.field.phone')}
        type="tel"
        inputMode="tel"
        placeholder={t('account.phonePlaceholder')}
        optional
        hint={t('patients.field.phoneHint')}
        value={form.phone}
        onChange={(e) => onChange('phone', e.target.value)}
        error={errors.phone}
        disabled={disabled}
      />
      <Input
        label={t('patients.field.birthDate')}
        type="date"
        optional
        value={form.birthDate}
        onChange={(e) => onChange('birthDate', e.target.value)}
        error={errors.birthDate}
        disabled={disabled}
      />
      <Input
        label={t('patients.field.cpf')}
        inputMode="numeric"
        placeholder="000.000.000-00"
        optional
        value={form.cpf}
        onChange={(e) => onChange('cpf', e.target.value)}
        error={errors.cpf}
        disabled={disabled}
      />
      <Textarea
        className="sm:col-span-2"
        label={t('patients.field.notes')}
        optional
        hint={t('patients.field.notesHint')}
        rows={3}
        value={form.notes}
        onChange={(e) => onChange('notes', e.target.value)}
        error={errors.notes}
        disabled={disabled}
      />
    </div>
  );
}
