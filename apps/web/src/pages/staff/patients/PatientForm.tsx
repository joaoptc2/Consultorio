import { CreatePatientBodySchema, type CreatePatientBody, type PatientDto, formatE164, toE164 } from '@jornada/shared';
import { useT } from '@/core/i18n';
import { Input, Notice, Textarea, useDebouncedValue } from '@/core/ui';
import { type FieldErrors, emptyToNull, zodFieldErrors } from '../../common/forms';
import { usePatientPhoneLookup } from '../queries';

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

/** Duplicate-phone check of the patient form (other patients with the same number). */
export interface PhoneCheckOptions {
  /** Patient being edited (excluded from the duplicates). */
  excludeId?: string;
  /** Saved phone: no lookup while the field still holds the same number. */
  savedPhone?: string | null;
}

/**
 * Warning shown when the typed phone (with or without the 9th digit) already belongs to other
 * patients of the clinic. Only a warning: families may share a number, but the WhatsApp channel
 * cannot tell them apart.
 */
function PhoneDuplicateNotice({ phone, check }: { phone: string; check: PhoneCheckOptions }) {
  const t = useT();
  const debounced = useDebouncedValue(phone, 400);
  const e164 = toE164(debounced);
  const unchanged = e164 !== null && e164 === toE164(check.savedPhone ?? null);
  const lookup = usePatientPhoneLookup(unchanged ? null : e164, check.excludeId);
  // Stale data of another number must not flash while typing.
  const duplicates = lookup.data && lookup.data.phoneE164 === toE164(phone) ? lookup.data.duplicates : [];
  if (duplicates.length === 0) return null;
  const names = duplicates.map((d) => (d.status === 'disabled' ? t('patients.field.phoneDuplicateDisabled', { name: d.name }) : d.name));
  return (
    <Notice tone="warning" className="sm:col-span-2" title={t('patients.field.phoneDuplicateTitle')}>
      {duplicates.length === 1
        ? t('patients.field.phoneDuplicateOne', { name: names[0] })
        : t('patients.field.phoneDuplicateMany', { names: names.join(', ') })}
    </Notice>
  );
}

/** Patient fields (name, e-mail, phone, birth date, CPF, notes). */
export function PatientFields({
  form,
  onChange,
  errors,
  disabled,
  autoFocus,
  phoneCheck,
}: {
  form: PatientFormState;
  onChange: (field: PatientField, value: string) => void;
  errors: FieldErrors<PatientField>;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Enables the normalized-number hint's duplicate lookup (omit in read-only views). */
  phoneCheck?: PhoneCheckOptions;
}) {
  const t = useT();
  const phoneE164 = toE164(form.phone);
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
        hint={phoneE164 ? t('patients.field.phoneNormalized', { phone: formatE164(phoneE164) }) : t('patients.field.phoneHint')}
        value={form.phone}
        onChange={(e) => onChange('phone', e.target.value)}
        error={errors.phone}
        disabled={disabled}
      />
      {phoneCheck ? <PhoneDuplicateNotice phone={form.phone} check={phoneCheck} /> : null}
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
