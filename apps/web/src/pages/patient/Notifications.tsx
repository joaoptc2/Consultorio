import { NotificationCenter } from '@/core/notifications';

/** `/notificacoes` — patient in-app notifications (mark read on open, mark all). */
export default function NotificationsPage() {
  return <NotificationCenter backTo="/" />;
}
