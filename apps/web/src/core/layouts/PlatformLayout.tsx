import { Suspense } from 'react';
import { Building2, LogOut, ShieldCheck } from 'lucide-react';
import { Link, NavLink, Outlet, useMatch } from 'react-router';
import { usePlatformAuth } from '../auth/PlatformAuthProvider';
import { useT } from '../i18n/I18nProvider';
import { cn } from '../lib/cn';
import { Avatar } from '../ui/Avatar';
import { PageSpinner } from '../ui/feedback';

const navClass = (active: boolean) =>
  cn(
    'inline-flex h-10 items-center gap-2 rounded-control px-3 text-sm font-semibold transition-colors sm:px-4',
    active ? 'bg-surface-muted text-text' : 'text-text-muted hover:text-text',
  );

/**
 * Platform operator shell: neutral top bar (no tenant logo/wordmark — only theme tokens), content
 * up to 80rem wide (the appearance editor shows the form and the live preview side by side).
 */
export function PlatformLayout() {
  const t = useT();
  const { admin, logout } = usePlatformAuth();
  // “Clínicas” covers the list and every clinic page; “Administradores” has its own path.
  const onAdmins = useMatch('/plataforma/admins') !== null;
  return (
    <div className="min-h-dvh bg-bg">
      <header className="sticky top-0 z-30 border-b border-border bg-surface pt-safe">
        <div className="mx-auto flex h-16 w-full max-w-7xl items-center gap-3 px-5 sm:gap-6 sm:px-8">
          <div className="flex shrink-0 items-baseline gap-2">
            <span className="text-base font-bold tracking-tight">{t('platform.title')}</span>
            <span className="hidden text-sm text-text-muted sm:inline">{t('platform.subtitle')}</span>
          </div>
          <nav aria-label={t('nav.main')} className="flex flex-1 items-center gap-1">
            <Link to="/plataforma" aria-current={onAdmins ? undefined : 'page'} className={navClass(!onAdmins)}>
              <Building2 className="size-4" aria-hidden="true" />
              {t('platform.tenants.title')}
            </Link>
            <NavLink to="/plataforma/admins" className={({ isActive }) => navClass(isActive)}>
              <ShieldCheck className="size-4" aria-hidden="true" />
              <span className="hidden sm:inline">{t('platform.admins.title')}</span>
              <span className="sr-only sm:hidden">{t('platform.admins.title')}</span>
            </NavLink>
          </nav>
          {admin ? (
            <div className="flex items-center gap-3">
              <span className="hidden sm:flex">
                <Avatar name={admin.name} size="sm" decorative />
              </span>
              <span className="hidden max-w-[12rem] truncate text-sm font-semibold md:inline">{admin.name}</span>
              <button
                type="button"
                onClick={() => void logout()}
                className="flex size-10 items-center justify-center rounded-control text-text-muted hover:bg-surface-muted hover:text-text"
                aria-label={t('auth.logout')}
                title={t('auth.logout')}
              >
                <LogOut className="size-5" aria-hidden="true" />
              </button>
            </div>
          ) : null}
        </div>
      </header>
      <main id="conteudo" className="mx-auto w-full max-w-7xl px-5 pb-16 pt-8 sm:px-8">
        <Suspense fallback={<PageSpinner />}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}
