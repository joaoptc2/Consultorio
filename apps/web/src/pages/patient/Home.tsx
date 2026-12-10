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
          aria-label={unread > 0 ? t('home.notificationsUnread', { count: unread }) : t('home.notifications')}
          className="relative flex size-11 items-center justify-center rounded-full border border-border bg-surface text-text transition-colors hover:bg-surface-muted"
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

/** `/` — patient Home: header + enabled modules' home sections in order. */
export default function HomePage() {
  const t = useT();
  const user = useCurrentUser();
  const modules = useEnabledModules();
  const sections = useMemo(() => collectHomeSections(modules), [modules]);

  return (
    <div className="flex flex-col">
      <HomeHeader />
      <InstallBanner className="mt-6" />
      {sections.length > 0 ? (
        <div className="mt-5 flex flex-col gap-6">
          {sections.map(({ id, Component }) => (
            <div key={id}>
              <Component />
            </div>
          ))}
        </div>
      ) : (
        <div className="mt-5">
          <p className="text-[0.9375rem] text-text-muted">{t('home.greeting', { firstName: firstName(user.name) })}</p>
          <EmptyState icon={Sparkles} title={t('home.empty.title')} description={t('home.empty.description')} className="mt-6 rounded-card border border-border bg-surface" />
        </div>
      )}
    </div>
  );
}
