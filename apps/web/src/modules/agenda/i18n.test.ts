/**
 * Every `agenda.*` string literal used by the module's source must exist in the dictionary
 * (dynamic keys are expanded with the API enums). Catches typos and forgotten strings.
 */
import {
  AGENDA_APPOINTMENT_KINDS,
  AGENDA_APPOINTMENT_STATUSES,
  AGENDA_GOOGLE_CONNECTION_STATUSES,
  AGENDA_GOOGLE_OVERALL_STATES,
  AGENDA_GOOGLE_PRIVACY_MODES,
  AGENDA_LOCATION_KINDS,
  PERMISSIONS,
} from '@jornada/shared';
import { describe, expect, it } from 'vitest';
import { GOOGLE_ERROR_REASONS } from './hooks/googleCallback';
import { agendaMessages } from './i18n';

const SOURCES = import.meta.glob(['./**/*.{ts,tsx}', '!./**/*.test.{ts,tsx}', '!./test/**', '!./i18n.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** Literals that look like keys but are ids or permissions. */
const NOT_KEYS = new Set<string>([
  ...PERMISSIONS.filter((p) => p.startsWith('agenda.')),
  'agenda.appointments',
  'agenda.calendar',
  'agenda.consultationsToday',
  'agenda.next',
  'agenda.settings',
  'agenda.surgeriesNextWeek',
  'agenda.today',
]);

const WEEKDAYS = ['0', '1', '2', '3', '4', '5', '6'];
const EXPANSIONS: Record<string, readonly string[]> = {
  'agenda.google.chip.': AGENDA_GOOGLE_OVERALL_STATES.filter((s) => s !== 'not_configured'),
  'agenda.google.error.': GOOGLE_ERROR_REASONS,
  'agenda.google.link.': ['ok', 'pending', 'error'],
  'agenda.kind.': AGENDA_APPOINTMENT_KINDS,
  'agenda.reschedule.period.': ['morning', 'afternoon', 'evening', 'weekdays', 'saturday'],
  'agenda.settings.google.overall.': AGENDA_GOOGLE_OVERALL_STATES,
  'agenda.settings.google.status.': AGENDA_GOOGLE_CONNECTION_STATUSES,
  'agenda.settings.locations.kind.': AGENDA_LOCATION_KINDS,
  'agenda.settings.privacy.': AGENDA_GOOGLE_PRIVACY_MODES,
  'agenda.status.': AGENDA_APPOINTMENT_STATUSES,
  'agenda.weekday.': WEEKDAYS,
  'agenda.weekdayLong.': WEEKDAYS,
};

function collect() {
  const staticKeys = new Map<string, string>();
  const pluralKeys = new Map<string, string>();
  const templates = new Map<string, string>();
  for (const [rel, text] of Object.entries(SOURCES)) {
    for (const m of text.matchAll(/t\.plural\(\s*'(agenda\.[\w.]+)'/g)) pluralKeys.set(m[1]!, rel);
    for (const m of text.matchAll(/'(agenda\.[\w.]+)'/g)) {
      const key = m[1]!;
      if (!NOT_KEYS.has(key)) staticKeys.set(key, rel);
    }
    for (const m of text.matchAll(/`(agenda\.[\w.]*\$\{[^`]*)`/g)) templates.set(m[1]!, rel);
  }
  for (const key of pluralKeys.keys()) staticKeys.delete(key);
  return { staticKeys, pluralKeys, templates };
}

describe('agenda i18n', () => {
  const { staticKeys, pluralKeys, templates } = collect();

  it('finds keys in the sources', () => {
    expect(staticKeys.size).toBeGreaterThan(200);
    expect(pluralKeys.size).toBeGreaterThan(3);
  });

  it('has every static key', () => {
    const missing = [...staticKeys].filter(([key]) => agendaMessages[key] === undefined).map(([key, file]) => `${key} (${file})`);
    expect(missing).toEqual([]);
  });

  it('has .one and .other for every plural key', () => {
    const missing = [...pluralKeys]
      .filter(([key]) => agendaMessages[`${key}.one`] === undefined || agendaMessages[`${key}.other`] === undefined)
      .map(([key, file]) => `${key} (${file})`);
    expect(missing).toEqual([]);
  });

  it('has every expansion of template-literal keys', () => {
    const missing: string[] = [];
    for (const [template, file] of templates) {
      const prefix = template.slice(0, template.indexOf('${'));
      const suffix = template.slice(template.lastIndexOf('}') + 1);
      const values = EXPANSIONS[prefix];
      if (!values) {
        missing.push(`no expansion for ${template} (${file})`);
        continue;
      }
      for (const value of values) {
        const key = `${prefix}${value}${suffix}`;
        if (agendaMessages[key] === undefined) missing.push(`${key} (${file})`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('keeps every key inside the agenda namespace and never empty', () => {
    for (const [key, value] of Object.entries(agendaMessages)) {
      expect(key.startsWith('agenda.')).toBe(true);
      expect(value.trim()).not.toBe('');
    }
  });

  it('provides the reminder copy the API reads', () => {
    expect(agendaMessages['agenda.reminder.text']).toContain('{');
  });
});
