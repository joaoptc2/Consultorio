/**
 * `platform.settingsPanel` of the agenda (Plataforma → clínica → Módulos): the same settings
 * fields the clinic admin uses, over the platform draft (the core panel owns saving). Runs without
 * a tenant context — no tenant hooks here.
 */
import { useMemo } from 'react';
import { useT } from '@/core/i18n';
import { AgendaSettingsFields } from './AgendaSettingsFields';
import { type AgendaSettingsDraft, normalizeAgendaSettings, validateAgendaSettings } from './draft';

export function AgendaPlatformSettingsPanel({ settings, onChange }: { tenantId: string; settings: unknown; onChange(v: unknown): void }) {
  const t = useT();
  const value = useMemo(() => normalizeAgendaSettings(settings), [settings]);
  const errors = useMemo(
    () =>
      validateAgendaSettings(value, {
        weekDays: t('agenda.settings.hours.weekDaysRequired'),
        time: t('agenda.form.invalidTime'),
        endBeforeStart: t('agenda.settings.hours.endBeforeStart'),
        remindersMax: t('agenda.settings.hours.remindersMax'),
      }),
    [value, t],
  );
  const raw = settings && typeof settings === 'object' ? (settings as Record<string, unknown>) : {};
  return (
    <div className="flex flex-col gap-4">
      <p className="text-[0.875rem] leading-relaxed text-text-muted">{t('agenda.settings.platform.intro')}</p>
      <AgendaSettingsFields value={value} onChange={(next: AgendaSettingsDraft) => onChange({ ...raw, ...next })} errors={errors} />
    </div>
  );
}
