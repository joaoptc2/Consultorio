import { Bell, Sparkles } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { useCurrentUser } from '@/core/auth';
import { useT } from '@/core/i18n';
import { firstName } from '@/core/lib/format';
import { collectHomeSections, useEnabledModules } from '@/core/modules';
import { useUnreadNotificationsCount } from '@/core/notifications';
import { InstallBanner } from '@/core/pwa';
import { Avatar, BrandLogo, EmptyState } from '@/core/ui';

/** Header row of the patient Home: wordmark, notifications bell (accent dot) and avatar. */
function HomeHeader() {
  const t = useT();
  const user = useCurrentUser();
  const unread = useUnreadNotificationsCount();
  return (
    <header className="flex items-center justify-between gap-4">
      <BrandLogo size="md" imageClassName="h-8" />
      <div className="flex items-center gap-2.5">
        <Link
          to="/notificacoes"
          aria-label={unread > 0 ? t.plural('home.notificationsUnread', unread) : t('home.notifications')}
          className="relative flex size-11 items-center justify-center rounded-control border border-border bg-surface text-text transition-colors hover:bg-surface-muted"
        >
          <Bell className="size-[1.375rem]" strokeWidth={1.75} aria-hidden="true" />
          {unread > 0 ? (
            <span className="absolute right-[0.6rem] top-[0.55rem] size-2.5 rounded-full bg-accent ring-2 ring-surface" aria-hidden="true" />
          ) : null}
        </Link>
        <Link to="/conta" aria-label={t('home.account')} className="rounded-full">
          <Avatar name={user.name} src={user.avatarUrl} size="md" tone="surface" decorative />
        </Link>
      </div>
    </header>
  );
}

/** Core greeting + `<h1>` (“Olá, Mariana”), used when no module section renders its own. */
function HomeGreeting() {
  const t = useT();
  const user = useCurrentUser();
  return (
    <h1 className="font-heading text-[1.625rem] font-bold leading-[1.15] tracking-[-0.01em] text-text">
      {t('home.greeting', { firstName: firstName(user.name) })}
    </h1>
  );
}

/**
 * `/` — patient Home: header, greeting and the enabled modules' home sections in order.
 * - The greeting is the core's unless a section declares `greeting: true` (journey renders
 *   “Olá, Mariana” + the phase headline itself).
 * - Sections may render nothing (chat without unread messages, agenda with nothing to confirm).
 *   Each one sits in a wrapper hidden by `:empty`, and the empty state after them is hidden by a
 *   sibling selector as soon as any wrapper has content, so the Home never ends up blank.
 */
export default function HomePage() {
  const t = useT();
  const modules = useEnabledModules();
  const sections = useMemo(() => collectHomeSections(modules), [modules]);
  const sectionGreeting = sections.some((s) => s.greeting);

  return (
    <div className="flex flex-col">
      <HomeHeader />
      <InstallBanner className="mt-6" />
      <div className="mt-5 flex flex-col gap-6">
        {!sectionGreeting ? <HomeGreeting /> : null}
        {sections.map(({ id, Component }) => (
          <div key={id} data-home-section={id} className="empty:hidden">
            <Component />
          </div>
        ))}
        <EmptyState
          icon={Sparkles}
          title={t('home.empty.title')}
          description={t('home.empty.description')}
          className="rounded-card border border-border bg-surface [[data-home-section]:not(:empty)~&]:hidden"
        />
      </div>
    </div>
  );
}
