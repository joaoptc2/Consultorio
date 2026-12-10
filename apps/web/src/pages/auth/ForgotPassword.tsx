import { MailCheck } from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { Link } from 'react-router';
import { api, endpoints, errorMessage } from '@/core/api';
import { useT } from '@/core/i18n';
import { Button, EmptyState, Input, Notice, buttonClasses } from '@/core/ui';
import { AuthHeading, validateEmail } from './shared';

/** `/recuperar-senha` — asks for a reset link (same answer whether or not the e-mail exists). */
export default function ForgotPasswordPage() {
  const t = useT();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);

  const onSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const err = validateEmail(t, email);
    setError(err);
    setFormError(null);
    if (err) return;
    setSubmitting(true);
    try {
      await api.post(endpoints.auth.forgotPassword, { email: email.trim() });
      setSentTo(email.trim());
    } catch (e) {
      setFormError(errorMessage(e, t('common.error.generic')));
    } finally {
      setSubmitting(false);
    }
  };

  if (sentTo) {
    return (
      <EmptyState
        icon={MailCheck}
        title={t('auth.forgot.sent.title')}
        description={t('auth.forgot.sent.description', { email: sentTo })}
        action={
          <Link to="/entrar" className={buttonClasses({ variant: 'secondary' })}>
            {t('auth.forgot.backToLogin')}
          </Link>
        }
      />
    );
  }

  return (
    <>
      <AuthHeading title={t('auth.forgot.title')} description={t('auth.forgot.description')} />
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        {formError ? <Notice tone="danger">{formError}</Notice> : null}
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
          error={error}
          required
        />
        <Button type="submit" size="lg" fullWidth loading={submitting}>
          {t('auth.forgot.submit')}
        </Button>
        <Link to="/entrar" className="text-center text-sm font-semibold text-text underline-offset-4 hover:underline">
          {t('auth.forgot.backToLogin')}
        </Link>
      </form>
    </>
  );
}
