import type { WhatsAppConsentState } from '@jornada/shared';
import { useAuth } from '@/core/auth';
import { useT } from '@/core/i18n';
import { useModuleSettings } from '@/core/modules';
import { Badge, type BadgeTone } from '@/core/ui';
import { useWhatsAppPatient } from '../hooks/queries';

const TONE: Record<WhatsAppConsentState, BadgeTone> = { opted_in: 'success', opted_out: 'neutral', none: 'warning' };

/** “WhatsApp autorizado” / “WhatsApp sem autorização” / “Saiu do WhatsApp”. */
export function ConsentChip({ state, size = 'sm' }: { state: WhatsAppConsentState; size?: 'sm' | 'md' }) {
  const t = useT();
  return (
    <Badge tone={TONE[state]} size={size} className="shrink-0">
      {t(`whatsapp.consent.badge.${state}`)}
    </Badge>
  );
}

/**
 * Slot `patient.header.badges`: the patient's WhatsApp consent, only while the clinic has a
 * connected number and the patient has a phone (otherwise it means nothing).
 */
export function ConsentBadge({ patientId }: { patientId: string }) {
  const { can } = useAuth();
  const connected = useModuleSettings<{ connected?: boolean }>('whatsapp').connected === true;
  const query = useWhatsAppPatient(patientId, connected && can('whatsapp.read'));
  const status = query.data;
  if (!connected || !status || !status.connected) return null;
  if (!status.phoneE164 && status.consent.state === 'none') return null;
  return <ConsentChip state={status.consent.state} />;
}
