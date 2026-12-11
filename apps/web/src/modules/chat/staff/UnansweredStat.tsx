import { Link } from 'react-router';
import { useT } from '@/core/i18n';
import { StatCard } from '@/core/ui';
import { STAFF_INBOX_PATH } from '../api';
import { useChatStats } from '../hooks/queries';
import { useStaffCountersRealtime } from '../hooks/realtime';
import { byChannelHint } from '../lib/format';

/**
 * Dashboard KPI “Mensagens sem resposta” (prototype 5): open conversations awaiting the team, with
 * the split per channel (“3 pelo app · 2 pelo WhatsApp”). Opens the inbox filtered by “Sem resposta”.
 */
export function UnansweredStat() {
  const t = useT();
  const stats = useChatStats();
  useStaffCountersRealtime();

  const data = stats.data;
  const hint = data
    ? byChannelHint(data.byChannel, (channel, count) => t(`chat.stats.byChannel.${channel}`, { count })) || t('chat.stats.none')
    : stats.isError
      ? t('chat.stats.error')
      : undefined;

  return (
    <Link
      to={`${STAFF_INBOX_PATH}?filtro=awaiting`}
      className="block rounded-card outline-none transition-shadow hover:shadow-md focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-bg [&>div]:h-full"
      title={t('chat.stats.open')}
    >
      <StatCard label={t('chat.stats.label')} value={data ? data.awaitingReply : '—'} hint={hint} loading={stats.isPending} />
    </Link>
  );
}
