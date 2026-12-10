import type { ResetTokenView } from '@jornada/shared';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck, LinkIcon } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link, useParams } from 'react-router';
import { api, endpoints, errorMessage, isApiError } from '@/core/api';
import { useT } from '@/core/i18n';
import { Button, EmptyState, Notice, PageSpinner, PasswordInput, buttonClasses } from '@/core/ui';
import { AuthHeading, validateNewPassword } from './shared';

/** `/redefinir-senha/:token` — sets a new password from the e-mailed link. */
export default function ResetPasswordPage() {
  const t = useT();
  const { token = '' } = useParams();

  const view = useQuery({
    queryKey: ['auth', 'reset', token],
    queryFn: () => api.get<ResetTokenView>(endpoints.auth.resetToken(token), { skipRefresh: true }),
    retry: false,
    staleTime: Number.POSITIVE_INFINITY,
    enabled: token.length >= 10,
  });

  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<{ password?: string; confirm?: string }>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  if (done) {
    return (
      <EmptyState
        icon={CircleCheck}
        title={t('auth.reset.success.title')}
        description={t('auth.reset.success.description')}
        action={
          <Link to="/entrar" className={buttonClasses({ variant: 'primary' })}>
            {t('auth.login.submit')}
          </Link>
        }
      />
    );
  }

  if (token.length >= 10 && view.isPending) return <PageSpinner />;

  if (token.length < 10 || view.isError || !view.data) {
    return (
      <EmptyState
        icon={LinkIcon}
        title={t('auth.reset.invalid.title')}
        description={t('auth.reset.invalid.description')}
        action={
          <Link to="/recuperar-senha" className={buttonClasses({ variant: 'secondary' })}>
            {t('auth.reset.requestNew')}
          </Link>
        }
      />
    );
  }

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const nextErrors = validateNewPassword(t, password, confirm);
    setErrors(nextErrors);
    setFormError(null);
    if (nextErrors.password || nextErrors.confirm) return;
    setSubmitting(true);
    try {
      await api.post(endpoints.auth.resetPassword, { token, password });
      setDone(true);
    } catch (error) {
      if (isApiError(error) && error.code === 'VALIDATION_ERROR') setErrors({ password: error.fieldErrors.password });
      setFormError(errorMessage(error, t('common.error.generic')));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <>
      <AuthHeading title={t('auth.reset.title')} description={t('auth.reset.description', { email: view.data.email })} />
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        {formError ? <Notice tone="danger">{formError}</Notice> : null}
        <input type="email" value={view.data.email} autoComplete="username" readOnly hidden />
        <PasswordInput
          label={t('auth.reset.password')}
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={errors.password}
          hint={t('auth.password.hint')}
          required
        />
        <PasswordInput
          label={t('auth.reset.confirm')}
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          error={errors.confirm}
          required
        />
        <Button type="submit" size="lg" fullWidth loading={submitting}>
          {t('auth.reset.submit')}
        </Button>
      </form>
    </>
  );
}
