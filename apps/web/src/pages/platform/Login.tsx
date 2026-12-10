import { type FormEvent, useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { errorMessage } from '@/core/api';
import { safePlatformNext, usePlatformAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { Button, Input, Notice, PasswordInput } from '@/core/ui';
import { AuthHeading, validateEmail } from '../auth/shared';

/** `/plataforma/entrar` — platform operator login (neutral chrome, no tenant branding). */
export default function PlatformLoginPage() {
  const t = useT();
  const { status, login } = usePlatformAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = safePlatformNext(params.get('next'));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  if (status === 'authenticated' && !submitting) return <Navigate to={next} replace />;

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const nextErrors = { email: validateEmail(t, email), password: password ? undefined : t('validation.required') };
    setErrors(nextErrors);
    setFormError(null);
    if (nextErrors.email || nextErrors.password) return;
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      navigate(next, { replace: true });
    } catch (error) {
      setSubmitting(false);
      setFormError(errorMessage(error, t('common.error.generic')));
    }
  };

  return (
    <div className="flex min-h-dvh flex-col bg-bg">
      <header className="mx-auto flex w-full max-w-[440px] items-baseline gap-2 px-6 pt-[calc(env(safe-area-inset-top)+2.25rem)]">
        <span className="text-base font-bold tracking-tight">{t('platform.title')}</span>
        <span className="text-sm text-text-muted">{t('platform.subtitle')}</span>
      </header>
      <main id="conteudo" className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center px-6 py-10">
        <AuthHeading title={t('platform.login.title')} description={t('platform.login.subtitle')} />
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
          {formError ? <Notice tone="danger">{formError}</Notice> : null}
          <Input
            label={t('auth.login.email')}
            type="email"
            inputMode="email"
            autoComplete="username"
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            error={errors.email}
          />
          <PasswordInput
            label={t('auth.login.password')}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            error={errors.password}
          />
          <Button type="submit" size="lg" fullWidth loading={submitting}>
            {t('auth.login.submit')}
          </Button>
        </form>
      </main>
    </div>
  );
}
