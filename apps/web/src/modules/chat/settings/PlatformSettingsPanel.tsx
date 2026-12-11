import { useMemo } from 'react';
import { useT } from '@/core/i18n';
import type { PlatformSettingsPanelProps } from '@/core/modules';
import { ChatSettingsFields } from './ChatSettingsFields';
import { normalizeChatSettings, validateChatSettings } from './draft';

/**
 * `platform.settingsPanel` of the chat module (Plataforma → clínica → Módulos): the same editor
 * the clinic admin uses, over the platform's draft (the core panel owns saving). Runs without a
 * tenant context, so the automatic team name is described instead of resolved.
 */
export function ChatPlatformSettingsPanel({ settings, onChange, errors: serverErrors }: PlatformSettingsPanelProps) {
  const t = useT();
  const value = useMemo(() => normalizeChatSettings(settings), [settings]);
  // Server errors of the last refused save (core panel), then the live client-side checks.
  const errors = useMemo(() => ({ ...serverErrors, ...validateChatSettings(value) }), [value, serverErrors]);
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[0.875rem] leading-relaxed text-text-muted">{t('chat.settings.platformIntro')}</p>
      <ChatSettingsFields value={value} onChange={onChange} errors={errors} plain />
    </div>
  );
}
