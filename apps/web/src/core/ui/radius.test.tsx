import { render } from '@testing-library/react';
import { Bell } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { Badge } from './Badge';
import { IconButton } from './IconButton';

/**
 * White label (WL-3): every corner radius must follow the tenant shape tokens
 * (`rounded-card` / `rounded-control` / `rounded-input`, or an arbitrary value derived from
 * `var(--jr-radius-*)` such as `rounded-[min(1.125rem,var(--jr-radius-card))]`). A theme with
 * radiusControl 0 must make buttons and chips square everywhere, modules included.
 *
 * The only literal radii allowed are shapes that do not belong to the clinic theme: the device
 * frame of the platform preview and the OS app-icon masks of the PWA icon previews.
 */
const ALLOWED_LITERALS: Record<string, string[]> = {
  'pages/platform/appearance/ThemePreview.tsx': ['rounded-[18px]', 'rounded-[46px]', 'rounded-[36px]'],
  'pages/platform/appearance/AssetsEditor.tsx': ['rounded-[1rem]', 'rounded-[1.1rem]', 'rounded-[0.5rem]'],
  'pages/platform/appearance/sections.tsx': ['rounded-[22%]'],
};

/** Every non-test source file of the app (path from `/src/…` → text), via Vite raw imports. */
const SOURCES = import.meta.glob<string>(['/src/**/*.{ts,tsx}', '!/src/**/*.test.{ts,tsx}'], { query: '?raw', import: 'default', eager: true });

describe('theme radius tokens', () => {
  it('has no literal arbitrary radius outside the documented exceptions', () => {
    const offenders: string[] = [];
    expect(Object.keys(SOURCES).length).toBeGreaterThan(50);
    for (const [path, text] of Object.entries(SOURCES)) {
      const rel = path.replace(/^\/src\//, '');
      const allowed = ALLOWED_LITERALS[rel] ?? [];
      for (const match of text.matchAll(/rounded(?:-[a-z]{1,2})?-\[[^\]]+\]/g)) {
        const cls = match[0];
        if (cls.includes('var(--jr-radius-') || allowed.includes(cls)) continue;
        offenders.push(`${rel}: ${cls}`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it('shapes icon buttons and status badges with the control radius', () => {
    const { getByRole, getByText } = render(
      <>
        <IconButton icon={Bell} aria-label="Avisos" />
        <Badge>Confirmado</Badge>
      </>,
    );
    expect(getByRole('button', { name: 'Avisos' }).className).toMatch(/\brounded-control\b/);
    expect(getByRole('button', { name: 'Avisos' }).className).not.toMatch(/\brounded-full\b/);
    expect(getByText('Confirmado').className).toMatch(/\brounded-control\b/);
  });
});
