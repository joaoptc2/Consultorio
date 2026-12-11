import type { Role } from '@jornada/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef } from 'react';
import { useCurrentUser } from '@/core/auth';
import { useT } from '@/core/i18n';
import { formatDate } from '@/core/lib/format';
import { useModuleSettings } from '@/core/modules';
import { useTimezone } from '@/core/tenant';
import { Card, Notice, SectionLabel, Skeleton, Switch } from '@/core/ui';
import { whatsappKeys } from '../api';
import { useMyWhatsAppConsent } from '../hooks/queries';
import { clinicPhone, displayPhone, unbreakablePhone } from '../lib/format';
import { useDecideConsent } from './consent';

/** The versioned consent text (brand, purpose, Meta as processor, how to stop). */
export function ConsentText({ text, version, collapsible }: { text: string; version: string; collapsible?: boolean }) {
  const t = useT();
  if (collapsible) {
    return (
      <details className="rounded-input bg-surface-muted px-3.5 py-2.5 text-[0.8125rem] leading-relaxed">
        <summary className="cursor-pointer font-semibold">{t('whatsapp.patient.readText', { version })}</summary>
        <p className="mt-2 whitespace-pre-line">{text}</p>
      </details>
    );
  }
  return (
    <div className="rounded-input bg-surface-muted px-3.5 py-2.5 text-[0.8125rem] leading-relaxed">
      <p className="whitespace-pre-line">{text}</p>
      <p className="mt-1.5 text-[0.75rem] text-text-muted">{t('whatsapp.patient.textVersion', { version })}</p>
    </div>
  );
}

/**
 * Slot `account.sections` (patients): “Receber avisos pelo WhatsApp” with the versioned consent
 * text. Turning it on records an opt-in with the text version/hash shown; off records an opt-out.
 */
export function AccountSection({ role }: { userId: string; role: Role }) {
  const t = useT();
  const tz = useTimezone();
  const qc = useQueryClient();
  const user = useCurrentUser();
  const connected = useModuleSettings<{ connected?: boolean }>('whatsapp').connected === true;
  const enabled = role === 'patient' && connected;
  const query = useMyWhatsAppConsent(enabled);
  const { decide, saving } = useDecideConsent();

  // A new phone resets the consent on the server: reload when the profile phone changes.
  const lastPhone = useRef(user.phone);
  useEffect(() => {
    if (lastPhone.current === user.phone) return;
    lastPhone.current = user.phone;
    void qc.invalidateQueries({ queryKey: whatsappKeys.myConsent });
  }, [qc, user.phone]);

  if (!enabled) return null;
  if (query.isPending) {
    return (
      <section className="flex flex-col gap-3" aria-busy="true">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-24 w-full" />
      </section>
    );
  }
  const data = query.data;
  if (!data?.available) return null;
  const optedIn = data.consent.state === 'opted_in';
  const phone = data.consent.phoneE164 ? unbreakablePhone(displayPhone(data.consent.phoneE164)) : null;

  return (
    <section aria-labelledby="conta-whatsapp" className="flex flex-col gap-3">
      <SectionLabel as="h2">
        <span id="conta-whatsapp">{t('whatsapp.patient.section')}</span>
      </SectionLabel>
      <Card padding="md" className="flex flex-col gap-3">
        <Switch
          checked={optedIn}
          disabled={!data.hasPhone || saving}
          onCheckedChange={(checked) => void decide(data, checked)}
          label={t('whatsapp.patient.toggle')}
          description={
            optedIn && phone
              ? t('whatsapp.patient.toggleOn', { phone })
              : data.displayPhone
                ? t('whatsapp.patient.toggleHintFrom', { phone: unbreakablePhone(clinicPhone(data.displayPhone)) })
                : t('whatsapp.patient.toggleHint')
          }
        />
        {!data.hasPhone ? <Notice tone="info">{t('whatsapp.patient.needsPhone')}</Notice> : null}
        {data.consent.state === 'opted_out' && data.consent.updatedAt ? (
          <p className="text-[0.8125rem] text-text-muted">{t('whatsapp.patient.optedOutSince', { date: formatDate(data.consent.updatedAt, tz) })}</p>
        ) : null}
        {optedIn && data.consent.updatedAt ? (
          <p className="text-[0.8125rem] text-text-muted">{t('whatsapp.patient.optedInSince', { date: formatDate(data.consent.updatedAt, tz) })}</p>
        ) : null}
        <ConsentText text={data.text.text} version={data.text.version} collapsible={optedIn} />
      </Card>
    </section>
  );
}
