import { describe, expect, it } from 'vitest';
import { ICON_INITIALS_COPY_KEY, ThemeConfigSchema, iconInitials } from './index.js';

/** Shared by the API icon generator and the appearance editor preview (WL-6). */
describe('iconInitials', () => {
  const theme = (brand: { name: string; shortName: string }, copy: Record<string, string> = {}) =>
    ThemeConfigSchema.parse({ brand, copy });

  it('uses the first letter of the first two words of the short name', () => {
    expect(iconInitials(theme({ name: 'Clínica Aurora', shortName: 'Aurora' }))).toBe('A');
    expect(iconInitials(theme({ name: 'Fadel Clinic', shortName: 'fadel clinic' }))).toBe('FC');
    expect(iconInitials(theme({ name: 'Bela', shortName: 'Ética-Estética' }))).toBe('ÉE');
  });

  it('honours the theme.copy override (max 3 characters, upper case)', () => {
    expect(iconInitials(theme({ name: 'Noir', shortName: 'Noir' }, { [ICON_INITIALS_COPY_KEY]: ' nés ' }))).toBe('NÉS');
    expect(iconInitials(theme({ name: 'Noir', shortName: 'Noir' }, { [ICON_INITIALS_COPY_KEY]: 'abcdef' }))).toBe('ABC');
  });

  it('falls back to the brand name, then to a dot', () => {
    expect(iconInitials({ copy: {}, brand: { ...theme({ name: 'Clínica Sol', shortName: 'x' }).brand, shortName: '' } })).toBe('CS');
    expect(iconInitials({ copy: {}, brand: { ...theme({ name: 'a', shortName: 'a' }).brand, name: '—', shortName: '' } })).toBe('•');
  });
});
