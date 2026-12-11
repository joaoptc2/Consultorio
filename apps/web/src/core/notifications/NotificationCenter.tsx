import type { NotificationDto } from '@jornada/shared';
import { BellOff, CheckCheck } from 'lucide-react';
import type { ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { useT } from '../i18n/I18nProvider';
import { cn } from '../lib/cn';
import { formatRelative } from '../lib/format';
import { sanitizeNotificationUrl } from '../pwa/messages';
import { useTimezone } from '../tenant/TenantProvider';
import { Button } from '../ui/Button';
import { Card } from '../ui/Card';
import { EmptyState, ErrorState, Skeleton } from '../ui/feedback';
import { useToast } from '../ui/Toast';
import { PageHeader } from '../ui/typography';
import { useMarkAllNotificationsRead, useMarkNotificationRead, useNotifications, useUnreadNotificationsCount } from './hooks';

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

export interface NotificationCenterProps {
  /** Back link of the page header (patient: `/`). */
  backTo?: string;
  /** Rendered between the header and the list (e.g. the “Ativar notificações” row for the team). */
  children?: ReactNode;
  /** Text of the empty list (default: patient wording). */
  emptyDescription?: ReactNode;
  className?: string;
}

/**
 * In-app notifications of the logged-in user (patient `/notificacoes`, team `/painel/notificacoes`):
 * unread count, mark one as read on open (then follows its `url`), mark all, cursor pagination.
 */
export function NotificationCenter({ backTo, children, emptyDescription, className }: NotificationCenterProps) {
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
    <div className={cn('flex flex-col gap-6', className)}>
      <PageHeader
        backTo={backTo}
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

      {children}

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
        <EmptyState icon={BellOff} title={t('notifications.empty.title')} description={emptyDescription ?? t('notifications.empty.description')} />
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
