import {
  CreateStaffBodySchema,
  type CreateStaffBody,
  type InviteResponse,
  STAFF_ROLES,
  type StaffDto,
  type StaffRole,
} from '@jornada/shared';
import { type FormEvent, useState } from 'react';
import { errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { formatPhone } from '@/core/lib/format';
import { useTheme, useTimezone } from '@/core/tenant';
import { Button, ColorInput, Dialog, Input, Notice, Select, Switch, toPickerHex } from '@/core/ui';
import { type FieldErrors, apiFieldErrors, emptyToNull, zodFieldErrors } from '../../common/forms';
import { InviteLinkPanel } from '../../common/InviteLinkPanel';
import { useCreateStaff, useInviteStaff, useUpdateStaff } from '../queries';

interface StaffFormState {
  name: string;
  email: string;
  role: StaffRole;
  jobTitle: string;
  phone: string;
  isProfessional: boolean;
  color: string;
}

type StaffField = keyof StaffFormState;

function toForm(member: StaffDto | null): StaffFormState {
  if (!member) return { name: '', email: '', role: 'staff', jobTitle: '', phone: '', isProfessional: false, color: '' };
  return {
    name: member.name,
    email: member.email,
    role: member.role,
    jobTitle: member.jobTitle ?? '',
    phone: member.phone ? formatPhone(member.phone) : '',
    isProfessional: member.isProfessional,
    color: member.color ?? '',
  };
}

function toBody(form: StaffFormState): CreateStaffBody {
  return {
    name: form.name.trim(),
    email: form.email.trim(),
    role: form.role,
    jobTitle: emptyToNull(form.jobTitle),
    phone: emptyToNull(form.phone),
    isProfessional: form.isProfessional,
    color: emptyToNull(form.color)?.toUpperCase() ?? null,
  };
}

export interface StaffDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** null = invite a new member. */
  member: StaffDto | null;
}

/**
 * Invite (create + invite link) or edit a team member: name, e-mail, role, job title, phone,
 * “aparece na agenda” (professional) and agenda color.
 */
export function StaffDialog({ open, onOpenChange, member }: StaffDialogProps) {
  const t = useT();
  const tz = useTimezone();
  const { theme } = useTheme();
  // Starting agenda color for a new professional: the theme's consultation border (editable).
  const defaultProColor = (toPickerHex(theme.colors.eventConsultBorder) ?? toPickerHex(theme.colors.info) ?? '').toUpperCase();
  const create = useCreateStaff();
  const update = useUpdateStaff();
  const invite = useInviteStaff();
  const [form, setForm] = useState<StaffFormState>(() => toForm(member));
  const [errors, setErrors] = useState<FieldErrors<StaffField>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<{ member: StaffDto; invite: InviteResponse | null; error: string | null } | null>(null);
  const [syncedMember, setSyncedMember] = useState(member);
  if (syncedMember !== member) {
    setSyncedMember(member);
    setForm(toForm(member));
    setErrors({});
    setFormError(null);
    setResult(null);
  }
  const editing = member !== null;
  const busy = create.isPending || update.isPending || invite.isPending;

  const close = (next: boolean) => {
    onOpenChange(next);
    if (!next) {
      setTimeout(() => {
        setForm(toForm(member));
        setErrors({});
        setFormError(null);
        setResult(null);
      }, 200);
    }
  };

  const set = <K extends StaffField>(field: K, value: StaffFormState[K]) => {
    setForm((f) => ({ ...f, [field]: value }));
    if (errors[field]) setErrors((e) => ({ ...e, [field]: undefined }));
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setFormError(null);
    const body = toBody(form);
    const parsed = CreateStaffBodySchema.safeParse(body);
    if (!parsed.success) {
      setErrors(zodFieldErrors(parsed.error) as FieldErrors<StaffField>);
      return;
    }
    try {
      if (editing) {
        await update.mutateAsync({ id: member.id, body });
        close(false);
        return;
      }
      const created = await create.mutateAsync(body);
      try {
        setResult({ member: created, invite: await invite.mutateAsync(created.id), error: null });
      } catch (error) {
        setResult({ member: created, invite: null, error: errorMessage(error, t('team.invite.error')) });
      }
    } catch (error) {
      const fields = apiFieldErrors(error) as FieldErrors<StaffField>;
      setErrors(fields);
      if (Object.keys(fields).length === 0) setFormError(errorMessage(error, t('common.error.generic')));
    }
  };

  if (result) {
    return (
      <Dialog
        open={open}
        onOpenChange={close}
        title={t('team.invited.title')}
        description={t('team.invited.description', { name: result.member.name })}
        footer={<Button onClick={() => close(false)}>{t('common.done')}</Button>}
      >
        {result.invite ? (
          <InviteLinkPanel invite={result.invite} name={result.member.name} timeZone={tz} />
        ) : (
          <Notice
            tone="danger"
            title={t('team.invite.error')}
            action={
              <Button
                size="sm"
                variant="secondary"
                loading={invite.isPending}
                onClick={async () => {
                  try {
                    setResult({ member: result.member, invite: await invite.mutateAsync(result.member.id), error: null });
                  } catch (error) {
                    setResult({ member: result.member, invite: null, error: errorMessage(error) });
                  }
                }}
              >
                {t('common.retry')}
              </Button>
            }
          >
            {result.error}
          </Notice>
        )}
      </Dialog>
    );
  }

  return (
    <Dialog
      open={open}
      onOpenChange={close}
      size="lg"
      title={editing ? t('team.edit.title') : t('team.new.title')}
      description={editing ? undefined : t('team.new.description')}
      footer={
        <>
          <Button variant="secondary" onClick={() => close(false)} disabled={busy}>
            {t('common.cancel')}
          </Button>
          <Button type="submit" form="staff-form" loading={busy}>
            {editing ? t('common.save') : t('team.new.submit')}
          </Button>
        </>
      }
    >
      <form id="staff-form" onSubmit={(e) => void submit(e)} noValidate className="flex flex-col gap-4 pt-2">
        {formError ? <Notice tone="danger">{formError}</Notice> : null}
        {editing && member.role !== form.role ? <Notice tone="warning">{t('team.edit.roleChange')}</Notice> : null}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Input
            className="sm:col-span-2"
            label={t('team.field.name')}
            autoComplete="off"
            autoFocus
            value={form.name}
            onChange={(e) => set('name', e.target.value)}
            error={errors.name}
            disabled={busy}
          />
          <Input
            label={t('team.field.email')}
            type="email"
            inputMode="email"
            autoCapitalize="none"
            spellCheck={false}
            autoComplete="off"
            value={form.email}
            onChange={(e) => set('email', e.target.value)}
            error={errors.email}
            disabled={busy}
          />
          <Input
            label={t('team.field.phone')}
            type="tel"
            inputMode="tel"
            optional
            placeholder={t('account.phonePlaceholder')}
            value={form.phone}
            onChange={(e) => set('phone', e.target.value)}
            error={errors.phone}
            disabled={busy}
          />
          <Select
            label={t('team.field.role')}
            hint={t(`team.roleHint.${form.role}`)}
            options={STAFF_ROLES.map((role) => ({ value: role, label: t(`role.${role}`) }))}
            value={form.role}
            onChange={(e) => set('role', e.target.value as StaffRole)}
            error={errors.role}
            disabled={busy}
          />
          <Input
            label={t('team.field.jobTitle')}
            optional
            placeholder={t('team.field.jobTitlePlaceholder')}
            value={form.jobTitle}
            onChange={(e) => set('jobTitle', e.target.value)}
            error={errors.jobTitle}
            disabled={busy}
          />
        </div>
        <div className="flex flex-col gap-4 rounded-input border border-border p-4">
          <Switch
            label={t('team.field.isProfessional')}
            description={t('team.field.isProfessionalHint')}
            checked={form.isProfessional}
            onCheckedChange={(checked) => {
              set('isProfessional', checked);
              if (checked && !form.color) set('color', defaultProColor);
            }}
            disabled={busy}
          />
          {form.isProfessional ? (
            <ColorInput
              label={t('team.field.color')}
              hint={t('team.field.colorHint')}
              value={form.color}
              onChange={(value) => set('color', value)}
              error={errors.color}
              disabled={busy}
              className="sm:max-w-xs"
            />
          ) : null}
        </div>
      </form>
    </Dialog>
  );
}
