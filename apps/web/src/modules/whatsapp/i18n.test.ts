/**
 * Every `whatsapp.*` key used by the module's source exists in the dictionary (dynamic keys
 * expanded with their possible values), plural keys have `.one`/`.other`, every clinic-editable
 * setting is labelled, and no dictionary entry is unused.
 */
import {
  PERMISSIONS,
  WHATSAPP_ACCOUNT_STATUSES,
  WHATSAPP_CLINIC_EDITABLE_SETTINGS,
  WHATSAPP_CONSENT_ACTIONS,
  WHATSAPP_CONSENT_METHODS,
  WHATSAPP_CONSENT_SOURCES,
  WHATSAPP_CONSENT_STATES,
  WHATSAPP_STAFF_TEMPLATE_KEYS,
  WHATSAPP_UNMATCHED_STATUSES,
} from '@jornada/shared';
import { describe, expect, it } from 'vitest';
import { whatsappMessages } from './i18n';
import { KNOWN_NAME_STATUSES, KNOWN_TEMPLATE_CATEGORIES, KNOWN_TEMPLATE_STATUSES, TEMPLATE_PARAM_IDS } from './lib/format';
import { CHECKLIST_STEPS } from './settings/ChecklistCard';

const SOURCES = import.meta.glob(['./**/*.{ts,tsx}', '!./**/*.test.{ts,tsx}', '!./test/**', '!./i18n.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** Literals that look like keys but are permissions, ids or storage keys. */
const NOT_KEYS = new Set<string>([
  ...PERMISSIONS.filter((p) => p.startsWith('whatsapp.')),
  'whatsapp.consent',
  'whatsapp.settings',
  'whatsapp.unmatched',
]);

const BOOLEAN_SETTINGS = ['staffRepliesViaWhatsapp', 'alsoPushInApp', 'appointmentReminders', 'journeyReminders', 'inviteViaWhatsapp', 'inboundMedia'];

const EXPANSIONS: Record<string, readonly string[]> = {
  'whatsapp.account.status.': WHATSAPP_ACCOUNT_STATUSES,
  'whatsapp.account.quality.': ['high', 'medium', 'low', 'unknown'],
  'whatsapp.account.nameStatus.': KNOWN_NAME_STATUSES,
  'whatsapp.checklist.': CHECKLIST_STEPS,
  'whatsapp.consent.badge.': WHATSAPP_CONSENT_STATES,
  'whatsapp.consent.history.': WHATSAPP_CONSENT_ACTIONS,
  'whatsapp.consent.method.': WHATSAPP_CONSENT_METHODS,
  'whatsapp.consent.source.': WHATSAPP_CONSENT_SOURCES,
  'whatsapp.settings.': BOOLEAN_SETTINGS,
  'whatsapp.template.': WHATSAPP_STAFF_TEMPLATE_KEYS,
  'whatsapp.template.blocked.': ['not_connected', 'no_phone', 'patient_unavailable', 'consent_required'],
  'whatsapp.template.param.': [...new Set(Object.values(TEMPLATE_PARAM_IDS).flat())],
  'whatsapp.templates.category.': KNOWN_TEMPLATE_CATEGORIES,
  'whatsapp.templates.status.': KNOWN_TEMPLATE_STATUSES,
  'whatsapp.unmatched.empty.': WHATSAPP_UNMATCHED_STATUSES,
  'whatsapp.unmatched.tab.': WHATSAPP_UNMATCHED_STATUSES,
  // localStorage key, not copy
  'whatsapp.homeCard.dismissed.': [],
};

function collect() {
  const staticKeys = new Map<string, string>();
  const pluralKeys = new Map<string, string>();
  const templates = new Map<string, string>();
  for (const [file, text] of Object.entries(SOURCES)) {
    for (const m of text.matchAll(/t\.plural\(\s*'(whatsapp\.[\w.]+)'/g)) pluralKeys.set(m[1]!, file);
    for (const m of text.matchAll(/'(whatsapp\.[\w.]+)'/g)) if (!NOT_KEYS.has(m[1]!)) staticKeys.set(m[1]!, file);
    for (const m of text.matchAll(/`(whatsapp\.[\w.]*\$\{[^`]*?\}[\w.]*)`/g)) templates.set(m[1]!, file);
  }
  for (const key of pluralKeys.keys()) staticKeys.delete(key);
  return { staticKeys, pluralKeys, templates };
}

function expandTemplate(template: string): string[] | null {
  const prefix = template.slice(0, template.indexOf('${'));
  const suffix = template.slice(template.lastIndexOf('}') + 1);
  const values = EXPANSIONS[prefix];
  return values ? values.map((value) => `${prefix}${value}${suffix}`) : null;
}

describe('whatsapp i18n', () => {
  const { staticKeys, pluralKeys, templates } = collect();

  it('finds keys in the sources', () => {
    expect(staticKeys.size).toBeGreaterThan(250);
    expect(pluralKeys.size).toBeGreaterThanOrEqual(3);
    expect(templates.size).toBeGreaterThanOrEqual(10);
  });

  it('has every static key', () => {
    const missing = [...staticKeys].filter(([key]) => whatsappMessages[key] === undefined).map(([key, file]) => `${key} (${file})`);
    expect(missing).toEqual([]);
  });

  it('has .one and .other for every plural key', () => {
    const missing = [...pluralKeys]
      .filter(([key]) => whatsappMessages[`${key}.one`] === undefined || whatsappMessages[`${key}.other`] === undefined)
      .map(([key, file]) => `${key} (${file})`);
    expect(missing).toEqual([]);
  });

  it('has every expansion of template-literal keys', () => {
    const missing: string[] = [];
    for (const [template, file] of templates) {
      const keys = expandTemplate(template);
      if (keys === null) missing.push(`no expansion for ${template} (${file})`);
      for (const key of keys ?? []) if (whatsappMessages[key] === undefined) missing.push(`${key} (${file})`);
    }
    expect(missing).toEqual([]);
  });

  it('labels every clinic-editable setting in pt-BR (whatsapp.settings.<key>)', () => {
    const missing = WHATSAPP_CLINIC_EDITABLE_SETTINGS.filter((key) => !whatsappMessages[`whatsapp.settings.${key}`]);
    expect(missing).toEqual([]);
  });

  it('has no unused entries', () => {
    const used = new Set<string>([...staticKeys.keys()]);
    for (const key of pluralKeys.keys()) used.add(`${key}.one`).add(`${key}.other`);
    for (const template of templates.keys()) for (const key of expandTemplate(template) ?? []) used.add(key);
    expect(Object.keys(whatsappMessages).filter((key) => !used.has(key))).toEqual([]);
  });

  it('does not promise free replies inside the 24 h window (Meta charges them after the monthly allowance since 1/10/2026)', () => {
    const pricing = whatsappMessages['whatsapp.templates.pricing']!;
    expect(pricing).not.toMatch(/não têm custo|sem custo|gratuitas?\b(?!.*franquia)/i);
    expect(pricing).toMatch(/franquia/);
  });

  it('keeps every key inside the whatsapp namespace and never empty', () => {
    for (const [key, value] of Object.entries(whatsappMessages)) {
      expect(key.startsWith('whatsapp.')).toBe(true);
      expect(value.trim()).not.toBe('');
    }
  });
});
