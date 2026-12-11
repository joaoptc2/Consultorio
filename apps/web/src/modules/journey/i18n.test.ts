/**
 * Every `journey.*` string literal used by the module's source must exist in the dictionary
 * (dynamic keys are expanded with the API enums). Catches typos and forgotten strings.
 */
import {
  JOURNEY_CASE_STATUSES,
  JOURNEY_EXAM_STATUSES,
  JOURNEY_FILE_PURPOSES,
  JOURNEY_HEADLINES,
  JOURNEY_STAGE_KINDS,
  JOURNEY_STAGE_STATUSES,
  JOURNEY_TASK_KINDS,
  JOURNEY_TASK_PHASES,
  PERMISSIONS,
} from '@jornada/shared';
import { describe, expect, it } from 'vitest';
import { journeyMessages } from './i18n';

/** Module sources as text (Vite raw imports; tests, fixtures and the dictionary itself excluded). */
const SOURCES = import.meta.glob(['./**/*.{ts,tsx}', '!./**/*.test.{ts,tsx}', '!./test/**', '!./i18n.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** Literals that look like keys but are ids, permissions or file purposes. */
const NOT_KEYS = new Set<string>([
  ...PERMISSIONS.filter((p) => p.startsWith('journey.')),
  ...Object.values(JOURNEY_FILE_PURPOSES),
  'journey.guidance',
  'journey.home',
  'journey.case',
  'journey.cases',
  'journey.pendingExams',
  'journey.surgeriesWeek',
  'journey.settings',
]);

/** Values each `${…}` placeholder can take in template-literal keys. */
const EXPANSIONS: Record<string, readonly string[]> = {
  'journey.cases.col.': ['patient', 'procedure', 'surgery', 'phase', 'nextStep'],
  'journey.cases.filter.': ['active', 'all', ...JOURNEY_CASE_STATUSES],
  'journey.cases.sort.': ['surgery_at', 'name', 'updated_at'],
  'journey.exam.status.': JOURNEY_EXAM_STATUSES,
  'journey.home.headline.': [...JOURNEY_HEADLINES, 'none'],
  'journey.overview.closed.': ['completed', 'cancelled'],
  'journey.phase.': JOURNEY_TASK_PHASES,
  'journey.stageKind.': JOURNEY_STAGE_KINDS,
  'journey.stagesCard.statusChanged.': ['auto', 'upcoming', 'done', 'skipped'],
  'journey.task.kind.': JOURNEY_TASK_KINDS,
  'journey.taskForm.kindHint.': JOURNEY_TASK_KINDS,
  'journey.timeline.status.': JOURNEY_STAGE_STATUSES,
};

function collect() {
  const staticKeys = new Map<string, string>();
  const pluralKeys = new Map<string, string>();
  const templates = new Map<string, string>();
  for (const [rel, text] of Object.entries(SOURCES)) {
    for (const m of text.matchAll(/t\.plural\(\s*'(journey\.[\w.]+)'/g)) pluralKeys.set(m[1]!, rel);
    for (const m of text.matchAll(/'(journey\.[\w.]+)'/g)) {
      const key = m[1]!;
      if (!NOT_KEYS.has(key) && !pluralKeys.has(key)) staticKeys.set(key, rel);
    }
    for (const m of text.matchAll(/`(journey\.[\w.${}]*\$\{[^`]*)`/g)) templates.set(m[1]!, rel);
  }
  for (const key of pluralKeys.keys()) staticKeys.delete(key);
  return { staticKeys, pluralKeys, templates };
}

describe('journey i18n', () => {
  const { staticKeys, pluralKeys, templates } = collect();

  it('finds keys in the sources', () => {
    expect(staticKeys.size).toBeGreaterThan(200);
    expect(pluralKeys.size).toBeGreaterThan(10);
  });

  it('has every static key', () => {
    const missing = [...staticKeys].filter(([key]) => journeyMessages[key] === undefined).map(([key, file]) => `${key} (${file})`);
    expect(missing).toEqual([]);
  });

  it('has .one and .other for every plural key', () => {
    const missing = [...pluralKeys]
      .filter(([key]) => journeyMessages[`${key}.one`] === undefined || journeyMessages[`${key}.other`] === undefined)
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
        if (journeyMessages[key] === undefined) missing.push(`${key} (${file})`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('keeps every key inside the journey namespace and never empty', () => {
    for (const [key, value] of Object.entries(journeyMessages)) {
      expect(key.startsWith('journey.')).toBe(true);
      expect(value.trim()).not.toBe('');
    }
  });
});
