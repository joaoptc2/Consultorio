import { type FormEvent, useState } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router';
import { errorMessage, isApiError } from '@/core/api';
import { homePathForRole, safeNextPath, useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { Button, Input, Notice, PasswordInput } from '@/core/ui';
import { AuthHeading, validateEmail } from './shared';

/** `/entrar` — login for patients and the clinic team (same tenant endpoint). */
export default function LoginPage() {
  const t = useT();
  const { status, role, login } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get('next');

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (status === 'authenticated' && role && !submitting) {
    return <Navigate to={safeNextPath(next, role)} replace />;
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const nextErrors = { email: validateEmail(t, email), password: password ? undefined : t('validation.required') };
    setErrors(nextErrors);
    setFormError(null);
    if (nextErrors.email || nextErrors.password) return;
    setSubmitting(true);
    try {
      const me = await login(email.trim(), password);
      navigate(next ? safeNextPath(next, me.user.role) : homePathForRole(me.user.role), { replace: true });
    } catch (error) {
      setSubmitting(false);
      if (isApiError(error) && error.code === 'VALIDATION_ERROR') {
        const fe = error.fieldErrors;
        setErrors({ email: fe.email, password: fe.password });
      }
      setFormError(errorMessage(error, t('common.error.generic')));
    }
  };

  return (
    <>
      <AuthHeading title={t('auth.login.title')} description={t('auth.login.subtitle')} />
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        {formError ? (
          <Notice tone="danger" className="animate-[jr-fade-in_150ms_ease-out]">
            {formError}
          </Notice>
        ) : null}
        <Input
          label={t('auth.login.email')}
          type="email"
          inputMode="email"
          autoComplete="username"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={t('auth.login.emailPlaceholder')}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          error={errors.email}
          required
        />
        <PasswordInput
          label={t('auth.login.password')}
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
          required
        />
        <div className="-mt-1 flex justify-end">
          <Link to="/recuperar-senha" className="text-sm font-semibold text-text underline-offset-4 hover:underline">
            {t('auth.login.forgot')}
          </Link>
        </div>
        <Button type="submit" size="lg" fullWidth loading={submitting}>
          {t('auth.login.submit')}
        </Button>
      </form>
      <p className="mt-8 text-center text-sm leading-relaxed text-text-muted">{t('auth.login.firstAccess')}</p>
    </>
  );
}
