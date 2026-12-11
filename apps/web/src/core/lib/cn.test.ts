import { describe, expect, it } from 'vitest';
import indexCss from '@/index.css?raw';
import { THEME_TOKENS, cn } from './cn';

describe('cn()', () => {
  it('joins conditional classes like clsx', () => {
    expect(cn('a', false && 'b', null, undefined, ['c', { d: true, e: false }])).toBe('a c d');
  });

  it('lets the last class of a group win for the custom radius tokens', () => {
    expect(cn('rounded-full', 'rounded-card')).toBe('rounded-card');
    expect(cn('rounded-card', 'rounded-input')).toBe('rounded-input');
    expect(cn('rounded-control', 'rounded-[0.75rem]')).toBe('rounded-[0.75rem]');
    expect(cn('rounded-input', 'rounded-full')).toBe('rounded-full');
  });

  it('resolves theme colors, spacing and font sizes', () => {
    expect(cn('px-2.5 py-0.5', 'px-3')).toBe('py-0.5 px-3');
    expect(cn('bg-accent-soft text-accent', 'bg-primary text-primary-fg')).toBe('bg-primary text-primary-fg');
    expect(cn('text-text', 'text-text-muted')).toBe('text-text-muted');
    expect(cn('bg-warning-soft text-warning-ink', 'text-danger-ink')).toBe('bg-warning-soft text-danger-ink');
    expect(cn('text-accent-ink', 'text-sm')).toBe('text-accent-ink text-sm');
    expect(cn('bg-surface', 'bg-surface-muted')).toBe('bg-surface-muted');
    expect(cn('text-xs', 'text-[0.6875rem]')).toBe('text-[0.6875rem]');
    expect(cn('border border-border', 'border-event-consult-border')).toBe('border border-event-consult-border');
  });

  it('keeps a theme color next to a font size (different groups)', () => {
    expect(cn('text-accent', 'text-sm')).toBe('text-accent text-sm');
    expect(cn('text-event-surgery-fg', 'text-xs')).toBe('text-event-surgery-fg text-xs');
  });

  it('treats the theme fonts as one group, separate from font weight', () => {
    expect(cn('font-heading', 'font-sans')).toBe('font-sans');
    expect(cn('font-bold', 'font-heading')).toBe('font-bold font-heading');
  });

  it('knows the custom xs breakpoint as a variant', () => {
    expect(cn('xs:grid-cols-2', 'xs:grid-cols-3')).toBe('xs:grid-cols-3');
  });

  it('lists every color and radius token declared in index.css', () => {
    const css = indexCss;
    const colors = [...css.matchAll(/--color-([a-z-]+):\s*var\(/g)].map((m) => m[1]);
    const radii = [...css.matchAll(/--radius-([a-z-]+):\s*var\(/g)].map((m) => m[1]);
    const fonts = [...css.matchAll(/--font-([a-z-]+):\s*var\(/g)].map((m) => m[1]);
    expect(colors.length).toBeGreaterThan(20);
    for (const c of colors) expect(THEME_TOKENS.color).toContain(c);
    expect([...radii].sort()).toEqual([...THEME_TOKENS.radius].sort());
    expect([...fonts].sort()).toEqual([...THEME_TOKENS.font].sort());
  });
});
