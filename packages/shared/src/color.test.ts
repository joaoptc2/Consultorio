import { describe, expect, it } from 'vitest';
import { contrastRatio, isDarkColor, mixOklab, parseColor, relativeLuminance, toHex } from './color.js';
import { DEFAULT_THEME_COLORS, EVENT_TEXT_COLORS, defaultTheme, themeColorScheme, themeToCssVars } from './theme.js';

describe('color', () => {
  it('parses hex, rgb() and hsl()', () => {
    expect(parseColor('#fff')).toEqual([255, 255, 255]);
    expect(parseColor('#0E0F12')).toEqual([14, 15, 18]);
    expect(parseColor('#0E0F12CC')).toEqual([14, 15, 18]);
    expect(parseColor('rgb(10, 20, 30)')).toEqual([10, 20, 30]);
    expect(parseColor('rgba(10 20 30 / 0.5)')).toEqual([10, 20, 30]);
    expect(parseColor('hsl(0 0% 0%)')).toEqual([0, 0, 0]);
    expect(toHex(parseColor('hsl(0, 100%, 50%)')!)).toBe('#FF0000');
    expect(parseColor('red')).toBeNull();
  });

  it('computes WCAG luminance and contrast', () => {
    expect(relativeLuminance([255, 255, 255])).toBeCloseTo(1);
    expect(contrastRatio('#000', '#FFFFFF')).toBe(21);
    expect(contrastRatio('hsl(0 0% 0%)', '#FFFFFF')).toBe(21);
    expect(contrastRatio('nope', '#FFF')).toBeNull();
  });

  it('mixes like CSS color-mix(in oklab)', () => {
    expect(mixOklab('#000000', 100, '#FFFFFF')).toBe('#000000');
    expect(mixOklab('#000000', 0, '#FFFFFF')).toBe('#FFFFFF');
    // Mid-point in oklab of black and white is L=0.5 → sRGB 99 (#636363).
    expect(mixOklab('#000000', 50, '#FFFFFF')).toBe('#636363');
  });

  it('tells dark from light backgrounds', () => {
    expect(isDarkColor('#0E0F12')).toBe(true);
    expect(isDarkColor('#121414')).toBe(true);
    expect(isDarkColor('#F3F3F1')).toBe(false);
    expect(isDarkColor('#F6F4EF')).toBe(false);
    expect(isDarkColor('invalid')).toBe(false);
  });
});

describe('themeColorScheme', () => {
  it('follows the background and is exposed as --jr-color-scheme', () => {
    expect(themeColorScheme(defaultTheme)).toBe('light');
    const noir = { ...defaultTheme, colors: { ...defaultTheme.colors, bg: '#0E0F12', text: '#F2EEE6' } };
    expect(themeColorScheme(noir)).toBe('dark');
    expect(themeToCssVars(noir)['--jr-color-scheme']).toBe('dark');
    expect(themeToCssVars(defaultTheme)['--jr-color-scheme']).toBe('light');
  });
});

describe('EVENT_TEXT_COLORS', () => {
  it('keeps the prototype agenda event texts readable', () => {
    for (const spec of EVENT_TEXT_COLORS) {
      const fg = mixOklab(DEFAULT_THEME_COLORS[spec.mix], spec.weight, DEFAULT_THEME_COLORS[spec.base])!;
      expect(contrastRatio(fg, DEFAULT_THEME_COLORS[spec.bg])).toBeGreaterThanOrEqual(spec.min);
    }
  });
});
