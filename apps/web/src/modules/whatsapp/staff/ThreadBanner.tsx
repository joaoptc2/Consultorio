import type { ChatConversationDetail, WhatsAppPatientStatus } from '@jornada/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Clock, MessageSquareWarning, Send, ShieldCheck, Smartphone } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { formatDayMonth } from '@/core/lib/format';
import { useModuleSettings } from '@/core/modules';
import { useTimezone } from '@/core/tenant';
import { Button } from '@/core/ui';
import { whatsappKeys } from '../api';
import { useWhatsAppPatient } from '../hooks/queries';
import { useContactRealtime } from '../hooks/realtime';
import { windowUntil } from '../lib/format';
import { ConsentChip } from './ConsentBadge';
import { ConsentDialog } from './ConsentAction';
import { TemplateDialog } from './TemplateDialog';

/** Longest timer `setTimeout` handles (≈24.8 days); the window is 24 h anyway. */
const MAX_TIMEOUT = 2_147_000_000;

/** Refetches the patient status when the 24 h window closes, so the banner flips by itself. */
function useRefetchAt(patientId: string, iso: string | null | undefined) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!iso) return;
    const delay = new Date(iso).getTime() - Date.now() + 1_000;
    if (!Number.isFinite(delay) || delay <= 0 || delay > MAX_TIMEOUT) return;
    const id = setTimeout(() => void qc.invalidateQueries({ queryKey: whatsappKeys.patient(patientId) }), delay);
    return () => clearTimeout(id);
  }, [qc, patientId, iso]);
}

type Tone = 'open' | 'closed' | 'off';

/**
 * Tone only on the background and the icon: the text stays in `text` so it keeps AA contrast on
 * any white-label palette (`warning` on `warning-soft` is ≈3.9:1 with the default theme).
 */
const TONE_CLASSES: Record<Tone, { box: string; icon: string }> = {
  open: { box: 'bg-success-soft', icon: 'text-success-ink' },
  closed: { box: 'bg-warning-soft', icon: 'text-warning-ink' },
  off: { box: 'bg-surface-muted', icon: 'text-text-muted' },
};

export interface ThreadBannerProps {
  conversation: ChatConversationDetail;
  patient: ChatConversationDetail['patient'];
  /** The team switched “Responder só pelo app” on (chat composer option). */
  appOnly?: boolean;
}

/**
 * Slot `chat.thread.banner`: the WhatsApp state of the conversation above the composer — 24 h
 * window (“Janela do WhatsApp aberta até 14:32” / “Fora da janela de 24h…”), where the next reply
 * goes, consent state and the approved-template picker. For app conversations it only appears
 * when the patient authorized WhatsApp (to call her there with a template).
 */
export function ThreadBanner({ conversation, patient, appOnly = false }: ThreadBannerProps) {
  const t = useT();
  const tz = useTimezone();
  const { can } = useAuth();
  const connected = useModuleSettings<{ connected?: boolean }>('whatsapp').connected === true;
  const canRead = can('whatsapp.read');
  const external = conversation.channel === 'whatsapp';
  const query = useWhatsAppPatient(patient.id, canRead && (external || connected));
  useContactRealtime(patient.id);
  useRefetchAt(patient.id, query.data?.window.open ? query.data.window.expiresAt : null);
  const [templateOpen, setTemplateOpen] = useState(false);
  const [consentOpen, setConsentOpen] = useState(false);
  // Phones: the hint and the consent chip fold behind a “details” toggle so the banner stays one
  // or two lines above the composer (from `sm` up everything is always shown).
  const [expanded, setExpanded] = useState(false);
  const hintId = useId();
  const detailsId = useId();

  const status = query.data;
  if (!canRead || !status) return null;
  if (!external && !(status.connected && status.consent.state === 'opted_in' && !status.templateBlockedReason)) return null;

  const canSendTemplate = can('whatsapp.templates.send');
  const canConsent = can('whatsapp.consent.manage');
  const { tone, message, hint } = describe(status, { external, appOnly, t, tz });
  const showTemplate = canSendTemplate && status.connected && status.templateBlockedReason !== 'no_phone' && status.templateBlockedReason !== 'patient_unavailable';
  const needsConsent = status.templateBlockedReason === 'consent_required';

  const showChip = status.connected;
  const foldable = Boolean(hint) || showChip;

  return (
    <div
      className={cn('mb-3 flex flex-col rounded-input px-3.5 py-2 text-[0.8125rem] leading-relaxed text-text sm:py-2.5', TONE_CLASSES[tone].box)}
      role="status"
      data-tone={tone}
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 sm:gap-y-2">
        <div className="flex min-w-0 flex-[1_1_12rem] items-start gap-2.5 sm:flex-[1_1_18rem] sm:gap-3">
          <span className={cn('mt-0.5 shrink-0', TONE_CLASSES[tone].icon)} aria-hidden="true">
            {tone === 'open' ? <Clock className="size-4" /> : tone === 'closed' ? <MessageSquareWarning className="size-4" /> : <Smartphone className="size-4" />}
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold">{message}</p>
            {hint ? (
              <p id={hintId} className={cn(expanded ? 'block' : 'hidden', 'sm:block')}>
                {hint}
              </p>
            ) : null}
          </div>
          {foldable ? (
            <button
              type="button"
              onClick={() => setExpanded((v) => !v)}
              aria-expanded={expanded}
              aria-controls={[hint ? hintId : null, showChip ? detailsId : null].filter(Boolean).join(' ')}
              aria-label={t(expanded ? 'whatsapp.banner.hideDetails' : 'whatsapp.banner.showDetails')}
              className="-my-1.5 -mr-2 flex size-9 shrink-0 items-center justify-center rounded-control text-text-muted outline-none hover:bg-surface/60 hover:text-text focus-visible:ring-2 focus-visible:ring-primary sm:hidden"
            >
              <ChevronDown className={cn('size-4 transition-transform duration-150', expanded && 'rotate-180')} aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {showChip ? (
            <span id={detailsId} data-banner-details className={cn(expanded ? 'inline-flex' : 'hidden', 'sm:inline-flex')}>
              <ConsentChip state={status.consent.state} />
            </span>
          ) : null}
          {needsConsent && canConsent ? (
            <Button variant="ghost" size="sm" leftIcon={ShieldCheck} onClick={() => setConsentOpen(true)} className="text-current">
              {t('whatsapp.banner.recordConsent')}
            </Button>
          ) : null}
          {showTemplate ? (
            <Button variant={tone === 'closed' ? 'primary' : 'secondary'} size="sm" leftIcon={Send} onClick={() => setTemplateOpen(true)}>
              {t('whatsapp.banner.sendTemplate')}
            </Button>
          ) : null}
        </div>
      </div>
      {templateOpen ? <TemplateDialog open={templateOpen} onOpenChange={setTemplateOpen} patientId={patient.id} patientName={patient.name} status={status} /> : null}
      {consentOpen ? <ConsentDialog open={consentOpen} onOpenChange={setConsentOpen} patientId={patient.id} /> : null}
    </div>
  );
}

function describe(
  status: WhatsAppPatientStatus,
  { external, appOnly, t, tz }: { external: boolean; appOnly: boolean; t: ReturnType<typeof useT>; tz: string },
): { tone: Tone; message: string; hint: string | null } {
  if (!external) return { tone: 'off', message: t('whatsapp.banner.appConversation'), hint: t('whatsapp.banner.appConversationHint') };
  const reason = status.freeTextBlockedReason;
  if (!reason && status.window.open && status.window.expiresAt) {
    const until = windowUntil(status.window.expiresAt, tz);
    const message =
      until.day === 'today'
        ? t('whatsapp.banner.openToday', { time: until.time })
        : until.day === 'tomorrow'
          ? t('whatsapp.banner.openTomorrow', { time: until.time })
          : t('whatsapp.banner.openUntil', { date: until.date, time: until.time });
    return { tone: 'open', message, hint: appOnly ? t('whatsapp.banner.replyApp') : t('whatsapp.banner.replyWhatsapp') };
  }
  switch (reason) {
    case 'window_closed':
      return { tone: 'closed', message: t('whatsapp.banner.closed'), hint: t('whatsapp.banner.closedHint') };
    case 'opted_out':
      return {
        tone: 'off',
        message: t('whatsapp.banner.optedOut'),
        hint: status.consent.updatedAt ? t('whatsapp.banner.optedOutSince', { date: formatDayMonth(status.consent.updatedAt, tz) }) : null,
      };
    case 'no_phone':
      return { tone: 'off', message: t('whatsapp.banner.noPhone'), hint: t('whatsapp.banner.viaApp') };
    case 'patient_unavailable':
      return { tone: 'off', message: t('whatsapp.banner.patientUnavailable'), hint: null };
    case 'staff_replies_off':
      return { tone: 'off', message: t('whatsapp.banner.staffRepliesOff'), hint: t('whatsapp.banner.viaApp') };
    case 'not_connected':
    default:
      return { tone: 'off', message: t('whatsapp.banner.notConnected'), hint: t('whatsapp.banner.viaApp') };
  }
}
