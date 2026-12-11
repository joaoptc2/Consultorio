import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderCore } from '@/test/renderCore';
import { SettingsLayout } from './Settings';

afterEach(() => vi.restoreAllMocks());

/** PW10: on phones the settings sections are a horizontal strip; the current one must be visible. */
describe('settings sections strip', () => {
  it('scrolls the current section into view when it is past the visible part of the strip', async () => {
    // Fake layout: a 375px strip whose current link sits at 600–700px (off-screen to the right).
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const box = (left: number, width: number) => ({ left, right: left + width, width, top: 0, bottom: 44, height: 44, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;
      if (this.getAttribute('aria-current') === 'page') return box(600, 100);
      if (this.parentElement?.tagName === 'NAV') return box(0, 375);
      return box(0, 0);
    });
    renderCore(<SettingsLayout />, {
      role: 'admin',
      permissions: ['clinic.settings.manage', 'staff.read', 'audit.read', 'patients.privacy'],
      path: '/painel/configuracoes/modulos',
      pattern: '/painel/configuracoes/*',
    });
    const current = await screen.findByRole('link', { name: 'Módulos', current: 'page' });
    const strip = current.parentElement!;
    // Centred: 600 − (375 − 100) / 2.
    expect(strip.scrollLeft).toBe(462.5);
  });

  it('leaves the strip alone when the current section is already visible', async () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      const box = (left: number, width: number) => ({ left, right: left + width, width, top: 0, bottom: 44, height: 44, x: left, y: 0, toJSON: () => ({}) }) as DOMRect;
      if (this.getAttribute('aria-current') === 'page') return box(20, 100);
      if (this.parentElement?.tagName === 'NAV') return box(0, 375);
      return box(0, 0);
    });
    renderCore(<SettingsLayout />, { role: 'admin', permissions: ['clinic.settings.manage'], path: '/painel/configuracoes', pattern: '/painel/configuracoes/*' });
    const current = await screen.findByRole('link', { name: 'Clínica', current: 'page' });
    expect(current.parentElement!.scrollLeft).toBe(0);
  });
});
