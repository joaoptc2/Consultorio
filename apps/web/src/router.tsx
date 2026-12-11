import { Suspense, lazy } from 'react';
import { Navigate, Outlet, type RouteObject, ScrollRestoration, createBrowserRouter, isRouteErrorResponse, useRouteError } from 'react-router';
import {
  AuthProvider,
  PLATFORM_HOME,
  PlatformAuthProvider,
  RequirePatient,
  RequirePermission,
  RequirePlatformAdmin,
  RequireStaff,
} from './core/auth';
import { useT } from './core/i18n';
import { AuthLayout, PatientLayout, PlatformLayout, StaffLayout } from './core/layouts';
import { ConsentGate } from './core/privacy';
import { type WebModuleDefinition, collectPatientRoutes, collectSettings, collectStaffRoutes } from './core/modules';
import { PwaManager } from './core/pwa';
import { RealtimeBridge } from './core/realtime';
import { ErrorState, PageSpinner } from './core/ui';
import ForgotPasswordPage from './pages/auth/ForgotPassword';
import InvitePage from './pages/auth/Invite';
import LoginPage from './pages/auth/Login';
import ResetPasswordPage from './pages/auth/ResetPassword';
import NotFoundPage from './pages/NotFound';
import LegalDocumentPage from './pages/legal/LegalDocumentPage';
import AccountPage from './pages/patient/Account';
import HomePage from './pages/patient/Home';
import NotificationsPage from './pages/patient/Notifications';
import PrivacyPage from './pages/patient/Privacy';

// Team and platform areas are code-split (the patient app is the mobile entry point).
const DashboardPage = lazy(() => import('./pages/staff/Dashboard'));
const PatientsPage = lazy(() => import('./pages/staff/Patients'));
const PatientDetailPage = lazy(() => import('./pages/staff/PatientDetail'));
const TeamPage = lazy(() => import('./pages/staff/Team'));
const StaffNotificationsPage = lazy(() => import('./pages/staff/Notifications'));
const SettingsLayout = lazy(() => import('./pages/staff/settings/Settings').then((m) => ({ default: m.SettingsLayout })));
const SettingsEntryPage = lazy(() => import('./pages/staff/settings/Settings').then((m) => ({ default: m.SettingsEntryPage })));
const ClinicSettingsPage = lazy(() => import('./pages/staff/settings/ClinicSettings'));
const AuditLogPage = lazy(() => import('./pages/staff/settings/AuditLog'));
const PrivacySettingsPage = lazy(() => import('./pages/staff/settings/PrivacySettings'));
const ModulesSettingsPage = lazy(() => import('./pages/staff/settings/ModulesSettings'));
const PlatformLoginPage = lazy(() => import('./pages/platform/Login'));
const TenantsPage = lazy(() => import('./pages/platform/Tenants'));
const TenantDetailPage = lazy(() => import('./pages/platform/TenantDetail'));
const PlatformAdminsPage = lazy(() => import('./pages/platform/Admins'));

/** Root element: session, realtime, PWA lifecycle and scroll restoration (inside the router). */
function RootShell() {
  return (
    <AuthProvider>
      <RealtimeBridge />
      <PwaManager />
      <ScrollRestoration />
      <Suspense fallback={<PageSpinner className="min-h-dvh" />}>
        <Outlet />
      </Suspense>
    </AuthProvider>
  );
}

/** Route error boundary (render errors, failed lazy chunks after a deploy…). */
function RouteError() {
  const t = useT();
  const error = useRouteError();
  if (isRouteErrorResponse(error) && error.status === 404) return <NotFoundPage />;
  return (
    <main className="flex min-h-dvh items-center justify-center bg-bg px-6">
      <ErrorState description={t('boot.error.description')} onRetry={() => window.location.reload()} />
    </main>
  );
}

function platformRoutes(): RouteObject {
  return {
    path: 'plataforma',
    element: (
      <PlatformAuthProvider>
        <Outlet />
      </PlatformAuthProvider>
    ),
    children: [
      { path: 'entrar', element: <PlatformLoginPage /> },
      {
        element: (
          <RequirePlatformAdmin>
            <PlatformLayout />
          </RequirePlatformAdmin>
        ),
        children: [
          { index: true, element: <TenantsPage /> },
          { path: 'clinicas/:id/*', element: <TenantDetailPage /> },
          { path: 'admins', element: <PlatformAdminsPage /> },
        ],
      },
    ],
  };
}

export interface AppRoutesOptions {
  /** Web modules enabled for the tenant (registry order). */
  modules: readonly WebModuleDefinition[];
  /** Platform host without a tenant: only `/plataforma` routes exist. */
  platformOnly?: boolean;
}

/** Route tree: core routes + enabled modules' routes (built after the bootstrap). */
export function createAppRoutes({ modules, platformOnly = false }: AppRoutesOptions): RouteObject[] {
  if (platformOnly) {
    return [
      {
        element: <RootShell />,
        errorElement: <RouteError />,
        // No clinic on this host (PLATFORM_HOST): every other path opens the platform panel.
        children: [platformRoutes(), { path: '*', element: <Navigate to={PLATFORM_HOME} replace /> }],
      },
    ];
  }

  const settingsEntries = collectSettings(modules);

  return [
    {
      element: <RootShell />,
      errorElement: <RouteError />,
      children: [
        {
          element: <AuthLayout />,
          children: [
            { path: 'entrar', element: <LoginPage /> },
            { path: 'convite/:token', element: <InvitePage /> },
            { path: 'recuperar-senha', element: <ForgotPasswordPage /> },
            { path: 'redefinir-senha/:token', element: <ResetPasswordPage /> },
            { path: 'termos', element: <LegalDocumentPage kind="terms" /> },
            { path: 'privacidade', element: <LegalDocumentPage kind="privacy" /> },
          ],
        },
        {
          path: '/',
          element: (
            <RequirePatient>
              <ConsentGate>
                <PatientLayout />
              </ConsentGate>
            </RequirePatient>
          ),
          children: [
            { index: true, element: <HomePage /> },
            { path: 'notificacoes', element: <NotificationsPage /> },
            { path: 'conta', element: <AccountPage /> },
            { path: 'conta/privacidade', element: <PrivacyPage /> },
            ...collectPatientRoutes(modules),
          ],
        },
        {
          path: 'painel',
          element: (
            <RequireStaff>
              <StaffLayout />
            </RequireStaff>
          ),
          children: [
            { index: true, element: <DashboardPage /> },
            { path: 'pacientes', element: <PatientsPage /> },
            { path: 'pacientes/:id', element: <PatientDetailPage /> },
            { path: 'notificacoes', element: <StaffNotificationsPage /> },
            {
              path: 'equipe',
              element: (
                <RequirePermission permission="staff.read">
                  <TeamPage />
                </RequirePermission>
              ),
            },
            {
              path: 'configuracoes',
              element: (
                <RequirePermission permission="clinic.settings.manage">
                  <SettingsLayout />
                </RequirePermission>
              ),
              children: [
                { index: true, element: <ClinicSettingsPage /> },
                {
                  path: 'auditoria',
                  element: (
                    <RequirePermission permission="audit.read">
                      <AuditLogPage />
                    </RequirePermission>
                  ),
                },
                { path: 'modulos', element: <ModulesSettingsPage /> },
                {
                  path: 'privacidade',
                  element: (
                    <RequirePermission permission="patients.privacy">
                      <PrivacySettingsPage />
                    </RequirePermission>
                  ),
                },
                ...settingsEntries.map((entry) => ({ path: entry.path, element: <SettingsEntryPage entry={entry} /> })),
              ],
            },
            ...collectStaffRoutes(modules),
          ],
        },
        platformRoutes(),
        { path: '*', element: <NotFoundPage /> },
      ],
    },
  ];
}

export function createAppRouter(options: AppRoutesOptions) {
  return createBrowserRouter(createAppRoutes(options));
}
