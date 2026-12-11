import * as RadixDialog from '@radix-ui/react-dialog';
import { Bell, LayoutGrid, LogOut, Menu, Settings, UserCog, Users, X } from 'lucide-react';
import { Suspense, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { useUnreadNotificationsCount } from '../notifications/hooks';
import { useAuth } from '../auth/AuthProvider';
import { useT } from '../i18n/I18nProvider';
import { cn } from '../lib/cn';
import { useEnabledModules } from '../modules/ModulesProvider';
import { collectStaffNav } from '../modules/registry';
import type { NavItem } from '../modules/types';
import { Avatar } from '../ui/Avatar';
import { BrandLogo } from '../ui/Brand';
import { PageSpinner } from '../ui/feedback';
import { OfflineBanner } from '../pwa/offline';
import { NavItemBadge, navLabel } from './nav';

/** Core items of the staff sidebar (main group). Modules add theirs between 0 and 90. */
export const STAFF_CORE_NAV: NavItem[] = [
  { id: 'core.dashboard', to: '/painel', label: 'nav.dashboard', icon: LayoutGrid, order: 0 },
  { id: 'core.patients', to: '/painel/pacientes', label: 'nav.patients', icon: Users, order: 90, permission: 'patients.read' },
];

/** Bottom group (clinic administration). */
export const STAFF_BOTTOM_NAV: NavItem[] = [
  { id: 'core.team', to: '/painel/equipe', label: 'nav.team', icon: UserCog, order: 0, permission: 'staff.write' },
  { id: 'core.settings', to: '/painel/configuracoes', label: 'nav.settings', icon: Settings, order: 10, permission: 'clinic.settings.manage' },
];

/** Sidebar items: core + enabled modules, sorted, filtered by permission. */
export function useStaffNav(): { main: NavItem[]; bottom: NavItem[] } {
  const modules = useEnabledModules();
  const { can } = useAuth();
  return useMemo(() => {
    const allowed = (item: NavItem) => !item.permission || can(item.permission);
    return {
      main: collectStaffNav(modules, STAFF_CORE_NAV).filter(allowed),
      bottom: STAFF_BOTTOM_NAV.filter(allowed),
    };
  }, [modules, can]);
}

function SidebarLink({ item, onNavigate }: { item: NavItem; onNavigate?: () => void }) {
  const t = useT();
  const Icon = item.icon;
  return (
    <NavLink
      to={item.to}
      end={item.to === '/painel'}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          'flex min-h-11 items-center gap-3 rounded-[min(0.75rem,var(--jr-radius-input))] px-2.5 text-[0.875rem] transition-colors',
          isActive ? 'bg-sidebar-active font-semibold text-sidebar-fg' : 'font-medium text-sidebar-fg/90 hover:bg-sidebar-active/60',
        )
      }
    >
      <Icon className="size-[1.3125rem] shrink-0" strokeWidth={1.6} aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{navLabel(t, item.label)}</span>
      <NavItemBadge item={item} />
    </NavLink>
  );
}

export const STAFF_NOTIFICATIONS_PATH = '/painel/notificacoes';

/** Bell linking to the team notifications page, with an accent dot while there are unread ones. */
export function StaffNotificationsBell({ onNavigate }: { onNavigate?: () => void }) {
  const t = useT();
  const unread = useUnreadNotificationsCount();
  return (
    <NavLink
      to={STAFF_NOTIFICATIONS_PATH}
      onClick={onNavigate}
      aria-label={unread > 0 ? t.plural('home.notificationsUnread', unread) : t('nav.notifications')}
      title={t('nav.notifications')}
      className={({ isActive }) =>
        cn(
          'relative flex size-10 shrink-0 items-center justify-center rounded-control text-sidebar-fg transition-colors hover:bg-sidebar-active',
          isActive && 'bg-sidebar-active',
        )
      }
    >
      <Bell className="size-5" strokeWidth={1.75} aria-hidden="true" />
      {unread > 0 ? (
        <span className="absolute right-2 top-2 size-2.5 rounded-full bg-accent ring-2 ring-sidebar-bg" aria-hidden="true" />
      ) : null}
    </NavLink>
  );
}

function SidebarContent({ onNavigate }: { onNavigate?: () => void }) {
  const t = useT();
  const { user, logout } = useAuth();
  const { main, bottom } = useStaffNav();
  // In the mobile drawer the top bar already has the bell (and the drawer's close button sits here).
  const inDrawer = Boolean(onNavigate);
  return (
    <div className="flex h-full flex-col bg-sidebar-bg text-sidebar-fg">
      <div className="flex items-center gap-2 pb-6 pl-7 pr-[1.125rem] pt-6">
        <div className="min-w-0 flex-1">
          <BrandLogo variant="onDark" size="md" imageClassName="h-8" />
        </div>
        {!inDrawer ? <StaffNotificationsBell /> : null}
      </div>
      <nav aria-label={t('nav.main')} className="flex min-h-0 flex-1 flex-col overflow-y-auto px-[1.125rem]">
        <ul className="flex flex-col gap-1">
          {main.map((item) => (
            <li key={item.id}>
              <SidebarLink item={item} onNavigate={onNavigate} />
            </li>
          ))}
        </ul>
        {bottom.length > 0 ? (
          <ul className="mt-auto flex flex-col gap-1 pt-6">
            {bottom.map((item) => (
              <li key={item.id}>
                <SidebarLink item={item} onNavigate={onNavigate} />
              </li>
            ))}
          </ul>
        ) : null}
      </nav>
      {user ? (
        <div className="mx-[1.125rem] mb-[max(1rem,env(safe-area-inset-bottom))] mt-4 flex items-center gap-3 border-t border-sidebar-active pt-4">
          <Avatar name={user.name} src={user.avatarUrl} size="sm" tone="surface" decorative />
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold" title={user.name}>
              {user.name}
            </p>
            <p className="truncate text-xs text-sidebar-muted">{user.jobTitle ?? t(`role.${user.role}`)}</p>
          </div>
          <button
            type="button"
            onClick={() => void logout()}
            className="flex size-10 shrink-0 items-center justify-center rounded-control text-sidebar-muted hover:bg-sidebar-active hover:text-sidebar-fg"
            aria-label={t('auth.logout')}
            title={t('auth.logout')}
          >
            <LogOut className="size-5" aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}

/**
 * Team shell: dark sidebar (desktop) with wordmark, nav (core + modules, badges), clinic admin
 * items at the bottom and the current user; on mobile a top bar + drawer.
 */
export function StaffLayout() {
  const t = useT();
  const { user } = useAuth();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const location = useLocation();
  const [lastPath, setLastPath] = useState(location.pathname);
  if (lastPath !== location.pathname) {
    setLastPath(location.pathname);
    if (drawerOpen) setDrawerOpen(false);
  }

  return (
    <div className="min-h-dvh bg-bg">
      <a
        href="#conteudo"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-control focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-fg"
      >
        {t('nav.skipToContent')}
      </a>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[14.5rem] lg:block">
        <SidebarContent />
      </aside>

      {/* Mobile top bar */}
      <header className="sticky top-0 z-30 flex h-[calc(3.75rem+env(safe-area-inset-top))] items-center gap-3 bg-sidebar-bg px-3 pt-safe text-sidebar-fg lg:hidden">
        <RadixDialog.Root open={drawerOpen} onOpenChange={setDrawerOpen}>
          <RadixDialog.Trigger
            className="flex size-11 items-center justify-center rounded-control hover:bg-sidebar-active"
            aria-label={t('nav.openMenu')}
          >
            <Menu className="size-6" aria-hidden="true" />
          </RadixDialog.Trigger>
          <RadixDialog.Portal>
            <RadixDialog.Overlay className="fixed inset-0 z-40 bg-text/45 animate-[jr-fade-in_180ms_ease-out] lg:hidden" />
            <RadixDialog.Content
              className="fixed inset-y-0 left-0 z-50 w-[17rem] max-w-[85vw] pt-safe shadow-2xl outline-none animate-[jr-sheet-left_220ms_ease-out] lg:hidden"
              aria-describedby={undefined}
            >
              <RadixDialog.Title className="sr-only">{t('nav.main')}</RadixDialog.Title>
              <RadixDialog.Close
                className="absolute right-3 top-[calc(env(safe-area-inset-top)+1.25rem)] z-10 flex size-10 items-center justify-center rounded-control text-sidebar-muted hover:bg-sidebar-active hover:text-sidebar-fg"
                aria-label={t('nav.closeMenu')}
              >
                <X className="size-5" aria-hidden="true" />
              </RadixDialog.Close>
              <SidebarContent onNavigate={() => setDrawerOpen(false)} />
            </RadixDialog.Content>
          </RadixDialog.Portal>
        </RadixDialog.Root>
        <div className="min-w-0 flex-1">
          <BrandLogo variant="onDark" size="sm" imageClassName="h-7" />
        </div>
        <StaffNotificationsBell />
        {user ? <Avatar name={user.name} src={user.avatarUrl} size="sm" tone="surface" /> : null}
      </header>

      <OfflineBanner className="sticky top-[calc(3.75rem+env(safe-area-inset-top))] lg:top-0 lg:ml-[14.5rem]" />
      <main id="conteudo" className="min-w-0 px-5 pb-[calc(2.5rem+env(safe-area-inset-bottom))] pt-6 sm:px-8 lg:ml-[14.5rem] lg:px-10 lg:pt-8">
        <Suspense fallback={<PageSpinner />}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}
