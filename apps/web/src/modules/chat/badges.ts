/**
 * Nav/tab badge hooks (`NavItem.useBadge`): called by the core inside their own component, so
 * they may use hooks. Both keep themselves fresh through socket events.
 */
import { usePatientUnreadCount, useStaffUnreadCount } from './hooks/queries';
import { usePatientBadgeRealtime, useStaffCountersRealtime } from './hooks/realtime';

/** Patient bottom bar “Mensagens”: unread team messages. */
export function usePatientChatBadge(): number | undefined {
  usePatientBadgeRealtime();
  const query = usePatientUnreadCount();
  return query.data && query.data > 0 ? query.data : undefined;
}

/** Staff sidebar “Mensagens”: conversations with unread patient messages. */
export function useStaffChatBadge(): number | undefined {
  useStaffCountersRealtime();
  const query = useStaffUnreadCount();
  const count = query.data?.conversations ?? 0;
  return count > 0 ? count : undefined;
}
