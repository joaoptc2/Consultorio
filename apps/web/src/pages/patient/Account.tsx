import type { MeResponse } from '@jornada/shared';
import { Bell, BellRing, ChevronRight, Download, KeyRound, LogOut, Smartphone } from 'lucide-react';
import { type FormEvent, type ReactNode, useState } from 'react';
import { api, endpoints, errorMessage, isApiError } from '@/core/api';
import { useAuth, useCurrentUser } from '@/core/auth';
import { type Translate, useT } from '@/core/i18n';
import { formatPhone } from '@/core/lib/format';
import { type PushApi, useInstallFlow, usePush } from '@/core/pwa';
import { Avatar, Button, Card, Input, Notice, PageHeader, PasswordInput, SectionLabel, Sheet, useToast } from '@/core/ui';

function Row({
  icon: Icon,
  title,
  description,
  action,
  onClick,
}: {
  icon: typeof Bell;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  onClick?: () => void;
}) {
  const content = (
    <>
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface-muted text-text">
        <Icon className="size-5" strokeWidth={1.75} aria-hidden="true" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[0.9375rem] font-semibold leading-snug">{title}</span>
        {description ? <span className="mt-0.5 block text-[0.8125rem] leading-snug text-text-muted">{description}</span> : null}
      </span>
      {action ?? (onClick ? <ChevronRight className="size-5 shrink-0 text-text-muted" aria-hidden="true" /> : null)}
    </>
  );
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className="flex w-full items-center gap-3.5 px-5 py-4 text-left transition-colors hover:bg-surface-muted/60">
        {content}
      </button>
    );
  }
  return <div className="flex items-center gap-3.5 px-5 py-4">{content}</div>;
}

function pushDescription(t: Translate, push: PushApi): string {
  if (push.subscribed) return t('push.enabledDescription');
  switch (push.state) {
    case 'unsupported':
      return t('push.unsupported');
    case 'ios-needs-install':
    case 'ios-too-old':
      return t('push.iosInstall');
    case 'unavailable':
      return t('push.unavailable');
    case 'not-configured':
      return t('push.notConfigured');
    case 'denied':
      return t('push.denied');
    default:
      return t('push.description');
  }
}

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

function PushRow() {
  const t = useT();
  const toast = useToast();
  const push = usePush();
  const onEnable = async () => {
    try {
      await push.subscribe();
    } catch (error) {
      toast.error(t('push.error'), isApiError(error) ? error.message : undefined);
    }
  };
  const action = push.subscribed ? (
    <Button
      variant="ghost"
      size="sm"
      loading={push.busy}
      onClick={async () => {
        await push.unsubscribe();
        toast.toast({ title: t('push.deactivated') });
      }}
    >
      {t('push.disable')}
    </Button>
  ) : push.canSubscribe ? (
    <Button
      size="sm"
      loading={push.busy}
      onClick={async () => {
        await onEnable();
      }}
    >
      {t('push.enable')}
    </Button>
  ) : null;
  return (
    <Row
      icon={push.subscribed ? BellRing : Bell}
      title={push.subscribed ? t('push.enabled') : t('account.notifications')}
      description={pushDescription(t, push)}
      action={action}
    />
  );
}

function InstallRow() {
  const t = useT();
  const { install, start, sheet } = useInstallFlow();
  if (install.isInstalled) {
    return <Row icon={Smartphone} title={t('account.installed')} />;
  }
  return (
    <>
      <Row icon={Download} title={t('account.install')} description={t('account.installDescription')} onClick={() => void start()} />
      {sheet}
    </>
  );
}

/** `/conta` — profile, password, notifications on this device, install, logout, app version. */
export default function AccountPage() {
  const t = useT();
  const user = useCurrentUser();
  const { logout } = useAuth();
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

      <section aria-labelledby="conta-seguranca" className="flex flex-col gap-3">
        <SectionLabel as="h2">
          <span id="conta-seguranca">{t('account.security')}</span>
        </SectionLabel>
        <Card padding="none" className="overflow-hidden">
          <Row icon={KeyRound} title={t('account.changePassword')} onClick={() => setPasswordOpen(true)} />
        </Card>
      </section>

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
