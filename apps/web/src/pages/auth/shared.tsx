import type { ReactNode } from 'react';
import type { Translate } from '@/core/i18n';

/** Title block of the auth pages. */
export function AuthHeading({ title, description, eyebrow }: { title: ReactNode; description?: ReactNode; eyebrow?: ReactNode }) {
  return (
    <div className="mb-8">
      {eyebrow ? <p className="mb-2 text-[0.9375rem] text-text-muted">{eyebrow}</p> : null}
      <h1 className="font-heading text-[1.875rem] font-bold leading-[1.15] tracking-[-0.01em]">{title}</h1>
      {description ? <p className="mt-3 text-[0.9375rem] leading-relaxed text-text-muted">{description}</p> : null}
    </div>
  );
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmail(t: Translate, value: string): string | undefined {
  if (!value.trim()) return t('validation.required');
  if (!EMAIL_RE.test(value.trim())) return t('validation.email');
  return undefined;
}

export function validateNewPassword(t: Translate, password: string, confirm: string): { password?: string; confirm?: string } {
  const errors: { password?: string; confirm?: string } = {};
  if (password.length < 8) errors.password = t('validation.passwordMin');
  if (!confirm) errors.confirm = t('validation.required');
  else if (password !== confirm) errors.confirm = t('validation.passwordMismatch');
  return errors;
}
