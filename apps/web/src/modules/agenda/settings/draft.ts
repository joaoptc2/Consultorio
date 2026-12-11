/**
 * Module settings editor state (pure): normalizes whatever the API/platform returns into a full
 * draft with defaults, validates it and builds the PUT patch with only the clinic-editable keys.
 */
import { AGENDA_CLINIC_EDITABLE_SETTINGS, AGENDA_GOOGLE_PRIVACY_MODES, type AgendaGooglePrivacy } from '@jornada/shared';
import type { Translate } from '@/core/i18n';
import { parseTimeOfDay } from '../lib/time';

export interface AgendaSettingsDraft {
  weekDays: number[];
  dayStart: string;
  dayEnd: string;
  slotMinutes: number;
  reminderHoursBefore: number[];
  googleEventPrivacy: AgendaGooglePrivacy;
  patientCanReschedule: boolean;
}

export const AGENDA_SETTINGS_DEFAULTS: AgendaSettingsDraft = {
  weekDays: [1, 2, 3, 4, 5, 6],
  dayStart: '07:00',
  dayEnd: '19:00',
  slotMinutes: 30,
  reminderHoursBefore: [24],
  googleEventPrivacy: 'name_and_type',
  patientCanReschedule: true,
};

export const SLOT_OPTIONS = [5, 10, 15, 20, 30, 45, 60] as const;
/** Reminder presets (hours before). */
export const REMINDER_OPTIONS = [2, 4, 12, 24, 48, 72, 168] as const;
export const MAX_REMINDERS = 4;
/** Monday first (clinic week), `Date.getDay()` numbers. */
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

function intList(value: unknown, min: number, max: number): number[] | null {
  if (!Array.isArray(value)) return null;
  const out = value.filter((v): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max);
  return [...new Set(out)];
}

export function normalizeAgendaSettings(raw: unknown): AgendaSettingsDraft {
  const s = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const weekDays = intList(s.weekDays, 0, 6);
  const reminders = intList(s.reminderHoursBefore, 1, 14 * 24);
  return {
    weekDays: weekDays ? weekDays.sort((a, b) => a - b) : AGENDA_SETTINGS_DEFAULTS.weekDays,
    dayStart: typeof s.dayStart === 'string' && TIME_RE.test(s.dayStart) ? s.dayStart : AGENDA_SETTINGS_DEFAULTS.dayStart,
    dayEnd: typeof s.dayEnd === 'string' && TIME_RE.test(s.dayEnd) ? s.dayEnd : AGENDA_SETTINGS_DEFAULTS.dayEnd,
    slotMinutes: typeof s.slotMinutes === 'number' && s.slotMinutes >= 5 && s.slotMinutes <= 240 ? s.slotMinutes : AGENDA_SETTINGS_DEFAULTS.slotMinutes,
    reminderHoursBefore: reminders ? reminders.sort((a, b) => b - a) : AGENDA_SETTINGS_DEFAULTS.reminderHoursBefore,
    googleEventPrivacy: (AGENDA_GOOGLE_PRIVACY_MODES as readonly string[]).includes(s.googleEventPrivacy as string)
      ? (s.googleEventPrivacy as AgendaGooglePrivacy)
      : AGENDA_SETTINGS_DEFAULTS.googleEventPrivacy,
    patientCanReschedule: typeof s.patientCanReschedule === 'boolean' ? s.patientCanReschedule : AGENDA_SETTINGS_DEFAULTS.patientCanReschedule,
  };
}

export type AgendaSettingsErrors = Partial<Record<'weekDays' | 'dayStart' | 'dayEnd' | 'reminderHoursBefore', string>>;

export function validateAgendaSettings(
  draft: AgendaSettingsDraft,
  messages: { weekDays: string; time: string; endBeforeStart: string; remindersMax: string },
): AgendaSettingsErrors {
  const errors: AgendaSettingsErrors = {};
  if (draft.weekDays.length === 0) errors.weekDays = messages.weekDays;
  if (!TIME_RE.test(draft.dayStart)) errors.dayStart = messages.time;
  if (!TIME_RE.test(draft.dayEnd)) errors.dayEnd = messages.time;
  else if (TIME_RE.test(draft.dayStart) && parseTimeOfDay(draft.dayEnd) <= parseTimeOfDay(draft.dayStart)) errors.dayEnd = messages.endBeforeStart;
  if (draft.reminderHoursBefore.length > MAX_REMINDERS) errors.reminderHoursBefore = messages.remindersMax;
  return errors;
}

function sameList(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && [...a].sort().every((v, i) => v === [...b].sort()[i]);
}

/** PUT body with the editable keys that differ from `saved` (empty = nothing changed). */
export function settingsPatch(draft: AgendaSettingsDraft, saved: AgendaSettingsDraft, editable: readonly string[] = AGENDA_CLINIC_EDITABLE_SETTINGS): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(draft) as (keyof AgendaSettingsDraft)[]) {
    if (!editable.includes(key)) continue;
    const a = draft[key];
    const b = saved[key];
    const equal = Array.isArray(a) && Array.isArray(b) ? sameList(a, b) : a === b;
    if (!equal) patch[key] = a;
  }
  return patch;
}

/** "24 horas", "2 dias", "1 semana" for a reminder preset. */
export function reminderLabel(t: Translate, hours: number): string {
  if (hours % 168 === 0) return t.plural('agenda.settings.hours.weeks', hours / 168);
  if (hours >= 48 && hours % 24 === 0) return t.plural('agenda.settings.hours.days', hours / 24);
  return t.plural('agenda.settings.hours.hours', hours);
}
