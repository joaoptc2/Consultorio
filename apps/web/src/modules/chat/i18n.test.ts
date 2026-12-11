/**
 * Every `chat.*` key used by the module's source exists in the dictionary (dynamic keys expanded
 * with their possible values), plural keys have `.one`/`.other`, and no dictionary entry is unused.
 */
import { CHAT_ATTACHMENT_PURPOSE, CHAT_CHANNELS, CHAT_WEEKDAYS, PERMISSIONS, STAFF_ROLES } from '@jornada/shared';
import { describe, expect, it } from 'vitest';
import { chatMessages } from './i18n';
import { INBOX_FILTERS } from './staff/InboxPage';

const SOURCES = import.meta.glob(['./**/*.{ts,tsx}', '!./**/*.test.{ts,tsx}', '!./test/**', '!./i18n.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

/** Literals that look like keys but are ids, permissions or file purposes. */
const NOT_KEYS = new Set<string>([
  ...PERMISSIONS.filter((p) => p.startsWith('chat.')),
  CHAT_ATTACHMENT_PURPOSE,
  'chat.messages',
  'chat.inbox',
  'chat.unread',
  'chat.unanswered',
  'chat.settings',
]);

const EXPANSIONS: Record<string, readonly string[]> = {
  'chat.weekday.': CHAT_WEEKDAYS,
  'chat.settings.notify.role.': STAFF_ROLES,
  'chat.channel.': CHAT_CHANNELS,
  'chat.channel.via.': CHAT_CHANNELS,
  'chat.inbox.filter.': INBOX_FILTERS,
  'chat.stats.byChannel.': CHAT_CHANNELS,
};

function collect() {
  const staticKeys = new Map<string, string>();
  const pluralKeys = new Map<string, string>();
  const templates = new Map<string, string>();
  for (const [file, text] of Object.entries(SOURCES)) {
    for (const m of text.matchAll(/t\.plural\(\s*'(chat\.[\w.]+)'/g)) pluralKeys.set(m[1]!, file);
    for (const m of text.matchAll(/'(chat\.[\w.]+)'/g)) if (!NOT_KEYS.has(m[1]!)) staticKeys.set(m[1]!, file);
    for (const m of text.matchAll(/`(chat\.[\w.]*\$\{[^`]*?\})`/g)) templates.set(m[1]!, file);
  }
  for (const key of pluralKeys.keys()) staticKeys.delete(key);
  return { staticKeys, pluralKeys, templates };
}

function expandTemplate(template: string): string[] {
  const prefix = template.slice(0, template.indexOf('${'));
  const suffix = template.slice(template.lastIndexOf('}') + 1);
  return (EXPANSIONS[prefix] ?? []).map((value) => `${prefix}${value}${suffix}`);
}

describe('chat i18n', () => {
  const { staticKeys, pluralKeys, templates } = collect();

  it('finds keys in the sources', () => {
    expect(staticKeys.size).toBeGreaterThan(150);
    expect(pluralKeys.size).toBeGreaterThanOrEqual(3);
    expect(templates.size).toBeGreaterThanOrEqual(5);
  });

  it('has every static key', () => {
    const missing = [...staticKeys].filter(([key]) => chatMessages[key] === undefined).map(([key, file]) => `${key} (${file})`);
    expect(missing).toEqual([]);
  });

  it('has .one and .other for every plural key', () => {
    const missing = [...pluralKeys]
      .filter(([key]) => chatMessages[`${key}.one`] === undefined || chatMessages[`${key}.other`] === undefined)
      .map(([key, file]) => `${key} (${file})`);
    expect(missing).toEqual([]);
  });

  it('has every expansion of template-literal keys', () => {
    const missing: string[] = [];
    for (const [template, file] of templates) {
      const keys = expandTemplate(template);
      if (keys.length === 0) missing.push(`no expansion for ${template} (${file})`);
      for (const key of keys) if (chatMessages[key] === undefined) missing.push(`${key} (${file})`);
    }
    expect(missing).toEqual([]);
  });

  it('has no unused entries', () => {
    const used = new Set<string>([...staticKeys.keys()]);
    for (const key of pluralKeys.keys()) used.add(`${key}.one`).add(`${key}.other`);
    for (const template of templates.keys()) for (const key of expandTemplate(template)) used.add(key);
    expect(Object.keys(chatMessages).filter((key) => !used.has(key))).toEqual([]);
  });

  it('keeps every key inside the chat namespace and never empty', () => {
    for (const [key, value] of Object.entries(chatMessages)) {
      expect(key.startsWith('chat.')).toBe(true);
      expect(value.trim()).not.toBe('');
    }
  });
});
