import type { ReactNode } from 'react';
import { useState } from 'react';
import { Link } from 'react-router';
import { errorMessage, isApiError } from '@/core/api';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { AuthLayout } from '@/core/layouts/AuthLayout';
import { Button, Checkbox, Notice } from '@/core/ui';
import { legalPath, useAcceptConsents, useMyConsents } from './api';

/**
 * Patient area guard (LGPD): when the clinic published a new version of the terms/privacy policy,
 * or the patient revoked an acceptance, the app asks for the current version before continuing.
 * While the state loads (or if it cannot be loaded) the app is shown normally.
 */
export function ConsentGate({ children }: { children: ReactNode }) {
  const t = useT();
  const { logout } = useAuth();
  const state = useMyConsents();
  const accept = useAcceptConsents();
  const [checked, setChecked] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const pending = state.data?.pending ?? [];
  if (pending.length === 0) return <>{children}</>;
  const docs = state.data!.documents.filter((d) => pending.includes(d.kind));

  const onAccept = async () => {
    if (!checked) {
      setError(t('validation.terms'));
      return;
    }
    setError(null);
    try {
      await accept.mutateAsync({ documents: docs.map((d) => ({ kind: d.kind, version: d.version })) });
    } catch (err) {
      if (isApiError(err) && err.code === 'LEGAL_VERSION_CHANGED') {
        setChecked(false);
        await state.refetch();
      }
      setError(errorMessage(err));
    }
  };

  return (
    <AuthLayout>
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-2">
          <p className="eyebrow text-text-muted">{t('consent.gate.eyebrow')}</p>
          <h1 className="text-2xl font-bold">{t('consent.gate.title')}</h1>
          <p className="text-text-muted">{t('consent.gate.description')}</p>
        </div>
        <ul className="flex flex-col gap-2">
          {docs.map((d) => (
            <li key={d.kind}>
              <Link to={legalPath(d.kind)} className="font-semibold text-primary underline underline-offset-4">
                {t(d.kind === 'terms' ? 'legal.terms' : 'legal.privacy')}
              </Link>
              <span className="text-sm text-text-muted"> · v{d.version}</span>
            </li>
          ))}
        </ul>
        {error ? <Notice tone="danger">{error}</Notice> : null}
        <Checkbox checked={checked} onChange={(e) => setChecked(e.target.checked)} label={t('consent.gate.accept')} size="lg" />
        <Button size="lg" fullWidth loading={accept.isPending} onClick={() => void onAccept()}>
          {t('consent.gate.submit')}
        </Button>
        <Button variant="ghost" fullWidth onClick={() => void logout()}>
          {t('consent.gate.logout')}
        </Button>
      </div>
    </AuthLayout>
  );
}
