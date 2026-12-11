import { useMemo } from 'react';
import type { PlatformSettingsPanelProps } from '@/core/modules';
import { useT } from '@/core/i18n';
import { Notice } from '@/core/ui';
import { WhatsAppSettingsFields } from './WhatsAppSettingsFields';
import { normalizeWhatsAppSettings, validateWhatsAppSettings } from './draft';

/**
 * `platform.settingsPanel` of the whatsapp module (Plataforma → clínica → Módulos): the clinic's
 * live account state (from `publicState`, no secrets) and the same settings editor the clinic
 * admin uses, over the platform's draft. Credentials stay with the clinic admin (A.7).
 */
export function WhatsAppPlatformSettingsPanel({ settings, onChange, state }: PlatformSettingsPanelProps) {
  const t = useT();
  const value = useMemo(() => normalizeWhatsAppSettings(settings), [settings]);
  const errors = useMemo(() => validateWhatsAppSettings(value), [value]);
  const connected = state?.connected === true;
  const phone = typeof state?.displayPhone === 'string' ? state.displayPhone : null;
  return (
    <div className="flex flex-col gap-4">
      {state === undefined ? null : connected ? (
        <Notice tone="success" title={t('whatsapp.platform.connected')}>
          {phone ? t('whatsapp.platform.connectedPhone', { phone }) : null}
        </Notice>
      ) : (
        <Notice tone="warning" title={t('whatsapp.platform.notConnected')}>
          {t('whatsapp.platform.notConnectedHint')}
        </Notice>
      )}
      <p className="text-[0.875rem] leading-relaxed text-text-muted">{t('whatsapp.platform.intro')}</p>
      <WhatsAppSettingsFields value={value} onChange={onChange} errors={errors} plain />
    </div>
  );
}
