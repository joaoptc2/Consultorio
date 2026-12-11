import { MessageSquareText } from 'lucide-react';
import { useState } from 'react';
import { useCurrentUser } from '@/core/auth';
import { useT } from '@/core/i18n';
import { useModuleSettings } from '@/core/modules';
import { Button, Card } from '@/core/ui';
import { useMyWhatsAppConsent } from '../hooks/queries';
import { clinicPhone, unbreakablePhone } from '../lib/format';
import { ConsentText } from './AccountSection';
import { dismissHomeCard, isHomeCardDismissed, useDecideConsent } from './consent';

/**
 * Patient Home block, once: asks whether she wants the clinic's notices on WhatsApp while she has
 * not decided (consent `none`, phone registered, number connected). “Sim, quero receber” records
 * the opt-in with the text shown; “Agora não” hides it on this device. Renders null afterwards.
 */
export function HomeConsentCard() {
  const t = useT();
  const user = useCurrentUser();
  const connected = useModuleSettings<{ connected?: boolean }>('whatsapp').connected === true;
  const [dismissed, setDismissed] = useState(() => isHomeCardDismissed(user.id));
  const query = useMyWhatsAppConsent(connected && user.role === 'patient' && !dismissed);
  const { decide, saving } = useDecideConsent();
  const data = query.data;
  if (!connected || dismissed || !data?.available || !data.hasPhone || data.consent.state !== 'none') return null;

  return (
    <section aria-labelledby="wa-home-title" className="mt-7">
      <Card padding="md" className="flex flex-col gap-3">
        <div className="flex items-start gap-3">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-surface-muted text-text" aria-hidden="true">
            <MessageSquareText className="size-5" />
          </span>
          <div className="min-w-0">
            <h2 id="wa-home-title" className="text-[0.9375rem] font-bold leading-snug">
              {t('whatsapp.home.title')}
            </h2>
            <p className="mt-0.5 text-[0.8125rem] leading-relaxed text-text-muted">
              {data.displayPhone ? t('whatsapp.home.descriptionFrom', { phone: unbreakablePhone(clinicPhone(data.displayPhone)) }) : t('whatsapp.home.description')}
            </p>
          </div>
        </div>
        <ConsentText text={data.text.text} version={data.text.version} collapsible />
        <div className="flex flex-wrap justify-end gap-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={saving}
            onClick={() => {
              dismissHomeCard(user.id);
              setDismissed(true);
            }}
          >
            {t('whatsapp.home.notNow')}
          </Button>
          <Button size="sm" loading={saving} onClick={() => void decide(data, true)}>
            {t('whatsapp.home.accept')}
          </Button>
        </div>
      </Card>
    </section>
  );
}
