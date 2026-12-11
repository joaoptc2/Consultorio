import type { InviteView, MeResponse, ModuleKey } from '@jornada/shared';
import { useQuery } from '@tanstack/react-query';
import { LinkIcon } from 'lucide-react';
import { type FormEvent, useCallback, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { api, endpoints, errorMessage, isApiError } from '@/core/api';
import { homePathForRole, useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { Slot } from '@/core/modules';
import { firstName, formatDateTime } from '@/core/lib/format';
import { useTimezone } from '@/core/tenant';
import { Button, Checkbox, EmptyState, Input, Notice, PageSpinner, PasswordInput, buttonClasses } from '@/core/ui';
import { AuthHeading, validateNewPassword } from './shared';

/** `/convite/:token` — invited patient/staff creates the password (patients accept LGPD terms). */
export default function InvitePage() {
  const t = useT();
  const tz = useTimezone();
  const { token = '' } = useParams();
  const navigate = useNavigate();
  const { setSession } = useAuth();

  const invite = useQuery({
    queryKey: ['auth', 'invite', token],
    queryFn: () => api.get<InviteView>(endpoints.auth.invite(token), { skipRefresh: true }),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    enabled: token.length >= 10,
  });

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [terms, setTerms] = useState(false);
  const [errors, setErrors] = useState<{ password?: string; confirm?: string; terms?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Optional module fields (slot `auth.invite.fields`, e.g. WhatsApp opt-in), by module key.
  const [extensions, setExtensions] = useState<Record<string, unknown>>({});
  const setExtension = useCallback((moduleKey: ModuleKey, value: unknown) => {
    setExtensions((current) => {
      const next = { ...current };
      if (value === undefined) delete next[moduleKey];
      else next[moduleKey] = value;
      return next;
    });
  }, []);

  if (token.length >= 10 && invite.isPending) return <PageSpinner />;

  if (token.length < 10 || invite.isError || !invite.data) {
    const expired = isApiError(invite.error) && (invite.error.code === 'INVITE_EXPIRED' || invite.error.code === 'INVITE_ACCOUNT_ACTIVE');
    return (
      <EmptyState
        icon={LinkIcon}
        title={t('auth.invite.invalid.title')}
        description={expired ? errorMessage(invite.error) : t('auth.invite.invalid.description')}
        action={
          <Link to="/entrar" className={buttonClasses({ variant: 'secondary' })}>
            {t('auth.invite.goToLogin')}
          </Link>
        }
      />
    );
  }

  const view = invite.data;
  const isPatient = view.role === 'patient';

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const nextErrors: typeof errors = validateNewPassword(t, password, confirm);
    if (view.requiresConsent && !terms) nextErrors.terms = t('validation.terms');
    setErrors(nextErrors);
    setFormError(null);
    if (Object.values(nextErrors).some(Boolean)) return;
    setSubmitting(true);
    try {
      const me = await api.post<MeResponse>(endpoints.auth.acceptInvite(token), {
        password,
        // The versions shown on this page: a newer one published meanwhile answers 409.
        ...(view.requiresConsent ? { acceptTerms: true, documents: view.documents } : {}),
        ...(Object.keys(extensions).length > 0 ? { extensions } : {}),
      });
      setSession(me);
      navigate(homePathForRole(me.user.role), { replace: true });
    } catch (error) {
      setSubmitting(false);
      if (isApiError(error) && error.code === 'VALIDATION_ERROR') {
        const fe = error.fieldErrors;
        setErrors({ password: fe.password, terms: fe.acceptTerms });
      }
      if (isApiError(error) && error.code === 'LEGAL_VERSION_CHANGED') {
        setTerms(false);
        await invite.refetch();
        setFormError(t('auth.invite.versionChanged'));
        return;
      }
      setFormError(errorMessage(error, t('common.error.generic')));
    }
  };

  return (
    <>
      <AuthHeading
        eyebrow={t('auth.invite.greeting', { firstName: firstName(view.name) })}
        title={t('auth.invite.title')}
        description={t(isPatient ? 'auth.invite.patientDescription' : 'auth.invite.staffDescription', { clinic: view.tenantName })}
      />
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        {formError ? <Notice tone="danger">{formError}</Notice> : null}
        <Input label={t('auth.invite.email')} value={view.email} readOnly disabled autoComplete="username" />
        <PasswordInput
          label={t('auth.invite.password')}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
          hint={t('auth.password.hint')}
          required
        />
        <PasswordInput
          label={t('auth.invite.confirm')}
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          error={errors.confirm}
          required
        />
        {view.requiresConsent ? (
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
            <Link to="/termos" target="_blank" rel="noopener" className="font-semibold text-primary underline underline-offset-4">
              {t('auth.invite.readTerms')}
            </Link>
            <Link to="/privacidade" target="_blank" rel="noopener" className="font-semibold text-primary underline underline-offset-4">
              {t('auth.invite.readPrivacy')}
            </Link>
          </p>
        ) : null}
        {view.requiresConsent ? (
          <Checkbox
            checked={terms}
            onChange={(e) => setTerms(e.target.checked)}
            label={t('auth.invite.terms')}
            error={errors.terms}
            size="lg"
          />
        ) : null}
        <Slot
          name="auth.invite.fields"
          props={{ role: view.role, phoneE164: view.phoneE164 ?? null, values: extensions, setValue: setExtension, disabled: submitting }}
        />
        <Button type="submit" size="lg" fullWidth loading={submitting}>
          {t('auth.invite.submit')}
        </Button>
        <p className="text-center text-xs text-text-muted">{t('auth.invite.expires', { date: formatDateTime(view.expiresAt, tz) })}</p>
      </form>
    </>
  );
}
