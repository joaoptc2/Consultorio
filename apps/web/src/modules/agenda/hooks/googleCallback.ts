/**
 * Return of the Google OAuth flow. The API callback sends the browser back with
 * `…?google=finish&code&state` (the page then posts them with its own session, so only the browser
 * that started the flow can finish it), or with `…?google=error&reason=<code>` when Google or the
 * callback already failed. Shows the toast once, removes the params and reports the result.
 */
import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { useT } from '@/core/i18n';
import { useToast } from '@/core/ui';
import { errorMessage } from '@/core/api';
import { agendaKeys } from '../api';
import { useGoogleFinish } from './queries';

export const GOOGLE_ERROR_REASONS = [
  'access_denied',
  'exchange_failed',
  'missing_scopes',
  'no_refresh_token',
  'forbidden',
  'module_disabled',
  'oauth_error',
  'session_mismatch',
  'expired',
] as const;

export function googleErrorKey(reason: string | null): string {
  return (GOOGLE_ERROR_REASONS as readonly string[]).includes(reason ?? '') ? `agenda.google.error.${reason}` : 'agenda.google.error.oauth_error';
}

/** Returns `'connected' | 'error' | null` for the result just handled (stays set until remount). */
export function useGoogleCallbackNotice(): 'connected' | 'error' | null {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const finish = useGoogleFinish();
  const [params, setParams] = useSearchParams();
  const handled = useRef(false);
  const [result, setResult] = useState<'connected' | 'error' | null>(null);
  const google = params.get('google');

  useEffect(() => {
    if (handled.current || (google !== 'connected' && google !== 'error' && google !== 'finish')) return;
    handled.current = true;
    const code = params.get('code');
    const state = params.get('state');
    const reason = params.get('reason');
    // The code never stays in the address bar / history.
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        for (const key of ['google', 'reason', 'code', 'state']) next.delete(key);
        return next;
      },
      { replace: true },
    );
    const show = (outcome: 'connected' | 'error', why: string | null, detail?: string) => {
      if (outcome === 'connected') {
        toast.success(t('agenda.google.connected'), t('agenda.google.connectedDetail'));
        void qc.invalidateQueries({ queryKey: agendaKeys.google });
        void qc.invalidateQueries({ queryKey: agendaKeys.professionals });
      } else {
        toast.error(t('agenda.google.error.title'), detail ?? t(googleErrorKey(why)));
      }
      setResult(outcome);
    };
    if (google !== 'finish') {
      show(google, reason);
      return;
    }
    if (!code || !state) {
      show('error', 'oauth_error');
      return;
    }
    finish.mutate(
      { code, state },
      {
        onSuccess: (res) => show(res.result, res.reason),
        onError: (error) => show('error', null, errorMessage(error)),
      },
    );
  }, [finish, google, params, qc, setParams, t, toast]);

  return result;
}
