import type { WhatsAppInviteExtension } from '@jornada/shared';
import type { AuthInviteFieldsSlotProps } from '@/core/modules';
import { useT } from '@/core/i18n';
import { useModuleSettings } from '@/core/modules';
import { Checkbox } from '@/core/ui';
import { usePublicConsentText } from '../hooks/queries';
import { displayPhone, unbreakablePhone } from '../lib/format';

/**
 * Slot `auth.invite.fields`: optional WhatsApp opt-in on the invite page, UNCHECKED by default and
 * separate from the terms (LGPD: specific, informed consent). Only for patients with a phone while
 * the clinic has a connected number. The value (`extensions.whatsapp`) carries the text version
 * and hash that were shown.
 */
export function InviteOptIn({ role, phoneE164, values, setValue, disabled }: AuthInviteFieldsSlotProps) {
  const t = useT();
  const settings = useModuleSettings<{ connected?: boolean; displayPhone?: string | null }>('whatsapp');
  const show = role === 'patient' && !!phoneE164 && settings.connected === true;
  const query = usePublicConsentText(show);
  const text = query.data?.available ? query.data.text : null;
  if (!show || !text) return null;
  const checked = (values.whatsapp as WhatsAppInviteExtension | undefined)?.optIn === true;

  return (
    <div className="flex flex-col gap-2">
      <Checkbox
        checked={checked}
        disabled={disabled}
        size="lg"
        onChange={(e) =>
          setValue('whatsapp', e.target.checked ? ({ optIn: true, textVersion: text.version, textSha256: text.sha256 } satisfies WhatsAppInviteExtension) : undefined)
        }
        label={t('whatsapp.invite.label')}
        description={t('whatsapp.invite.description', { phone: unbreakablePhone(displayPhone(phoneE164)) })}
      />
      <details className="ml-9 rounded-input bg-surface-muted px-3 py-2 text-[0.8125rem] leading-relaxed">
        <summary className="cursor-pointer font-semibold">{t('whatsapp.invite.readText')}</summary>
        <p className="mt-2 whitespace-pre-line">{text.text}</p>
      </details>
    </div>
  );
}
