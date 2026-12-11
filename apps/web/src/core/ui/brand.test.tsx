/**
 * BrandLogo in narrow slots (rehearsal RH-4): a clinic created in /plataforma with a long name
 * (“CLÍNICA ENSAIO”) ran under the notifications bell in the staff sidebar, because the wordmark
 * never wrapped and its slot could not shrink.
 */
import { defaultTheme, mergeTheme } from '@jornada/shared';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import themeCss from '@/index.css?raw';
import { ThemeProvider } from '../tenant/ThemeProvider';
import { BrandLogo, Wordmark } from './Brand';

const longName = mergeTheme(defaultTheme, {
  brand: { name: 'Clínica de Cirurgia Plástica Ensaio', wordmark: { text: 'Clínica de Cirurgia Plástica Ensaio', letterSpacing: '0.3em', weight: 600, uppercase: true } },
});
const noLogo = { logoUrl: null, logoDarkUrl: null, iconUrl: '/icons/icon-192.png' };

describe('BrandLogo', () => {
  it('wordmark: shrinkable slot and wraps (wordmark-fit) instead of overflowing', () => {
    const { container } = render(
      <ThemeProvider theme={longName} assets={noLogo}>
        <BrandLogo variant="onDark" />
      </ThemeProvider>,
    );
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain('min-w-0');
    expect(root.className).toContain('block');
    const mark = container.querySelector('.wordmark') as HTMLElement;
    expect(mark.className).toContain('wordmark-fit');
    expect(screen.getByText('Clínica de Cirurgia Plástica Ensaio', { selector: '.sr-only' })).toBeTruthy();
  });

  it('uploaded logo: never wider than the slot', () => {
    const { container } = render(
      <ThemeProvider theme={longName} assets={{ ...noLogo, logoUrl: '/assets/logo.png' }}>
        <BrandLogo imageClassName="h-8" />
      </ThemeProvider>,
    );
    expect((container.firstElementChild as HTMLElement).className).toContain('min-w-0');
    const img = screen.getByRole('img', { name: 'Clínica de Cirurgia Plástica Ensaio' });
    expect(img.className).toContain('max-w-[min(12rem,100%)]');
    expect(img.className).toContain('h-8');
  });

  it('Wordmark outside BrandLogo keeps a single line (previews, login)', () => {
    const { container } = render(
      <ThemeProvider theme={longName} assets={noLogo}>
        <Wordmark />
      </ThemeProvider>,
    );
    expect((container.querySelector('.wordmark') as HTMLElement).className).not.toContain('wordmark-fit');
  });

  it('index.css: wordmark-fit wins over the nowrap of `wordmark` (compound selector) and clamps to 2 lines', () => {
    const rule = /\.wordmark\.wordmark-fit\s*\{([^}]*)\}/.exec(themeCss)?.[1] ?? '';
    expect(rule).toMatch(/white-space:\s*normal/);
    expect(rule).toMatch(/-webkit-line-clamp:\s*2/);
    expect(rule).toMatch(/max-width:\s*100%/);
  });
});
