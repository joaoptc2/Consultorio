import type { ThemeConfig } from '@jornada/shared';
import {
  Bell,
  BookOpen,
  CalendarDays,
  FileUp,
  House,
  LayoutGrid,
  MessageCircle,
  Plus,
  Search,
  SquareCheck,
  Users,
} from 'lucide-react';
import { type ReactNode, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type Translate, coreMessages, createTranslator, mergeDictionaries } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { ThemeScope } from '@/core/tenant';
import { webModules } from '@/modules';

/**
 * Translator of the preview: core + module texts with the draft's overrides (`theme.copy`), so text
 * edits show up in the preview too. Sample data comes from `platform.preview.*`.
 */
function usePreviewT(theme: ThemeConfig): Translate {
  return useMemo(
    () =>
      createTranslator(
        mergeDictionaries(
          coreMessages,
          webModules.map((m) => m.i18n),
          theme.copy,
        ),
        { clinic: theme.brand.name, app: theme.pwa.appName },
      ),
    [theme.copy, theme.brand.name, theme.pwa.appName],
  );
}

/** `key` when the dictionary has it (e.g. a module's nav label), else the sample fallback. */
function pick(t: Translate, key: string, fallback: string, vars?: Record<string, string>): string {
  return t.has(key) ? t(key, vars) : t(fallback, vars);
}

/**
 * Renders `children` at a fixed design size and scales it down to the available width (keeps the
 * mini screens faithful to the real layouts instead of reflowing them).
 */
function ScaledFrame({ width, height, maxScale = 1, children, className }: { width: number; height: number; maxScale?: number; children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(maxScale);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setScale(Math.min(maxScale, el.clientWidth > 0 ? el.clientWidth / width : maxScale));
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [width, maxScale]);
  return (
    <div ref={ref} className={cn('w-full', className)}>
      <div className="relative mx-auto overflow-hidden" style={{ width: width * scale, height: height * scale }}>
        <div className="absolute left-0 top-0 origin-top-left" style={{ width, height, transform: `scale(${scale})` }}>
          {children}
        </div>
      </div>
    </div>
  );
}

function PreviewWordmark({ theme, logoUrl, className }: { theme: ThemeConfig; logoUrl?: string | null; className?: string }) {
  if (logoUrl) return <img src={logoUrl} alt={theme.brand.name} className={cn('block h-7 w-auto max-w-[11rem] object-contain', className)} />;
  return (
    <span className={cn('wordmark inline-block font-sans text-[0.8125em]', className)} translate="no">
      {theme.brand.wordmark.text}
    </span>
  );
}

// ------------------------------------------------------------------ patient

function PatientHomePreview({ theme, t, logoUrl }: { theme: ThemeConfig; t: Translate; logoUrl?: string | null }) {
  const tabs = [
    { icon: House, label: pick(t, 'nav.home', 'platform.preview.tabHome'), active: true },
    { icon: SquareCheck, label: pick(t, 'journey.nav.patient', 'platform.preview.tabGuide') },
    { icon: MessageCircle, label: pick(t, 'chat.nav', 'platform.preview.tabMessages'), badge: 1 },
    { icon: CalendarDays, label: pick(t, 'agenda.nav', 'platform.preview.tabAgenda') },
  ];
  return (
    <div className="flex h-full flex-col bg-bg text-text">
      <div className="flex-1 overflow-hidden px-[1.25em] pt-[2.75em]">
        <div className="flex items-center justify-between">
          <PreviewWordmark theme={theme} logoUrl={logoUrl} />
          <span className="relative flex size-[2.75em] items-center justify-center rounded-full border border-border bg-surface">
            <Bell className="size-[1.25em]" aria-hidden="true" />
            <span className="absolute right-[0.6em] top-[0.55em] size-[0.5em] rounded-full bg-accent" />
          </span>
        </div>
        <p className="mt-[1.5em] text-[0.9375em] text-text-muted">{pick(t, 'home.greeting', 'platform.preview.greeting', { firstName: t('platform.preview.firstName') })}</p>
        <p className="mt-[0.15em] font-heading text-[1.625em] leading-[1.15]">
          {t('platform.preview.headline')} <strong className="font-bold">{t('platform.preview.headlineEmphasis')}</strong>
        </p>

        <div className="mt-[1.25em] rounded-card bg-primary p-[1.25em] text-primary-fg">
          <div className="flex items-start justify-between gap-[0.75em]">
            <div className="min-w-0">
              <p className="eyebrow opacity-70">{t('platform.preview.procedure')}</p>
              <p className="mt-[0.4em] text-[1.125em] font-bold leading-tight">{t('platform.preview.procedureName')}</p>
              <p className="mt-[0.35em] text-[0.8125em] opacity-75">{t('platform.preview.doctor')}</p>
            </div>
            <div className="flex shrink-0 flex-col items-center rounded-[calc(var(--jr-radius-card)*0.6)] bg-primary-fg/10 px-[0.9em] py-[0.5em]">
              <span className="text-[1.5em] font-bold leading-none">8</span>
              <span className="mt-[0.2em] text-[0.625em] uppercase tracking-[0.15em] opacity-80">{t('platform.preview.days')}</span>
            </div>
          </div>
          <div className="mt-[1em] grid grid-cols-3 gap-[0.5em] border-t border-primary-fg/20 pt-[0.85em] text-[0.75em]">
            {[
              ['platform.preview.date', 'platform.preview.dateValue'],
              ['platform.preview.admission', 'platform.preview.admissionValue'],
              ['platform.preview.place', 'platform.preview.placeValue'],
            ].map(([label, value]) => (
              <div key={label}>
                <p className="opacity-70">{t(label!)}</p>
                <p className="mt-[0.2em] font-semibold">{t(value!)}</p>
              </div>
            ))}
          </div>
        </div>

        <div className="mt-[1em] rounded-card border border-border bg-surface p-[1em]">
          <div className="flex items-baseline justify-between">
            <p className="font-heading text-[0.9375em] font-bold">{t('platform.preview.todo')}</p>
            <p className="text-[0.75em] font-semibold text-accent-ink">{t('platform.preview.pending')}</p>
          </div>
          {[
            { icon: FileUp, title: 'platform.preview.task1', hint: 'platform.preview.task1Hint', action: 'platform.preview.send', primary: true },
            { icon: BookOpen, title: 'platform.preview.task2', hint: 'platform.preview.task2Hint', action: 'platform.preview.openAction', primary: false },
          ].map((task) => (
            <div key={task.title} className="mt-[0.85em] flex items-center gap-[0.75em]">
              <span className="flex size-[2.5em] shrink-0 items-center justify-center rounded-[calc(var(--jr-radius-input)*0.9)] bg-accent-soft text-accent-ink">
                <task.icon className="size-[1.1em]" aria-hidden="true" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[0.8125em] font-semibold">{t(task.title)}</span>
                <span className="block truncate text-[0.6875em] text-text-muted">{t(task.hint)}</span>
              </span>
              <span
                className={cn(
                  'shrink-0 rounded-control px-[1em] py-[0.5em] text-[0.75em] font-semibold',
                  task.primary ? 'bg-primary text-primary-fg' : 'border border-text text-text',
                )}
              >
                {t(task.action)}
              </span>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-4 border-t border-border bg-surface px-[0.5em] pb-[1.4em] pt-[0.6em]">
        {tabs.map((tab) => (
          <span key={tab.label} className={cn('flex flex-col items-center gap-[0.3em]', tab.active ? 'text-text' : 'text-text-muted')}>
            <span className="relative">
              <tab.icon className="size-[1.35em]" aria-hidden="true" />
              {tab.badge ? (
                <span className="absolute -right-[0.6em] -top-[0.35em] flex size-[1.05em] items-center justify-center rounded-full bg-accent text-[0.6em] font-bold text-accent-fg">
                  {tab.badge}
                </span>
              ) : null}
            </span>
            <span className={cn('max-w-full truncate text-[0.625em]', tab.active && 'font-bold')}>{tab.label}</span>
          </span>
        ))}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ staff

function StaffDashboardPreview({ theme, t, logoUrl }: { theme: ThemeConfig; t: Translate; logoUrl?: string | null }) {
  const nav = [
    { icon: LayoutGrid, label: pick(t, 'nav.dashboard', 'platform.preview.navDashboard'), active: true },
    { icon: CalendarDays, label: pick(t, 'agenda.nav', 'platform.preview.tabAgenda') },
    { icon: MessageCircle, label: pick(t, 'chat.nav', 'platform.preview.tabMessages'), badge: 5 },
    { icon: Users, label: pick(t, 'nav.patients', 'platform.preview.navPatients') },
  ];
  const kpis = [
    { label: 'platform.preview.kpi1', value: '4', hint: 'platform.preview.kpi1Hint' },
    { label: 'platform.preview.kpi2', value: '9', hint: 'platform.preview.kpi2Hint' },
    { label: 'platform.preview.kpi3', value: '4', hint: 'platform.preview.kpi3Hint', accent: true },
    { label: 'platform.preview.kpi4', value: '5', hint: 'platform.preview.kpi4Hint' },
  ];
  const rows = [
    { name: 'platform.preview.patient1', phase: 'platform.preview.phase1', tone: 'bg-accent-soft text-accent-ink' },
    { name: 'platform.preview.patient2', phase: 'platform.preview.phase2', tone: 'bg-success-soft text-success-ink' },
    { name: 'platform.preview.patient3', phase: 'platform.preview.phase3', tone: 'bg-surface-muted text-text' },
    { name: 'platform.preview.patient4', phase: 'platform.preview.phase4', tone: 'bg-info-soft text-info-ink' },
  ];
  const events = [
    { time: '07:00', title: 'platform.preview.event1', className: 'bg-event-surgery text-event-surgery-fg' },
    { time: '14:00', title: 'platform.preview.event2', className: 'border-l-[0.25em] border-event-consult-border bg-event-consult text-text' },
    { time: '15:30', title: 'platform.preview.event3', className: 'border-l-[0.25em] border-event-return-border bg-event-return text-text' },
  ];
  return (
    <div className="flex h-full bg-bg text-text">
      <aside className="flex w-[13em] shrink-0 flex-col gap-[1.5em] bg-sidebar-bg px-[0.9em] py-[1.5em] text-sidebar-fg">
        <PreviewWordmark theme={theme} logoUrl={logoUrl} className="px-[0.6em]" />
        <nav className="flex flex-col gap-[0.3em]">
          {nav.map((item) => (
            <span
              key={item.label}
              className={cn(
                'flex items-center gap-[0.7em] rounded-control px-[0.8em] py-[0.65em] text-[0.875em]',
                item.active ? 'bg-sidebar-active font-semibold text-sidebar-fg' : 'text-sidebar-muted',
              )}
            >
              <item.icon className="size-[1.15em]" aria-hidden="true" />
              <span className="flex-1 truncate">{item.label}</span>
              {item.badge ? (
                <span className="flex size-[1.5em] items-center justify-center rounded-full bg-accent text-[0.75em] font-bold text-accent-fg">{item.badge}</span>
              ) : null}
            </span>
          ))}
        </nav>
      </aside>
      <div className="min-w-0 flex-1 px-[1.75em] py-[1.5em]">
        <div className="flex items-end justify-between gap-[1em]">
          <div>
            <p className="text-[0.8125em] text-text-muted">{t('platform.preview.today')}</p>
            <p className="mt-[0.1em] font-heading text-[1.75em] font-bold leading-tight">
              {pick(t, 'staff.greeting.morning', 'platform.preview.staffGreeting', { firstName: t('platform.preview.staffName') })}
            </p>
          </div>
          <div className="flex items-center gap-[0.6em]">
            <span className="flex h-[2.6em] w-[12em] items-center gap-[0.5em] rounded-control border border-border bg-surface px-[1em] text-[0.8125em] text-text-muted">
              <Search className="size-[1.1em]" aria-hidden="true" />
              {pick(t, 'staff.searchPatient', 'platform.preview.search')}
            </span>
            <span className="flex h-[2.6em] items-center gap-[0.4em] rounded-control bg-primary px-[1.1em] text-[0.8125em] font-semibold text-primary-fg">
              <Plus className="size-[1.1em]" aria-hidden="true" />
              {t('platform.preview.newEvent')}
            </span>
          </div>
        </div>

        <div className="mt-[1.25em] grid grid-cols-4 gap-[0.75em]">
          {kpis.map((kpi) => (
            <div key={kpi.label} className="rounded-card border border-border bg-surface p-[1em]">
              <p className="truncate text-[0.75em] text-text-muted">{t(kpi.label)}</p>
              <p className={cn('mt-[0.2em] text-[1.75em] font-bold leading-none', kpi.accent && 'text-accent-ink')}>{kpi.value}</p>
              <p className="mt-[0.5em] truncate text-[0.6875em] text-text-muted">{t(kpi.hint)}</p>
            </div>
          ))}
        </div>

        <div className="mt-[1em] grid grid-cols-[minmax(0,1fr)_15em] gap-[0.75em]">
          <div className="rounded-card border border-border bg-surface p-[1em]">
            <p className="font-heading text-[0.9375em] font-bold">{t('platform.preview.following')}</p>
            <div className="mt-[0.5em] divide-y divide-border">
              {rows.map((row) => (
                <div key={row.name} className="flex items-center justify-between gap-[0.75em] py-[0.55em]">
                  <span className="truncate text-[0.8125em] font-semibold">{t(row.name)}</span>
                  <span className={cn('shrink-0 rounded-control px-[0.7em] py-[0.25em] text-[0.6875em] font-semibold', row.tone)}>{t(row.phase)}</span>
                </div>
              ))}
            </div>
          </div>
          <div className="rounded-card border border-border bg-surface p-[1em]">
            <p className="font-heading text-[0.9375em] font-bold">{t('platform.preview.todayPanel')}</p>
            <div className="mt-[0.6em] flex flex-col gap-[0.45em]">
              {events.map((event) => (
                <div key={event.time} className={cn('rounded-[calc(var(--jr-radius-input)*0.8)] px-[0.7em] py-[0.5em] text-[0.6875em]', event.className)}>
                  <span className="font-bold">{event.time}</span> · {t(event.title)}
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export interface ThemePreviewProps {
  /** Valid theme to render (see `previewTheme`). */
  theme: ThemeConfig;
  /** Google Fonts stylesheet for the preview (scoped by font-family, loaded once per URL). */
  fontsHref: string | null;
  logoUrl?: string | null;
  logoDarkUrl?: string | null;
  className?: string;
}

/**
 * Live preview of the theme being edited: the patient Home in a phone frame and a mini staff
 * dashboard (sidebar + KPI cards), themed only through scoped `--jr-*` variables (the operator's
 * own panel is never restyled).
 */
export function ThemePreview({ theme, fontsHref, logoUrl, logoDarkUrl, className }: ThemePreviewProps) {
  const t = usePreviewT(theme);
  return (
    <div className={cn('flex flex-col gap-5', className)} aria-hidden="true" data-testid="theme-preview">
      {fontsHref ? <link rel="stylesheet" href={fontsHref} /> : null}
      <ThemeScope theme={theme} className="flex flex-col gap-5">
        <ScaledFrame width={900} height={540}>
          <div className="size-full overflow-hidden rounded-[18px] border border-border shadow-lg">
            <StaffDashboardPreview theme={theme} t={t} logoUrl={logoDarkUrl ?? logoUrl} />
          </div>
        </ScaledFrame>
        <ScaledFrame width={340} height={700} maxScale={0.86}>
          <div className="size-full rounded-[46px] bg-text p-[10px] shadow-xl">
            <div className="relative size-full overflow-hidden rounded-[36px]">
              <span className="absolute left-1/2 top-[10px] z-10 h-[22px] w-[96px] -translate-x-1/2 rounded-full bg-text" />
              <PatientHomePreview theme={theme} t={t} logoUrl={logoUrl} />
            </div>
          </div>
        </ScaledFrame>
      </ThemeScope>
    </div>
  );
}
