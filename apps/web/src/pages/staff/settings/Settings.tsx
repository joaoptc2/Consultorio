import { ArrowUpRight, Blocks, Building2, History, type LucideIcon, Puzzle, ShieldCheck, Users } from 'lucide-react';
import { Suspense, useEffect, useMemo, useRef } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { navLabel } from '@/core/layouts';
import { cn } from '@/core/lib/cn';
import { type SettingsEntry, collectSettings, useEnabledModules } from '@/core/modules';
import { PageHeader, PageSpinner } from '@/core/ui';

interface SectionLink {
  id: string;
  to: string;
  label: string;
  icon: LucideIcon;
  end?: boolean;
  /** Leaves the settings area (e.g. Equipe). */
  external?: boolean;
}

function SectionNavLink({ item }: { item: SectionLink }) {
  const Icon = item.icon;
  return (
    <NavLink
      to={item.to}
      end={item.end}
      className={({ isActive }) =>
        cn(
          'flex min-h-11 shrink-0 items-center gap-3 rounded-[min(0.75rem,var(--jr-radius-input))] px-3 text-[0.875rem] transition-colors',
          'whitespace-nowrap lg:whitespace-normal',
          isActive && !item.external ? 'bg-surface-muted font-semibold text-text' : 'font-medium text-text-muted hover:bg-surface-muted/60 hover:text-text',
        )
      }
    >
      <Icon className="size-[1.125rem] shrink-0" strokeWidth={1.75} aria-hidden="true" />
      <span className="min-w-0 flex-1">{item.label}</span>
      {item.external ? <ArrowUpRight className="size-4 shrink-0" aria-hidden="true" /> : null}
    </NavLink>
  );
}

/**
 * `/painel/configuracoes/*` — settings shell: left list of sections (core Clínica, Equipe link,
 * Auditoria, Módulos + each enabled module's settings entries) and the selected section.
 */
export function SettingsLayout() {
  const t = useT();
  const { can } = useAuth();
  const modules = useEnabledModules();
  const entries = useMemo(() => collectSettings(modules), [modules]);

  const core: SectionLink[] = [
    { id: 'clinic', to: '/painel/configuracoes', label: t('settings.section.clinic'), icon: Building2, end: true },
    ...(can('staff.read') ? [{ id: 'team', to: '/painel/equipe', label: t('settings.section.team'), icon: Users, external: true }] : []),
    ...(can('audit.read') ? [{ id: 'audit', to: '/painel/configuracoes/auditoria', label: t('settings.section.audit'), icon: History }] : []),
    ...(can('patients.privacy') ? [{ id: 'privacy', to: '/painel/configuracoes/privacidade', label: t('settings.section.privacy'), icon: ShieldCheck }] : []),
    { id: 'modules', to: '/painel/configuracoes/modulos', label: t('settings.section.modules'), icon: Blocks },
  ];
  // Phones: the sections are a horizontal strip — keep the current one in view (e.g. “WhatsApp”,
  // past the first three links, was off-screen on its own page).
  const navRef = useRef<HTMLDivElement>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    const strip = navRef.current;
    const active = strip?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!strip || !active) return;
    const stripBox = strip.getBoundingClientRect();
    const box = active.getBoundingClientRect();
    if (box.left >= stripBox.left && box.right <= stripBox.right) return;
    strip.scrollLeft += box.left - stripBox.left - (stripBox.width - box.width) / 2;
  }, [pathname]);

  const moduleLinks: SectionLink[] = entries.map((entry) => ({
    id: entry.id,
    to: `/painel/configuracoes/${entry.path}`,
    label: navLabel(t, entry.label),
    icon: Puzzle,
  }));

  return (
    <div className="flex flex-col gap-7">
      <PageHeader eyebrow={t('staff.settings.eyebrow')} title={t('staff.settings.title')} />
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[15rem_minmax(0,1fr)]">
        <nav aria-label={t('settings.nav')} className="min-w-0 lg:sticky lg:top-8 lg:self-start">
          <div
            ref={navRef}
            className="scrollbar-none -mx-5 flex gap-1 overflow-x-auto px-5 lg:mx-0 lg:flex-col lg:overflow-visible lg:rounded-card lg:border lg:border-border lg:bg-surface lg:p-2"
          >
            {core.map((item) => (
              <SectionNavLink key={item.id} item={item} />
            ))}
            {moduleLinks.length > 0 ? (
              <>
                <p className="eyebrow hidden px-3 pb-1 pt-4 text-[0.625rem] text-text-muted lg:block">{t('settings.section.moduleSettings')}</p>
                {moduleLinks.map((item) => (
                  <SectionNavLink key={item.id} item={item} />
                ))}
              </>
            ) : null}
          </div>
        </nav>
        <div className="min-w-0">
          <Suspense fallback={<PageSpinner />}>
            <Outlet />
          </Suspense>
        </div>
      </div>
    </div>
  );
}

/** Section title inside the settings shell. */
export function SettingsSectionHeader({ title, description }: { title: string; description?: string }) {
  return (
    <div className="mb-5">
      <h2 className="text-xl font-bold leading-tight">{title}</h2>
      {description ? <p className="mt-1.5 max-w-2xl text-[0.9375rem] leading-relaxed text-text-muted">{description}</p> : null}
    </div>
  );
}

/** `/painel/configuracoes/<path>` — a module settings page. */
export function SettingsEntryPage({ entry }: { entry: SettingsEntry }) {
  const t = useT();
  const { Component } = entry;
  return (
    <section>
      <SettingsSectionHeader title={navLabel(t, entry.label)} />
      <Component />
    </section>
  );
}
