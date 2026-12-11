import type { ChatChannel } from '@jornada/shared';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { channelKey } from '../lib/format';

/** “App” / “WhatsApp” tag of an inbox row (prototype 7). `long` renders “Via app”. */
export function ChannelTag({ channel, long = false, className }: { channel: ChatChannel | string; long?: boolean; className?: string }) {
  const t = useT();
  const key = channelKey(channel);
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center rounded-control px-2 text-[0.625rem] font-bold leading-none',
        long ? 'h-5' : 'h-[1.0625rem]',
        key === 'whatsapp' ? 'bg-success-soft text-success-ink' : 'bg-surface-muted text-text',
        className,
      )}
    >
      {t(long ? `chat.channel.via.${key}` : `chat.channel.${key}`)}
    </span>
  );
}
