/**
 * Patient consent helpers: save with the text that was shown (version + SHA-256) and handle
 * `WHATSAPP_CONSENT_VERSION_CHANGED` (the clinic changed the text meanwhile → reload and ask again).
 */
import { WHATSAPP_ERROR_CODES, type WhatsAppMyConsentResponse } from '@jornada/shared';
import { useQueryClient } from '@tanstack/react-query';
import { errorMessage, isApiError } from '@/core/api';
import { useT } from '@/core/i18n';
import { readStorage, writeStorage } from '@/core/lib/storage';
import { useToast } from '@/core/ui';
import { whatsappKeys } from '../api';
import { useSaveMyWhatsAppConsent } from '../hooks/queries';

export function useDecideConsent() {
  const t = useT();
  const toast = useToast();
  const qc = useQueryClient();
  const save = useSaveMyWhatsAppConsent();
  const decide = async (data: WhatsAppMyConsentResponse, optIn: boolean): Promise<boolean> => {
    try {
      await save.mutateAsync(optIn ? { optIn: true, textVersion: data.text.version, textSha256: data.text.sha256 } : { optIn: false });
      toast.success(optIn ? t('whatsapp.patient.optedIn') : t('whatsapp.patient.optedOut'));
      return true;
    } catch (error) {
      if (isApiError(error) && error.code === WHATSAPP_ERROR_CODES.consentVersionChanged) {
        await qc.invalidateQueries({ queryKey: whatsappKeys.myConsent });
        toast.error(t('whatsapp.patient.textChanged'));
      } else {
        toast.error(t('whatsapp.patient.saveError'), errorMessage(error));
      }
      return false;
    }
  };
  return { decide, saving: save.isPending };
}

/** “Agora não” on the Home card is remembered on this device (the API records only decisions). */
const dismissKey = (userId: string) => `whatsapp.homeCard.dismissed.${userId}`;

export function isHomeCardDismissed(userId: string): boolean {
  return readStorage(dismissKey(userId)) === '1';
}

export function dismissHomeCard(userId: string): void {
  writeStorage(dismissKey(userId), '1');
}
