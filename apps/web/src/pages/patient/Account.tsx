import type { MeResponse } from '@jornada/shared';
import { Download, KeyRound, LogOut, ShieldCheck, Smartphone } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { useNavigate } from 'react-router';
import { api, endpoints, errorMessage, isApiError } from '@/core/api';
import { useAuth, useCurrentUser } from '@/core/auth';
import { useT } from '@/core/i18n';
import { Slot } from '@/core/modules';
import { formatPhone } from '@/core/lib/format';
import { PushRow, useInstallFlow } from '@/core/pwa';
import { Avatar, Button, Card, Input, Notice, PageHeader, PasswordInput, SectionLabel, SettingsRow, Sheet, useToast } from '@/core/ui';

function ProfileForm() {
  const t = useT();
  const toast = useToast();
  const user = useCurrentUser();
  const { setSession } = useAuth();
  const [name, setName] = useState(user.name);
  const [phone, setPhone] = useState(formatPhone(user.phone));
  const [errors, setErrors] = useState<{ name?: string; phone?: string }>({});
  const [saving, setSaving] = useState(false);
  const dirty = name.trim() !== user.name || phone.replace(/\D/g, '') !== (user.phone ?? '').replace(/\D/g, '');

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const nextErrors: typeof errors = {};
    if (name.trim().length < 2) nextErrors.name = t('validation.required');
    const digits = phone.replace(/\D/g, '');
    if (digits.length > 0 && (digits.length < 10 || digits.length > 15)) nextErrors.phone = t('validation.phone');
    setErrors(nextErrors);
    if (nextErrors.name || nextErrors.phone) return;
    setSaving(true);
    try {
      const me = await api.patch<MeResponse>(endpoints.me.profile, { name: name.trim(), phone: digits ? phone : null });
      setSession(me);
      setPhone(formatPhone(me.user.phone));
      toast.success(t('account.profileSaved'));
    } catch (error) {
      if (isApiError(error) && error.code === 'VALIDATION_ERROR') setErrors(error.fieldErrors);
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4">
      <Input label={t('account.name')} value={name} onChange={(e) => setName(e.target.value)} error={errors.name} autoComplete="name" required />
      <Input label={t('account.email')} value={user.email} readOnly disabled hint={t('account.emailHint')} />
      <Input
        label={t('account.phone')}
        type="tel"
        inputMode="tel"
        autoComplete="tel"
        placeholder={t('account.phonePlaceholder')}
        value={phone}
        onChange={(e) => setPhone(e.target.value)}
        error={errors.phone}
      />
      <Button type="submit" loading={saving} disabled={!dirty} className="self-start">
        {t('account.saveProfile')}
      </Button>
    </form>
  );
}

function ChangePasswordSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const t = useT();
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ current?: string; next?: string; confirm?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const reset = () => {
    setCurrent('');
    setNext('');
    setConfirm('');
    setErrors({});
    setFormError(null);
  };

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const nextErrors: typeof errors = {};
    if (!current) nextErrors.current = t('validation.required');
    if (next.length < 8) nextErrors.next = t('validation.passwordMin');
    if (next !== confirm) nextErrors.confirm = t('validation.passwordMismatch');
    setErrors(nextErrors);
    setFormError(null);
    if (Object.values(nextErrors).some(Boolean)) return;
    setSaving(true);
    try {
      await api.post(endpoints.me.password, { currentPassword: current, newPassword: next });
      toast.success(t('account.passwordChanged'));
      reset();
      onOpenChange(false);
    } catch (error) {
      if (isApiError(error) && error.code === 'INVALID_PASSWORD') setErrors({ current: error.message });
      else setFormError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        if (!o) reset();
        onOpenChange(o);
      }}
      title={t('account.changePassword')}
      description={t('account.changePasswordDescription')}
    >
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-4 pt-2">
        {formError ? <Notice tone="danger">{formError}</Notice> : null}
        <PasswordInput label={t('account.currentPassword')} autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} error={errors.current} />
        <PasswordInput
          label={t('account.newPassword')}
          autoComplete="new-password"
          value={next}
          onChange={(e) => setNext(e.target.value)}
          error={errors.next}
          hint={t('auth.password.hint')}
        />
        <PasswordInput label={t('account.confirmPassword')} autoComplete="new-password" value={confirm} onChange={(e) => setConfirm(e.target.value)} error={errors.confirm} />
        <Button type="submit" size="lg" fullWidth loading={saving} className="mt-2">
          {t('common.save')}
        </Button>
      </form>
    </Sheet>
  );
}

function InstallRow() {
  const t = useT();
  const { install, start, sheet } = useInstallFlow();
  if (install.isInstalled) {
    return <SettingsRow icon={Smartphone} title={t('account.installed')} />;
  }
  return (
    <>
      <SettingsRow icon={Download} title={t('account.install')} description={t('account.installDescription')} onClick={() => void start()} />
      {sheet}
    </>
  );
}

/** `/conta` — profile, password, notifications on this device, install, logout, app version. */
export default function AccountPage() {
  const t = useT();
  const user = useCurrentUser();
  const { logout } = useAuth();
  const navigate = useNavigate();
  const [passwordOpen, setPasswordOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  return (
    <div className="flex flex-col gap-7">
      <PageHeader backTo="/" eyebrow={t('account.eyebrow')} title={t('account.title')} />

      <div className="flex items-center gap-4">
        <Avatar name={user.name} src={user.avatarUrl} size="lg" tone="primary" decorative />
        <div className="min-w-0">
          <p className="truncate text-lg font-bold">{user.name}</p>
          <p className="truncate text-sm text-text-muted">{user.email}</p>
        </div>
      </div>

      <section aria-labelledby="conta-dados" className="flex flex-col gap-3">
        <SectionLabel as="h2">
          <span id="conta-dados">{t('account.profile')}</span>
        </SectionLabel>
        <Card padding="md">
          <ProfileForm />
        </Card>
      </section>

      <section aria-labelledby="conta-app" className="flex flex-col gap-3">
        <SectionLabel as="h2">
          <span id="conta-app">{t('account.app')}</span>
        </SectionLabel>
        <Card padding="none" className="divide-y divide-border overflow-hidden">
          <PushRow />
          <InstallRow />
        </Card>
      </section>

      <Slot name="account.sections" props={{ userId: user.id, role: user.role }} />

      <section aria-labelledby="conta-seguranca" className="flex flex-col gap-3">
        <SectionLabel as="h2">
          <span id="conta-seguranca">{t('account.security')}</span>
        </SectionLabel>
        <Card padding="none" className="overflow-hidden">
          <SettingsRow icon={KeyRound} title={t('account.changePassword')} onClick={() => setPasswordOpen(true)} />
        </Card>
      </section>

      {user.role === 'patient' ? (
        <section aria-labelledby="conta-privacidade" className="flex flex-col gap-3">
          <SectionLabel as="h2">
            <span id="conta-privacidade">{t('account.privacy')}</span>
          </SectionLabel>
          <Card padding="none" className="overflow-hidden">
            <SettingsRow
              icon={ShieldCheck}
              title={t('account.privacy.open')}
              description={t('account.privacy.openDescription')}
              onClick={() => navigate('/conta/privacidade')}
            />
          </Card>
        </section>
      ) : null}

      <Button
        variant="secondary"
        size="lg"
        fullWidth
        leftIcon={LogOut}
        loading={loggingOut}
        onClick={async () => {
          setLoggingOut(true);
          await logout();
        }}
      >
        {t('account.logout')}
      </Button>

      <p className="text-center text-xs text-text-muted">{t('account.version', { version: __APP_VERSION__ })}</p>

      <ChangePasswordSheet open={passwordOpen} onOpenChange={setPasswordOpen} />
    </div>
  );
}
