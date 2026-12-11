/**
 * Module settings fields (shared by the clinic settings page and the platform panel): working
 * days and hours, slot size, automatic reminders, patient reschedule and the Google privacy mode.
 */
import { AGENDA_GOOGLE_PRIVACY_MODES } from '@jornada/shared';
import { useId } from 'react';
import { useT } from '@/core/i18n';
import { cn } from '@/core/lib/cn';
import { Input, Select, Switch } from '@/core/ui';
import { type AgendaSettingsDraft, type AgendaSettingsErrors, MAX_REMINDERS, REMINDER_OPTIONS, SLOT_OPTIONS, WEEKDAY_ORDER, reminderLabel } from './draft';

const toggleClasses = (active: boolean) =>
  cn(
    'inline-flex h-11 min-w-[3.25rem] items-center justify-center rounded-control border-[1.5px] px-3.5 text-[0.875rem] font-semibold transition-colors',
    active ? 'border-primary bg-primary text-primary-fg' : 'border-border bg-surface text-text hover:bg-surface-muted',
  );

export function AgendaSettingsFields({
  value,
  onChange,
  errors,
  section = 'all',
  disabled,
}: {
  value: AgendaSettingsDraft;
  onChange: (next: AgendaSettingsDraft) => void;
  errors: AgendaSettingsErrors;
  /** `hours`: days, hours, reminders, reschedule. `privacy`: Google privacy. `all`: both. */
  section?: 'all' | 'hours' | 'privacy';
  disabled?: boolean;
}) {
  const t = useT();
  const privacyName = useId();
  const set = <K extends keyof AgendaSettingsDraft>(key: K, v: AgendaSettingsDraft[K]) => onChange({ ...value, [key]: v });

  const toggleDay = (day: number) =>
    set('weekDays', (value.weekDays.includes(day) ? value.weekDays.filter((d) => d !== day) : [...value.weekDays, day]).sort((a, b) => a - b));
  const toggleReminder = (hours: number) => {
    const has = value.reminderHoursBefore.includes(hours);
    if (!has && value.reminderHoursBefore.length >= MAX_REMINDERS) return;
    set('reminderHoursBefore', (has ? value.reminderHoursBefore.filter((h) => h !== hours) : [...value.reminderHoursBefore, hours]).sort((a, b) => b - a));
  };
  const reminderPresets = [...new Set([...REMINDER_OPTIONS, ...value.reminderHoursBefore])].sort((a, b) => a - b);

  return (
    <div className="flex flex-col gap-6">
      {section !== 'privacy' ? (
        <>
          <fieldset className="flex flex-col gap-2" disabled={disabled}>
            <legend className="mb-1 text-sm font-semibold text-text">{t('agenda.settings.hours.weekDays')}</legend>
            <div className="flex flex-wrap gap-2">
              {WEEKDAY_ORDER.map((day) => {
                const active = value.weekDays.includes(day);
                return (
                  <button
                    key={day}
                    type="button"
                    aria-pressed={active}
                    aria-label={t(`agenda.weekdayLong.${day}`)}
                    onClick={() => toggleDay(day)}
                    className={toggleClasses(active)}
                  >
                    {t(`agenda.weekday.${day}`)}
                  </button>
                );
              })}
            </div>
            {errors.weekDays ? <p className="text-[0.8125rem] font-medium text-danger-ink">{errors.weekDays}</p> : null}
          </fieldset>

          <div className="grid gap-4 sm:grid-cols-3">
            <Input
              type="time"
              label={t('agenda.settings.hours.dayStart')}
              value={value.dayStart}
              onChange={(event) => set('dayStart', event.target.value)}
              error={errors.dayStart}
              disabled={disabled}
              step={300}
            />
            <Input
              type="time"
              label={t('agenda.settings.hours.dayEnd')}
              value={value.dayEnd}
              onChange={(event) => set('dayEnd', event.target.value)}
              error={errors.dayEnd}
              disabled={disabled}
              step={300}
            />
            <Select
              label={t('agenda.settings.hours.slotMinutes')}
              options={[...new Set([...SLOT_OPTIONS, value.slotMinutes])]
                .sort((a, b) => a - b)
                .map((minutes) => ({ value: String(minutes), label: t('agenda.settings.hours.slotOption', { minutes }) }))}
              value={String(value.slotMinutes)}
              onChange={(event) => set('slotMinutes', Number(event.target.value))}
              disabled={disabled}
            />
          </div>

          <fieldset className="flex flex-col gap-2" disabled={disabled}>
            <legend className="mb-1 text-sm font-semibold text-text">{t('agenda.settings.hours.reminders')}</legend>
            <p className="-mt-1 text-[0.8125rem] text-text-muted">{t('agenda.settings.hours.remindersHint')}</p>
            <div className="flex flex-wrap gap-2">
              {reminderPresets.map((hours) => {
                const active = value.reminderHoursBefore.includes(hours);
                const full = !active && value.reminderHoursBefore.length >= MAX_REMINDERS;
                return (
                  <button
                    key={hours}
                    type="button"
                    aria-pressed={active}
                    disabled={full}
                    onClick={() => toggleReminder(hours)}
                    className={cn(toggleClasses(active), full && 'opacity-50')}
                  >
                    {t('agenda.settings.hours.reminderOption', { label: reminderLabel(t, hours) })}
                  </button>
                );
              })}
            </div>
            {errors.reminderHoursBefore ? <p className="text-[0.8125rem] font-medium text-danger-ink">{errors.reminderHoursBefore}</p> : null}
          </fieldset>

          <Switch
            label={t('agenda.settings.hours.patientCanReschedule')}
            description={t('agenda.settings.hours.patientCanRescheduleHint')}
            checked={value.patientCanReschedule}
            onCheckedChange={(checked) => set('patientCanReschedule', checked)}
            disabled={disabled}
          />
        </>
      ) : null}

      {section !== 'hours' ? (
        <fieldset className="flex flex-col gap-2" disabled={disabled}>
          <legend className={cn('mb-1 text-sm font-semibold text-text', section === 'privacy' && 'sr-only')}>{t('agenda.settings.privacy.title')}</legend>
          {section === 'all' ? <p className="-mt-1 text-[0.8125rem] text-text-muted">{t('agenda.settings.privacy.description')}</p> : null}
          <div className="flex flex-col gap-2">
            {AGENDA_GOOGLE_PRIVACY_MODES.map((mode) => {
              const id = `${privacyName}-${mode}`;
              const checked = value.googleEventPrivacy === mode;
              return (
                <label
                  key={mode}
                  htmlFor={id}
                  className={cn(
                    'flex cursor-pointer items-start gap-3 rounded-input border px-4 py-3 transition-colors',
                    checked ? 'border-primary bg-surface-muted' : 'border-border bg-surface hover:bg-surface-muted/60',
                  )}
                >
                  <input
                    id={id}
                    type="radio"
                    name={privacyName}
                    value={mode}
                    checked={checked}
                    onChange={() => set('googleEventPrivacy', mode)}
                    className="mt-1 size-4 shrink-0 accent-[var(--jr-primary)]"
                  />
                  <span className="min-w-0">
                    <span className="block text-[0.9375rem] font-semibold text-text">{t(`agenda.settings.privacy.${mode}`)}</span>
                    <span className="block text-[0.8125rem] text-text-muted">{t(`agenda.settings.privacy.${mode}Hint`)}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </fieldset>
      ) : null}
    </div>
  );
}
