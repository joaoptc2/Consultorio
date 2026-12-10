import { describe, expect, it } from 'vitest';
import {
  ThemeConfigSchema,
  buildGoogleFontsUrl,
  cssVarsToString,
  deepMerge,
  defaultTheme,
  googleFontsHref,
  mergeTheme,
  parseThemeSafe,
  themeToCssVars,
} from './theme.js';
import { MODULE_CATALOG, MODULE_KEYS, sortModulesByDependencies } from './modules.js';
import { PERMISSIONS, ROLE_PERMISSIONS, hasPermission } from './roles.js';
import { normalizeCpf, PhoneSchema } from './dto/index.js';

describe('ThemeConfigSchema defaults', () => {
  it('produces the prototype look with a neutral brand', () => {
    expect(defaultTheme.colors.bg).toBe('#F3F3F1');
    expect(defaultTheme.colors.primary).toBe('#2B302E');
    expect(defaultTheme.colors.accent).toBe('#C0592E');
    expect(defaultTheme.shape.radiusCard).toBe(22);
    expect(defaultTheme.shape.radiusControl).toBe(999);
    expect(defaultTheme.typography.fontSans).toContain('Montserrat');
    expect(defaultTheme.brand.wordmark.letterSpacing).toBe('0.32em');
    expect(defaultTheme.brand.name).not.toMatch(/fadel/i);
    expect(defaultTheme.copy).toEqual({});
  });

  it('fills nested defaults when only part of a section is given', () => {
    const t = ThemeConfigSchema.parse({ colors: { primary: '#112233' }, brand: { name: 'Clínica X' } });
    expect(t.colors.primary).toBe('#112233');
    expect(t.colors.bg).toBe('#F3F3F1');
    expect(t.brand.name).toBe('Clínica X');
    expect(t.brand.wordmark.uppercase).toBe(true);
  });

  it('rejects values that could inject CSS/HTML', () => {
    expect(ThemeConfigSchema.safeParse({ colors: { bg: 'red;}</style><script>' } }).success).toBe(false);
    expect(ThemeConfigSchema.safeParse({ typography: { fontSans: 'Arial;}body{display:none' } }).success).toBe(false);
    expect(ThemeConfigSchema.safeParse({ typography: { googleFontsUrl: 'https://evil.example/x.css' } }).success).toBe(
      false,
    );
    expect(ThemeConfigSchema.safeParse({ brand: { name: '<b>x</b>' } }).success).toBe(false);
  });

  it('accepts rgb()/hsl() colors and null googleFontsUrl', () => {
    const t = ThemeConfigSchema.parse({
      colors: { accent: 'rgb(10, 20, 30)', info: 'hsl(220 40% 30%)' },
      typography: { googleFontsUrl: null },
    });
    expect(t.colors.accent).toBe('rgb(10, 20, 30)');
    expect(googleFontsHref(t)).toBeNull();
  });
});

describe('deepMerge / mergeTheme', () => {
  it('merges nested objects without mutating inputs', () => {
    const base = { a: { b: 1, c: 2 }, d: [1, 2], e: 'x' };
    const merged = deepMerge(base, { a: { c: 3 }, d: [9] });
    expect(merged).toEqual({ a: { b: 1, c: 3 }, d: [9], e: 'x' });
    expect(base.a.c).toBe(2);
  });

  it('ignores undefined and prototype-pollution keys', () => {
    const merged = deepMerge({ a: 1 } as Record<string, unknown>, JSON.parse('{"__proto__":{"polluted":true},"a":2}'));
    expect(merged).toEqual({ a: 2 });
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(deepMerge({ a: 1, b: 2 }, { a: undefined })).toEqual({ a: 1, b: 2 });
  });

  it('mergeTheme validates the result', () => {
    const t = mergeTheme(defaultTheme, { colors: { accent: '#000000' }, shape: { radiusCard: 8 } });
    expect(t.colors.accent).toBe('#000000');
    expect(t.colors.bg).toBe(defaultTheme.colors.bg);
    expect(t.shape.radiusCard).toBe(8);
    expect(() => mergeTheme(defaultTheme, { colors: { accent: 'nope' } })).toThrow();
  });
});

describe('parseThemeSafe', () => {
  it('falls back to defaults for invalid sections only', () => {
    const t = parseThemeSafe({ colors: { bg: 'invalid', primary: '#123456' }, brand: { name: 'Clínica Y' } });
    expect(t.brand.name).toBe('Clínica Y');
    expect(t.colors.primary).toBe('#123456');
    expect(t.colors.bg).toBe(defaultTheme.colors.bg);
  });

  it('handles null / garbage', () => {
    expect(parseThemeSafe(null)).toEqual(defaultTheme);
    expect(parseThemeSafe('garbage')).toEqual(defaultTheme);
  });
});

describe('themeToCssVars', () => {
  it('emits --jr-* variables with kebab-case names and units', () => {
    const vars = themeToCssVars(defaultTheme);
    expect(vars['--jr-bg']).toBe('#F3F3F1');
    expect(vars['--jr-surface-muted']).toBe('#ECECE9');
    expect(vars['--jr-text-muted']).toBe('#6C706E');
    expect(vars['--jr-primary-fg']).toBe('#FFFFFF');
    expect(vars['--jr-event-consult-border']).toBeDefined();
    expect(vars['--jr-radius-card']).toBe('22px');
    expect(vars['--jr-radius-control']).toBe('999px');
    expect(vars['--jr-base-size']).toBe('16px');
    expect(vars['--jr-wordmark-letter-spacing']).toBe('0.32em');
    expect(vars['--jr-wordmark-transform']).toBe('uppercase');
    expect(Object.keys(vars).every((k) => k.startsWith('--jr-'))).toBe(true);
  });

  it('serializes to a :root block', () => {
    const css = cssVarsToString({ '--jr-bg': '#fff', '--jr-x': 'a;b}' });
    expect(css).toBe(':root{--jr-bg:#fff;--jr-x:ab}');
  });
});

describe('google fonts helpers', () => {
  it('returns the configured URL', () => {
    expect(googleFontsHref(defaultTheme)).toMatch(/^https:\/\/fonts\.googleapis\.com\/css2\?family=Montserrat/);
  });

  it('builds css2 URLs', () => {
    expect(buildGoogleFontsUrl([{ family: 'Playfair Display', weights: [700, 500] }, { family: 'Lato' }])).toBe(
      'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@500;700&family=Lato:wght@400;500;600;700&display=swap',
    );
    expect(buildGoogleFontsUrl([{ family: 'bad;family' }])).toBeNull();
  });
});

describe('catalog, roles and validators', () => {
  it('module catalog covers every key and sorts by dependencies', () => {
    for (const key of MODULE_KEYS) expect(MODULE_CATALOG[key].name.length).toBeGreaterThan(0);
    expect(sortModulesByDependencies(['agenda', 'journey'], { agenda: ['journey'] })).toEqual(['journey', 'agenda']);
    expect(() => sortModulesByDependencies(['chat', 'journey'], { chat: ['journey'], journey: ['chat'] })).toThrow(
      /cycle/,
    );
  });

  it('role permissions only reference declared permissions', () => {
    for (const perms of Object.values(ROLE_PERMISSIONS)) {
      for (const p of perms) expect(PERMISSIONS).toContain(p);
    }
    expect(hasPermission('admin', 'staff.write')).toBe(true);
    expect(hasPermission('staff', 'staff.write')).toBe(false);
    expect(hasPermission('patient', 'patients.read')).toBe(false);
    expect(hasPermission(null, 'patients.read')).toBe(false);
  });

  it('validates CPF and normalizes phones', () => {
    expect(normalizeCpf('529.982.247-25')).toBe('52998224725');
    expect(normalizeCpf('111.111.111-11')).toBeNull();
    expect(normalizeCpf('123')).toBeNull();
    expect(PhoneSchema.parse('(11) 98888-7777')).toBe('11988887777');
    expect(PhoneSchema.parse('+55 11 98888-7777')).toBe('+5511988887777');
    expect(PhoneSchema.parse('')).toBeNull();
    expect(PhoneSchema.safeParse('123').success).toBe(false);
  });
});
