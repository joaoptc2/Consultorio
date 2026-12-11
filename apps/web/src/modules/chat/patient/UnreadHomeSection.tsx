import type { ChatPublicSettings } from '@jornada/shared';
import { ChevronRight, MessageCircle } from 'lucide-react';
import { Link } from 'react-router';
import { useT } from '@/core/i18n';
import { useModuleSettings } from '@/core/modules';
import { useBootstrap } from '@/core/tenant';
import { PATIENT_CHAT_PATH } from '../api';
import { usePatientUnreadCount } from '../hooks/queries';
import { teamInitials } from '../lib/format';

/**
 * Patient Home block: appears only when the team sent messages the patient has not read yet
 * (“2 mensagens novas da Equipe Fadel”) and opens the conversation. Renders nothing otherwise, so
 * the Home stays exactly like the prototype in the usual case.
 */
export function UnreadHomeSection() {
  const t = useT();
  // Patient-facing identity: the brand, not the registered clinic name.
  const brand = useBootstrap().theme.brand;
  const settings = useModuleSettings<Partial<ChatPublicSettings>>('chat');
  const unread = usePatientUnreadCount();
  const count = unread.data ?? 0;
  if (count <= 0) return null;

  const team = settings.teamName?.trim() || t('chat.team.fallbackName', { clinic: brand.name });
  const initials = settings.teamInitials?.trim() || teamInitials(brand.shortName || brand.name);

  return (
    <section aria-label={t('chat.home.label')} className="mt-7">
      <Link
        to={PATIENT_CHAT_PATH}
        className="flex items-center gap-3.5 rounded-card bg-surface p-4 pr-3 outline-none ring-primary transition-colors hover:bg-surface-muted/60 focus-visible:ring-2"
      >
        <span className="relative flex size-11 shrink-0 items-center justify-center rounded-full bg-surface-muted text-[0.875rem] font-bold text-text" aria-hidden="true">
          {initials || <MessageCircle className="size-5" />}
          <span className="absolute -right-0.5 -top-0.5 size-3 rounded-full bg-accent ring-2 ring-surface" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[0.9375rem] font-semibold leading-snug">{t.plural('chat.home.title', count)}</span>
          <span className="mt-0.5 block truncate text-[0.8125rem] text-text-muted">{t('chat.home.description', { team })}</span>
        </span>
        <ChevronRight className="size-5 shrink-0 text-text-muted" aria-hidden="true" />
      </Link>
    </section>
  );
}
