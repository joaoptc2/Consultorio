import type { NotificationDto } from '@jornada/shared';
import { BellOff, CheckCheck } from 'lucide-react';
import { useNavigate } from 'react-router';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { formatRelative } from '@/core/lib/format';
import { useMarkAllNotificationsRead, useMarkNotificationRead, useNotifications, useUnreadNotificationsCount } from '@/core/notifications';
import { sanitizeNotificationUrl } from '@/core/pwa';
import { useTimezone } from '@/core/tenant';
import { Button, Card, EmptyState, ErrorState, PageHeader, Skeleton, useToast } from '@/core/ui';

function NotificationRow({ item, onOpen }: { item: NotificationDto; onOpen: (item: NotificationDto) => void }) {
  const tz = useTimezone();
  const unread = !item.readAt;
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpen(item)}
        className="flex w-full items-start gap-3 px-5 py-4 text-left transition-colors hover:bg-surface-muted/60"
      >
        <span className={cn('mt-2 size-2.5 shrink-0 rounded-full', unread ? 'bg-accent' : 'bg-transparent')} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline justify-between gap-3">
            <span className={cn('text-[0.9375rem] leading-snug', unread ? 'font-bold text-text' : 'font-semibold text-text-muted')}>{item.title}</span>
            <time dateTime={item.createdAt} className="shrink-0 text-xs text-text-muted">
              {formatRelative(item.createdAt, tz)}
            </time>
          </span>
          {item.body ? <span className="mt-0.5 block text-sm leading-relaxed text-text-muted">{item.body}</span> : null}
        </span>
      </button>
    </li>
  );
}

/** `/notificacoes` — in-app notifications (mark read on open, mark all). */
export default function NotificationsPage() {
  const t = useT();
  const toast = useToast();
  const navigate = useNavigate();
  const query = useNotifications();
  const unread = useUnreadNotificationsCount();
  const markRead = useMarkNotificationRead();
  const markAll = useMarkAllNotificationsRead();

  const items = query.data?.pages.flatMap((p) => p.items) ?? [];

  const onOpen = (item: NotificationDto) => {
    if (!item.readAt) markRead.mutate(item.id);
    if (item.url) navigate(sanitizeNotificationUrl(item.url));
  };

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        backTo="/"
        eyebrow={t('notifications.eyebrow')}
        title={t('notifications.title')}
        description={unread > 0 ? t.plural('notifications.unread', unread) : undefined}
        actions={
          unread > 0 ? (
            <Button
              variant="ghost"
              size="sm"
              leftIcon={CheckCheck}
              loading={markAll.isPending}
              onClick={() => markAll.mutate(undefined, { onSuccess: () => toast.success(t('notifications.allRead')) })}
            >
              {t('notifications.markAll')}
            </Button>
          ) : null
        }
      />

      {query.isPending ? (
        <Card padding="none" className="divide-y divide-border">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="flex flex-col gap-2 px-5 py-4">
              <Skeleton className="h-4 w-2/3" />
              <Skeleton className="h-3.5 w-full" />
            </div>
          ))}
        </Card>
      ) : query.isError ? (
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState icon={BellOff} title={t('notifications.empty.title')} description={t('notifications.empty.description')} />
      ) : (
        <>
          <Card padding="none" className="overflow-hidden">
            <ul className="divide-y divide-border">
              {items.map((item) => (
                <NotificationRow key={item.id} item={item} onOpen={onOpen} />
              ))}
            </ul>
          </Card>
          {query.hasNextPage ? (
            <Button variant="secondary" onClick={() => void query.fetchNextPage()} loading={query.isFetchingNextPage} className="self-center">
              {t('notifications.loadMore')}
            </Button>
          ) : null}
        </>
      )}
    </div>
  );
}
