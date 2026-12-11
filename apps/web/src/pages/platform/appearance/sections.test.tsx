import { ThemeConfigSchema, iconInitials } from '@jornada/shared';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { PwaIconSample } from './sections';

/** WL-6: the PWA editor previews the icon the server really generates (initials on primary). */
describe('PwaIconSample', () => {
  const noir = ThemeConfigSchema.parse({
    brand: { name: 'Noir Estética', shortName: 'Noir' },
    colors: { primary: '#C9A96E', primaryFg: '#0E0F12', bg: '#0E0F12' },
    pwa: { appName: 'Noir', shortName: 'Noir', backgroundColor: '#0E0F12' },
  });

  it('draws the default icon with the brand initials in primaryFg over primary', () => {
    render(<PwaIconSample draft={noir} errors={{}} />);
    const icon = screen.getByTestId('pwa-icon-sample');
    expect(icon.textContent).toBe('N');
    expect(icon.textContent).toBe(iconInitials(noir));
    expect(icon.style.background).toMatch(/rgb\(201, 169, 110\)|#c9a96e/i);
    expect(icon.style.color).toMatch(/rgb\(14, 15, 18\)|#0e0f12/i);
    // Not the old sample: short name sliced, painted with the (dark) PWA background.
    expect(icon.textContent).not.toBe('No');
  });

  it('honours the pwa.iconInitials override and two-word brands', () => {
    const { rerender } = render(<PwaIconSample draft={{ ...noir, copy: { 'pwa.iconInitials': 'ne' } }} errors={{}} />);
    expect(screen.getByTestId('pwa-icon-sample').textContent).toBe('NE');
    rerender(<PwaIconSample draft={{ ...noir, brand: { ...noir.brand, shortName: 'Aurora Clínica' } }} errors={{}} />);
    expect(screen.getByTestId('pwa-icon-sample').textContent).toBe('AC');
  });

  it('falls back to theme tokens while a color is invalid', () => {
    render(<PwaIconSample draft={noir} errors={{ 'colors.primary': 'Cor inválida' }} />);
    const icon = screen.getByTestId('pwa-icon-sample');
    expect(icon.style.background).toBe('');
    expect(icon.className).toMatch(/\bbg-primary\b/);
  });

  it('shows the real generated icon once one is uploaded', () => {
    const { container } = render(<PwaIconSample draft={noir} errors={{}} iconUrl="/api/platform/tenants/t1/assets/icon_192" />);
    expect(container.querySelector('img')?.getAttribute('src')).toBe('/api/platform/tenants/t1/assets/icon_192');
    expect(screen.queryByTestId('pwa-icon-sample')).toBeNull();
  });
});
