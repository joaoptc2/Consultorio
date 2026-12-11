import { useT } from '@/core/i18n';
import { NotificationCenter } from '@/core/notifications';
import { PushRow } from '@/core/pwa';
import { Card } from '@/core/ui';

/**
 * `/painel/notificacoes` — team notifications (exams sent, conversations forwarded to a doctor,
 * reschedule requests…) plus push opt-in for this device, so alerts also reach a closed app.
 */
export default function StaffNotificationsPage() {
  const t = useT();
  return (
    <NotificationCenter className="mx-auto w-full max-w-3xl" emptyDescription={t('notifications.empty.staffDescription')}>
      <Card padding="none" className="overflow-hidden">
        <PushRow />
      </Card>
    </NotificationCenter>
  );
}
