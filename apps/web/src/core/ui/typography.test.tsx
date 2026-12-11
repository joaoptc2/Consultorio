import { render } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CardHeader } from './Card';
import { SectionLabel, SectionTitle } from './typography';
import indexCss from '@/index.css?raw';

/** Every non-test source file of the app (path from `/src/…` → text), via Vite raw imports. */
const SOURCES = import.meta.glob<string>(['/src/**/*.{ts,tsx}', '!/src/**/*.test.{ts,tsx}'], { query: '?raw', import: 'default', eager: true });

/** WL-4: typography follows roles (title → heading font, eyebrow → text font), not HTML tags. */
describe('typography roles', () => {
  it('renders section and card titles in the heading font', () => {
    const { getByRole } = render(
      <>
        <SectionTitle>Sua jornada</SectionTitle>
        <CardHeader title="Para fazer agora" as="h3" />
      </>,
    );
    expect(getByRole('heading', { level: 2, name: 'Sua jornada' }).className).toMatch(/\bfont-heading\b/);
    expect(getByRole('heading', { level: 3, name: 'Para fazer agora' }).className).toMatch(/\bfont-heading\b/);
  });

  it('keeps eyebrows in the text font even when rendered as a heading', () => {
    const { getByRole } = render(<SectionLabel as="h2">Dados pessoais</SectionLabel>);
    expect(getByRole('heading', { name: 'Dados pessoais' }).className).toMatch(/\beyebrow\b/);
    const eyebrow = /@utility eyebrow \{([^}]*)\}/.exec(indexCss)?.[1] ?? '';
    expect(eyebrow).toMatch(/font-family:\s*var\(--jr-font-sans\)/);
  });

  it('never forces a heading back to the text font', () => {
    const offenders: string[] = [];
    expect(Object.keys(SOURCES).length).toBeGreaterThan(50);
    for (const [path, text] of Object.entries(SOURCES)) {
      for (const match of text.matchAll(/<h[1-4]\b[^>]*\bfont-sans\b[^>]*>/g)) {
        offenders.push(`${path}: ${match[0].slice(0, 80)}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
