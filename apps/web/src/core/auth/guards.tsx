import type { Permission } from '@jornada/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ShieldAlert, WifiOff } from 'lucide-react';
import { type ReactNode, useEffect, useRef } from 'react';
import { Navigate, useLocation } from 'react-router';
import { coreQueryKeys } from '../api/queryClient';
import { useT } from '../i18n/I18nProvider';
import { useIsOnline } from '../pwa/offline';
import { EmptyState, ErrorState, PageSpinner } from '../ui/feedback';
import { useAuth } from './AuthProvider';
import { usePlatformAuth } from './PlatformAuthProvider';
import { LOGIN_PATH, PATIENT_HOME, PLATFORM_LOGIN_PATH, STAFF_HOME } from './roles';

function FullPageSpinner() {
  return <PageSpinner className="min-h-dvh" />;
}

/**
 * Session could not be verified (offline / server down): retry instead of a misleading login page.
 * Opening the installed app offline lands here (the SW serves the shell; `/api` is never cached),
 * so it says the device is offline and retries by itself when the connection comes back.
 */
function SessionCheckFailed({ onRetry }: { onRetry: () => void }) {
  const t = useT();
  const online = useIsOnline();
  const retryRef = useRef(onRetry);
  retryRef.current = onRetry;
  useEffect(() => {
    const retry = () => retryRef.current();
    window.addEventListener('online', retry);
    return () => window.removeEventListener('online', retry);
  }, []);
  return (
    <div className="flex min-h-dvh items-center justify-center bg-bg px-6">
      <ErrorState
        icon={online ? undefined : WifiOff}
        title={t('boot.error.title')}
        description={t(online ? 'common.error.network' : 'boot.offline.description')}
        onRetry={onRetry}
      />
    </div>
  );
}

function useLoginRedirect(base: string): string {
  const location = useLocation();
  const next = `${location.pathname}${location.search}`;
  return next && next !== '/' ? `${base}?next=${encodeURIComponent(next)}` : base;
}

/** Any authenticated tenant user. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { status, refetch } = useAuth();
  const loginTo = useLoginRedirect(LOGIN_PATH);
  if (status === 'loading') return <FullPageSpinner />;
  if (status === 'error') return <SessionCheckFailed onRetry={() => void refetch()} />;
  if (status === 'anonymous') return <Navigate to={loginTo} replace />;
  return <>{children}</>;
}

/** Core pages that exist in both areas: a team member opening the patient path lands on the team one. */
const STAFF_EQUIVALENT: Record<string, string> = { '/notificacoes': `${STAFF_HOME}/notificacoes` };

/** Patient area ("/"): team members are sent to "/painel" (or the team version of the page). */
export function RequirePatient({ children }: { children: ReactNode }) {
  const { status, isStaff, refetch } = useAuth();
  const location = useLocation();
  const loginTo = useLoginRedirect(LOGIN_PATH);
  if (status === 'loading') return <FullPageSpinner />;
  if (status === 'error') return <SessionCheckFailed onRetry={() => void refetch()} />;
  if (status === 'anonymous') return <Navigate to={loginTo} replace />;
  if (isStaff) return <Navigate to={STAFF_EQUIVALENT[location.pathname] ?? STAFF_HOME} replace />;
  return <>{children}</>;
}

/** Team area ("/painel"): patients are sent to "/". */
export function RequireStaff({ children }: { children: ReactNode }) {
  const { status, isPatient, refetch } = useAuth();
  const loginTo = useLoginRedirect(LOGIN_PATH);
  if (status === 'loading') return <FullPageSpinner />;
  if (status === 'error') return <SessionCheckFailed onRetry={() => void refetch()} />;
  if (status === 'anonymous') return <Navigate to={loginTo} replace />;
  if (isPatient) return <Navigate to={PATIENT_HOME} replace />;
  return <>{children}</>;
}

/** Renders a "not allowed" state when the user lacks a permission (use inside RequireStaff). */
export function RequirePermission({ permission, children }: { permission: Permission; children: ReactNode }) {
  const { can } = useAuth();
  const t = useT();
  if (!can(permission)) {
    return <EmptyState icon={ShieldAlert} title={t('forbidden.title')} description={t('forbidden.description')} />;
  }
  return <>{children}</>;
}

/** Platform area ("/plataforma"): requires a platform admin session. */
export function RequirePlatformAdmin({ children }: { children: ReactNode }) {
  const { status } = usePlatformAuth();
  const queryClient = useQueryClient();
  const loginTo = useLoginRedirect(PLATFORM_LOGIN_PATH);
  if (status === 'loading') return <FullPageSpinner />;
  if (status === 'error') {
    return <SessionCheckFailed onRetry={() => void queryClient.invalidateQueries({ queryKey: coreQueryKeys.platformMe })} />;
  }
  if (status === 'anonymous') return <Navigate to={loginTo} replace />;
  return <>{children}</>;
}
