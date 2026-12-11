import { defaultTheme, mergeTheme } from '@jornada/shared';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { normalizeBootstrap } from './bootstrap';
import { ThemeProvider, ThemeScope, useTheme } from './ThemeProvider';

const aurora = mergeTheme(defaultTheme, {
  brand: { name: 'Clínica Aurora', shortName: 'Aurora', wordmark: { text: 'AURORA', letterSpacing: '0.24em', weight: 600, uppercase: true } },
  colors: { primary: '#1B2A4A', accent: '#B8893B', bg: '#F6F4EF' },
  typography: {
    fontHeading: "'Playfair Display', Georgia, serif",
    googleFontsUrl: 'https://fonts.googleapis.com/css2?family=Playfair+Display:wght@500;700&display=swap',
  },
  shape: { radiusCard: 14 },
  pwa: { appName: 'Clínica Aurora', themeColor: '#1B2A4A' },
});

const assets = { logoUrl: null, logoDarkUrl: null, iconUrl: '/icons/icon-192.png?v=abc' };

describe('ThemeProvider', () => {
  it('applies the theme CSS variables on :root', () => {
    render(
      <ThemeProvider theme={aurora} assets={assets}>
        <span>ok</span>
      </ThemeProvider>,
    );
    const style = document.documentElement.style;
    expect(style.getPropertyValue('--jr-primary')).toBe('#1B2A4A');
    expect(style.getPropertyValue('--jr-accent')).toBe('#B8893B');
    expect(style.getPropertyValue('--jr-bg')).toBe('#F6F4EF');
    expect(style.getPropertyValue('--jr-surface-muted')).toBe(defaultTheme.colors.surfaceMuted);
    expect(style.getPropertyValue('--jr-radius-card')).toBe('14px');
    expect(style.getPropertyValue('--jr-font-heading')).toContain('Playfair Display');
    expect(style.getPropertyValue('--jr-wordmark-letter-spacing')).toBe('0.24em');
  });

  it('sets title, theme-color, Google Fonts link and app icons', () => {
    render(
      <ThemeProvider theme={aurora} assets={assets}>
        <span>ok</span>
      </ThemeProvider>,
    );
    expect(document.title).toBe('Clínica Aurora');
    expect(document.querySelector<HTMLMetaElement>('meta[name="theme-color"]')?.content).toBe('#1B2A4A');
    expect(document.querySelector<HTMLLinkElement>('#jr-theme-fonts')?.href).toBe(aurora.typography.googleFontsUrl);
    expect(document.querySelector<HTMLLinkElement>('link[rel="manifest"]')?.getAttribute('href')).toBe('/manifest.webmanifest');
    expect(document.querySelector<HTMLLinkElement>('link[rel="apple-touch-icon"]')?.getAttribute('href')).toBe(assets.iconUrl);
  });

  it('updates variables when the theme changes and removes fonts when the theme has none', () => {
    const { rerender } = render(
      <ThemeProvider theme={aurora} assets={assets}>
        <span>ok</span>
      </ThemeProvider>,
    );
    const noFonts = mergeTheme(aurora, { colors: { primary: '#000000' }, typography: { googleFontsUrl: null } });
    rerender(
      <ThemeProvider theme={noFonts} assets={assets}>
        <span>ok</span>
      </ThemeProvider>,
    );
    expect(document.documentElement.style.getPropertyValue('--jr-primary')).toBe('#000000');
    expect(document.querySelector('#jr-theme-fonts')).toBeNull();
  });

  it('follows a dark background with color-scheme, a single color-scheme meta and the iOS status bar style', () => {
    const noir = mergeTheme(defaultTheme, { colors: { bg: '#0E0F12', surface: '#17191D', text: '#F2EEE6' } });
    const { rerender } = render(
      <ThemeProvider theme={noir} assets={assets}>
        <span>ok</span>
      </ThemeProvider>,
    );
    expect(document.documentElement.style.getPropertyValue('--jr-color-scheme')).toBe('dark');
    expect(document.querySelectorAll('meta[name="color-scheme"]')).toHaveLength(1);
    expect(document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.content).toBe('dark');
    expect(document.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-status-bar-style"]')?.content).toBe('black-translucent');
    // Live theme change (editor save / dev) switches back to light.
    rerender(
      <ThemeProvider theme={aurora} assets={assets}>
        <span>ok</span>
      </ThemeProvider>,
    );
    expect(document.documentElement.style.getPropertyValue('--jr-color-scheme')).toBe('light');
    expect(document.querySelectorAll('meta[name="color-scheme"]')).toHaveLength(1);
    expect(document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]')?.content).toBe('light');
    expect(document.querySelector<HTMLMetaElement>('meta[name="apple-mobile-web-app-status-bar-style"]')?.content).toBe('default');
  });

  it('exposes the theme through useTheme and scopes previews with ThemeScope', () => {
    function Probe() {
      const { theme } = useTheme();
      return <p>{theme.brand.name}</p>;
    }
    render(
      <ThemeProvider theme={aurora} assets={assets}>
        <Probe />
        <ThemeScope theme={defaultTheme}>
          <span data-testid="scoped">preview</span>
        </ThemeScope>
      </ThemeProvider>,
    );
    expect(screen.getByText('Clínica Aurora')).toBeInTheDocument();
    const scope = screen.getByTestId('scoped').parentElement!;
    expect(scope.style.getPropertyValue('--jr-primary')).toBe(defaultTheme.colors.primary);
    expect(scope.style.getPropertyValue('--jr-color-scheme')).toBe('light');
    expect(scope.style.colorScheme).toBe('var(--jr-color-scheme)');
  });
});

describe('normalizeBootstrap', () => {
  it('repairs invalid themes and drops unknown modules', () => {
    const data = normalizeBootstrap({
      tenant: { id: '7f0f3a4e-8a39-4c55-9a0e-0e8f7d3c2b1a', slug: 'fadel', name: 'Fadel Clinic', timezone: 'America/Sao_Paulo' },
      theme: { colors: { primary: 'url(javascript:alert(1))' } },
      assets: { logoUrl: null, iconUrl: '/icons/icon-192.png?v=1' },
      modules: [{ key: 'journey', settings: { a: 1 } }, { key: 'unknown', settings: {} }],
      push: { publicKey: null },
    });
    expect(data?.tenant?.slug).toBe('fadel');
    expect(data?.theme.colors.primary).toBe(defaultTheme.colors.primary);
    expect(data?.modules).toEqual([{ key: 'journey', settings: { a: 1 } }]);
    expect(data?.assets.logoDarkUrl).toBeNull();
  });

  it('treats kind "platform" (PLATFORM_HOST) as platform mode, ignoring its placeholder tenant', () => {
    const data = normalizeBootstrap({
      kind: 'platform',
      tenant: { id: '00000000-0000-0000-0000-000000000000', slug: 'plataforma', name: 'Plataforma', timezone: 'America/Sao_Paulo' },
      theme: { brand: { name: 'Plataforma' } },
      assets: { logoUrl: null, iconUrl: '/icons/icon-192.png' },
      modules: [{ key: 'journey', settings: {} }],
      push: { publicKey: 'abc' },
    });
    expect(data?.tenant).toBeNull();
    expect(data?.modules).toEqual([]);
    expect(data?.push.publicKey).toBeNull();
    expect(data?.theme.brand.name).toBe('Plataforma');
  });

  it('keeps a valid uploads.maxMb and drops an invalid one', () => {
    const base = {
      tenant: { id: '7f0f3a4e-8a39-4c55-9a0e-0e8f7d3c2b1a', slug: 'fadel', name: 'Fadel Clinic', timezone: 'America/Sao_Paulo' },
      theme: {},
      assets: { logoUrl: null, iconUrl: '/icons/icon-192.png?v=1' },
      modules: [],
      push: { publicKey: null },
    };
    expect(normalizeBootstrap({ ...base, uploads: { maxMb: 40 } })?.uploads).toEqual({ maxMb: 40 });
    for (const uploads of [undefined, null, { maxMb: '40' }, { maxMb: 0 }, { maxMb: 2.5 }, 'x']) {
      expect(normalizeBootstrap({ ...base, uploads })?.uploads, JSON.stringify(uploads)).toBeUndefined();
    }
  });

  it('accepts a neutral platform payload (tenant null) and rejects garbage', () => {
    expect(normalizeBootstrap({ tenant: null, theme: {} })?.tenant).toBeNull();
    expect(normalizeBootstrap({ tenant: { slug: 1 } })).toBeNull();
    expect(normalizeBootstrap('nope')).toBeNull();
  });
});
