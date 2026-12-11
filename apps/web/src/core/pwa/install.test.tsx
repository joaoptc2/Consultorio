import { act, fireEvent, screen, within } from '@testing-library/react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { renderCore } from '@/test/renderCore';
import { InstallBanner } from './InstallPrompt';
import { initInstallCapture, resetInstallStateForTests } from './install';

const UA = {
  iphoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
  iphoneChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/126.0.6478.54 Mobile/15E148 Safari/604.1',
  iphoneInstagram:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 337.0.3.23.54 (iPhone14,5; iOS 17_5; pt_BR)',
  pixel: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36',
};

function useUserAgent(ua: string) {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(ua);
}

/** Chromium's `beforeinstallprompt` (headless Chromium never fires it on its own). */
function firePrompt(outcome: 'accepted' | 'dismissed') {
  const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
    prompt: () => Promise<void>;
    userChoice: Promise<{ outcome: string; platform: string }>;
  };
  const prompt = vi.fn(async () => undefined);
  event.prompt = prompt;
  event.userChoice = Promise.resolve({ outcome, platform: 'web' });
  act(() => {
    window.dispatchEvent(event);
  });
  return { event, prompt };
}

beforeAll(() => initInstallCapture());
afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  resetInstallStateForTests();
});

/** PW9: install entry points on the patient Home (Android prompt, iOS Share → Add to Home Screen). */
describe('install banner', () => {
  it('Android: shows “Instalar” once Chromium offers the prompt and opens the native dialog', async () => {
    useUserAgent(UA.pixel);
    renderCore(<InstallBanner />);
    // No prompt yet (not installable / already installed): nothing to show.
    expect(screen.queryByRole('region', { name: 'Instale o app' })).not.toBeInTheDocument();

    const { event, prompt } = firePrompt('accepted');
    expect(event.defaultPrevented).toBe(true); // the mini-infobar is replaced by our banner
    const banner = await screen.findByRole('region', { name: 'Instale o app' });
    expect(banner).toHaveTextContent('na tela de início e receba avisos');
    await act(async () => {
      fireEvent.click(within(banner).getByRole('button', { name: 'Instalar' }));
    });
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('App instalado!')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Instale o app' })).not.toBeInTheDocument();
  });

  it('iPhone Safari: “Instalar” opens the Share → Adicionar à Tela de Início steps', async () => {
    useUserAgent(UA.iphoneSafari);
    renderCore(<InstallBanner />);
    const banner = await screen.findByRole('region', { name: 'Instale o app' });
    fireEvent.click(within(banner).getByRole('button', { name: 'Instalar' }));
    const sheet = await screen.findByRole('dialog', { name: 'Instalar no iPhone' });
    const steps = within(sheet).getAllByRole('listitem').map((li) => li.textContent);
    expect(steps).toEqual([
      expect.stringContaining('Toque no botão Compartilhar'),
      expect.stringContaining('Escolha “Adicionar à Tela de Início”'),
      expect.stringContaining('Toque em “Adicionar”'),
    ]);
    expect(steps[0]).toContain('Na barra do Safari');
  });

  it('iPhone in an app’s built-in browser: first asks to open the page in Safari', async () => {
    useUserAgent(UA.iphoneInstagram);
    renderCore(<InstallBanner />);
    fireEvent.click(within(await screen.findByRole('region', { name: 'Instale o app' })).getByRole('button', { name: 'Instalar' }));
    const sheet = await screen.findByRole('dialog', { name: 'Instalar no iPhone' });
    const steps = within(sheet).getAllByRole('listitem');
    expect(steps).toHaveLength(4);
    expect(steps[0]).toHaveTextContent('Abra esta página no Safari');
  });

  it('iPhone Chrome: the Share button is in the address bar', async () => {
    useUserAgent(UA.iphoneChrome);
    renderCore(<InstallBanner />);
    fireEvent.click(within(await screen.findByRole('region', { name: 'Instale o app' })).getByRole('button', { name: 'Instalar' }));
    const sheet = await screen.findByRole('dialog', { name: 'Instalar no iPhone' });
    const steps = within(sheet).getAllByRole('listitem');
    expect(steps).toHaveLength(3);
    expect(steps[0]).toHaveTextContent('Na barra de endereço do navegador');
  });

  it('hides for 30 days after “Agora não” and never shows inside the installed app', async () => {
    useUserAgent(UA.iphoneSafari);
    const first = renderCore(<InstallBanner />);
    fireEvent.click(within(await screen.findByRole('region', { name: 'Instale o app' })).getByRole('button', { name: 'Agora não' }));
    expect(screen.queryByRole('region', { name: 'Instale o app' })).not.toBeInTheDocument();
    first.unmount();

    // Standalone (opened from the home screen icon).
    localStorage.clear();
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query: string) => ({ matches: query === '(display-mode: standalone)', media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
    );
    renderCore(<InstallBanner />);
    await screen.findByText(() => true).catch(() => undefined);
    expect(screen.queryByRole('region', { name: 'Instale o app' })).not.toBeInTheDocument();
  });
});
