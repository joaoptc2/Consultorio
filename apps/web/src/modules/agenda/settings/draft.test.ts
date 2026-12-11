import { describe, expect, it } from 'vitest';
import { createTranslator } from '@/core/i18n';
import { agendaMessages } from '../i18n';
import { AGENDA_SETTINGS_DEFAULTS, normalizeAgendaSettings, reminderLabel, settingsPatch, validateAgendaSettings } from './draft';

const t = createTranslator(agendaMessages);
const messages = { weekDays: 'weekDays', time: 'time', endBeforeStart: 'endBeforeStart', remindersMax: 'remindersMax' };

describe('normalizeAgendaSettings', () => {
  it('fills defaults for missing or malformed values', () => {
    expect(normalizeAgendaSettings(null)).toEqual(AGENDA_SETTINGS_DEFAULTS);
    expect(normalizeAgendaSettings({ weekDays: [6, 1, 1, 9, 'x'], dayStart: '7h', slotMinutes: 1, googleEventPrivacy: 'all' })).toEqual({
      ...AGENDA_SETTINGS_DEFAULTS,
      weekDays: [1, 6],
    });
  });

  it('sorts reminders from the earliest notice', () => {
    expect(normalizeAgendaSettings({ reminderHoursBefore: [2, 48, 24] }).reminderHoursBefore).toEqual([48, 24, 2]);
  });
});

describe('validateAgendaSettings', () => {
  it('requires a working day and a valid window', () => {
    expect(validateAgendaSettings({ ...AGENDA_SETTINGS_DEFAULTS, weekDays: [], dayStart: '18:00', dayEnd: '08:00' }, messages)).toEqual({
      weekDays: 'weekDays',
      dayEnd: 'endBeforeStart',
    });
    expect(validateAgendaSettings({ ...AGENDA_SETTINGS_DEFAULTS, reminderHoursBefore: [1, 2, 3, 4, 5] }, messages)).toEqual({ reminderHoursBefore: 'remindersMax' });
    expect(validateAgendaSettings(AGENDA_SETTINGS_DEFAULTS, messages)).toEqual({});
  });
});

describe('settingsPatch', () => {
  it('sends only changed clinic-editable keys (order of lists ignored)', () => {
    const saved = { ...AGENDA_SETTINGS_DEFAULTS, weekDays: [1, 2, 3] };
    expect(settingsPatch({ ...saved, weekDays: [3, 2, 1] }, saved)).toEqual({});
    expect(settingsPatch({ ...saved, dayEnd: '18:00', weekDays: [1, 2] }, saved)).toEqual({ dayEnd: '18:00', weekDays: [1, 2] });
    expect(settingsPatch({ ...saved, dayEnd: '18:00' }, saved, ['weekDays'])).toEqual({});
  });
});

describe('reminderLabel', () => {
  it('reads presets as hours, days or weeks', () => {
    expect(reminderLabel(t, 2)).toBe(t.plural('agenda.settings.hours.hours', 2));
    expect(reminderLabel(t, 24)).toBe(t.plural('agenda.settings.hours.hours', 24));
    expect(reminderLabel(t, 48)).toBe(t.plural('agenda.settings.hours.days', 2));
    expect(reminderLabel(t, 168)).toBe(t.plural('agenda.settings.hours.weeks', 1));
  });
});
