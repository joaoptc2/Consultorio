import { describe, expect, it } from 'vitest';

/**
 * PW10: search fields are ~200–270px wide on a 375px phone. Long placeholders were cut mid-word
 * (“Buscar por nome, e-mail ou telefo”); the field's accessible name keeps the full sentence.
 * Guard: every placeholder of a search input (`type="search"` or the Search icon) fits 30 characters.
 */
const MAX_PLACEHOLDER = 30;

const sources = import.meta.glob(['/src/**/*.tsx', '!/src/**/*.test.tsx'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const dictionaries = import.meta.glob(['/src/core/i18n/pt-BR*.ts', '/src/modules/*/i18n.ts'], { query: '?raw', import: 'default', eager: true }) as Record<
  string,
  string
>;

const strings = new Map<string, string>();
for (const raw of Object.values(dictionaries)) {
  for (const m of raw.matchAll(/^\s*'([\w.-]+)':\s*'((?:[^'\\]|\\.)*)',?\s*$/gm)) strings.set(m[1]!, m[2]!);
}

function searchPlaceholders(): { file: string; key: string; text: string | undefined }[] {
  const out: { file: string; key: string; text: string | undefined }[] = [];
  for (const [file, raw] of Object.entries(sources)) {
    for (const m of raw.matchAll(/<(?:Input|input)\b[\s\S]*?\/>/g)) {
      const tag = m[0];
      if (!/type="search"|leftIcon=\{Search\}/.test(tag)) continue;
      const key = /placeholder=\{t\('([\w.-]+)'/.exec(tag)?.[1];
      if (key) out.push({ file, key, text: strings.get(key) });
    }
  }
  return out;
}

describe('search placeholders', () => {
  it('finds the search fields and their pt-BR texts', () => {
    const found = searchPlaceholders();
    expect(found.length).toBeGreaterThanOrEqual(8);
    for (const f of found) expect(f.text, `${f.file}: ${f.key}`).toBeDefined();
  });

  it(`fit ${MAX_PLACEHOLDER} characters (a 375px screen)`, () => {
    const long = searchPlaceholders().filter((f) => (f.text ?? '').length > MAX_PLACEHOLDER);
    expect(long.map((f) => `${f.file}: ${f.key} = “${f.text}”`)).toEqual([]);
  });
});
