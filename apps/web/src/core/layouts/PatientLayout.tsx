import { House } from 'lucide-react';
import { Suspense, useMemo } from 'react';
import { NavLink, Outlet } from 'react-router';
import { useT } from '../i18n/I18nProvider';
import { cn } from '../lib/cn';
import { PageSpinner } from '../ui/feedback';
import { OfflineBanner } from '../pwa/offline';
import { useEnabledModules } from '../modules/ModulesProvider';
import { collectPatientTabs } from '../modules/registry';
import type { NavItem } from '../modules/types';
import { NavItemBadge, navLabel, useRouteLayout } from './nav';

/** Core tab of the patient bottom bar. */
export const PATIENT_CORE_TABS: NavItem[] = [{ id: 'core.home', to: '/', label: 'nav.home', icon: House, order: 0 }];

/** Bottom bar tabs: core “Início” + enabled modules' tabs, sorted by order. */
export function usePatientTabs(): NavItem[] {
  const modules = useEnabledModules();
  return useMemo(() => collectPatientTabs(modules, PATIENT_CORE_TABS), [modules]);
}

function TabBar({ tabs }: { tabs: NavItem[] }) {
  const t = useT();
  return (
    <nav
      aria-label={t('nav.main')}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface pb-[max(env(safe-area-inset-bottom),1.75rem)] pl-safe pr-safe"
    >
      <ul className="mx-auto flex w-full max-w-[480px] items-stretch justify-around px-2">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const label = navLabel(t, tab.label);
          return (
            <li key={tab.id} className="flex flex-1">
              <NavLink
                to={tab.to}
                end={tab.to === '/'}
                className={({ isActive }) =>
                  cn(
                    'flex min-h-[3.25rem] flex-1 flex-col items-center justify-start gap-1.5 pt-3 text-[0.6875rem] transition-colors',
                    isActive ? 'font-bold text-text' : 'font-medium text-text-muted hover:text-text',
                  )
                }
              >
                {({ isActive }) => (
                  <>
                    <span className="relative">
                      <Icon className="size-6" strokeWidth={isActive ? 2 : 1.6} aria-hidden="true" />
                      <NavItemBadge
                        item={tab}
                        render={(count) =>
                          count && count > 0 ? (
                            <span className="absolute -right-2.5 -top-1.5 flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-full bg-accent px-1 text-[0.625rem] font-bold leading-none text-accent-fg ring-2 ring-surface">
                              {count > 99 ? '99+' : count}
                              <span className="sr-only"> {t.plural('nav.badge', count)}</span>
                            </span>
                          ) : null
                        }
                      />
                    </span>
                    <span className="leading-none">{label}</span>
                  </>
                )}
              </NavLink>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/**
 * Patient app shell (mobile-first, max 480px centered on desktop): page content + fixed bottom tab
 * bar with safe-area padding. Routes can opt out of the bar/padding with
 * `handle: { layout: { hideTabBar: true, fullBleed: true } }`.
 */
export function PatientLayout() {
  const t = useT();
  const tabs = usePatientTabs();
  const { hideTabBar, fullBleed } = useRouteLayout();
  return (
    <div className="min-h-dvh bg-bg">
      <a
        href="#conteudo"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-control focus:bg-primary focus:px-4 focus:py-2 focus:text-primary-fg"
      >
        {t('nav.skipToContent')}
      </a>
      <OfflineBanner className="sticky top-0 pt-[calc(env(safe-area-inset-top)+0.625rem)]" />
      <main
        id="conteudo"
        className={cn(
          'relative mx-auto min-h-dvh w-full max-w-[480px]',
          // Page gutter (20px) that never goes below the device safe area (landscape notch).
          fullBleed
            ? 'pl-safe pr-safe'
            : 'pl-[max(1.25rem,env(safe-area-inset-left))] pr-[max(1.25rem,env(safe-area-inset-right))] pt-[calc(env(safe-area-inset-top)+1.75rem)]',
          !hideTabBar ? 'pb-tabbar' : !fullBleed && 'pb-[calc(1.5rem+env(safe-area-inset-bottom))]',
        )}
      >
        <Suspense fallback={<PageSpinner />}>
          <Outlet />
        </Suspense>
      </main>
      {!hideTabBar ? <TabBar tabs={tabs} /> : null}
    </div>
  );
}
