/**
 * Return of the Google OAuth flow: the API redirects to `…?google=connected` or
 * `…?google=error&reason=<code>`. Shows the toast once, removes the params and reports it.
 */
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useT } from '@/core/i18n';
import { useToast } from '@/core/ui';
import { agendaKeys } from '../api';

export const GOOGLE_ERROR_REASONS = ['access_denied', 'exchange_failed', 'missing_scopes', 'no_refresh_token', 'forbidden', 'module_disabled', 'oauth_error'] as const;

export function googleErrorKey(reason: string | null): string {
  return (GOOGLE_ERROR_REASONS as readonly string[]).includes(reason ?? '') ? `agenda.google.error.${reason}` : 'agenda.google.error.oauth_error';
}

/** Returns `'connected' | 'error' | null` for the result just handled (stays set until remount). */
export function useGoogleCallbackNotice(): 'connected' | 'error' | null {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const handled = useRef(false);
  const [result, setResult] = useState<'connected' | 'error' | null>(null);
  const google = params.get('google');

  useEffect(() => {
    if (handled.current || (google !== 'connected' && google !== 'error')) return;
    handled.current = true;
    if (google === 'connected') {
      toast.success(t('agenda.google.connected'), t('agenda.google.connectedDetail'));
      void qc.invalidateQueries({ queryKey: agendaKeys.google });
      void qc.invalidateQueries({ queryKey: agendaKeys.professionals });
    } else {
      toast.error(t('agenda.google.error.title'), t(googleErrorKey(params.get('reason'))));
    }
    setResult(google);
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete('google');
        next.delete('reason');
        return next;
      },
      { replace: true },
    );
  }, [google, params, qc, setParams, t, toast]);

  return result;
}
