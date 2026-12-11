import { QueryClient, QueryClientProvider, onlineManager, useQuery } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18nProvider';
import { BootError } from '../tenant/BootScreens';
import { OfflineBanner } from './offline';

function setNetwork(online: boolean) {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => online });
  act(() => {
    onlineManager.setOnline(online);
    window.dispatchEvent(new Event(online ? 'online' : 'offline'));
  });
}

function wrap(ui: ReactNode, client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
  return render(
    <QueryClientProvider client={client}>
      <I18nProvider modules={[]}>{ui}</I18nProvider>
    </QueryClientProvider>,
  );
}

afterEach(() => setNetwork(true));

/** E2E-6: offline state is visible, pending screens say so, and both recover on reconnect. */
describe('offline handling', () => {
  it('shows the offline banner only while the device is offline', () => {
    wrap(<OfflineBanner />);
    expect(screen.queryByTestId('offline-banner')).toBeNull();
    setNetwork(false);
    expect(screen.getByRole('status')).toHaveTextContent('Você está sem conexão. Algumas informações podem estar desatualizadas.');
    setNetwork(true);
    expect(screen.queryByTestId('offline-banner')).toBeNull();
  });

  it('explains a screen that cannot load (paused query without data) and resumes it on reconnect', async () => {
    const fetcher = vi.fn().mockResolvedValue(['Orientação 1']);
    function Guidance() {
      const query = useQuery({ queryKey: ['guidance'], queryFn: fetcher });
      return <p>{query.data ? query.data[0] : 'carregando'}</p>;
    }
    setNetwork(false);
    wrap(
      <>
        <OfflineBanner />
        <Guidance />
      </>,
    );
    expect(await screen.findByText('Você está sem conexão. Esta tela vai carregar assim que a internet voltar.')).toBeInTheDocument();
    expect(fetcher).not.toHaveBeenCalled();

    setNetwork(true);
    expect(await screen.findByText('Orientação 1')).toBeInTheDocument();
    expect(screen.queryByTestId('offline-banner')).toBeNull();
  });

  it('keeps the generic message when the screen already has cached data', async () => {
    const client = new QueryClient();
    client.setQueryData(['home'], { ok: true });
    function Home() {
      useQuery({ queryKey: ['home'], queryFn: () => ({ ok: true }), staleTime: Infinity });
      return null;
    }
    setNetwork(false);
    wrap(
      <>
        <OfflineBanner />
        <Home />
      </>,
      client,
    );
    expect(screen.getByRole('status')).toHaveTextContent('Algumas informações podem estar desatualizadas.');
  });

  it('retries the boot automatically when the connection comes back', () => {
    const onRetry = vi.fn();
    const { unmount } = render(<BootError reason="network" onRetry={onRetry} />);
    fireEvent(window, new Event('online'));
    expect(onRetry).toHaveBeenCalledTimes(1);
    unmount();

    const notFound = vi.fn();
    render(<BootError reason="tenant-not-found" onRetry={notFound} />);
    fireEvent(window, new Event('online'));
    expect(notFound).not.toHaveBeenCalled();
  });

  it('retries a paused boot only once per reconnect (no listener leak)', async () => {
    const onRetry = vi.fn();
    const { rerender } = render(<BootError reason="unknown" onRetry={onRetry} />);
    rerender(<BootError reason="unknown" onRetry={onRetry} />);
    fireEvent(window, new Event('online'));
    await waitFor(() => expect(onRetry).toHaveBeenCalledTimes(1));
  });
});
