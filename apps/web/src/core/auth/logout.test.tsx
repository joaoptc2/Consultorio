import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { renderCore } from '@/test/renderCore';
import { useAuth } from './AuthProvider';

const order: string[] = [];

vi.mock('../pwa/pushDevice', () => ({
  releaseDevicePush: vi.fn(async () => {
    order.push('releaseDevicePush');
  }),
  syncDevicePush: vi.fn(async () => undefined),
}));

function LogoutButton() {
  const { logout } = useAuth();
  return (
    <button type="button" onClick={() => void logout()}>
      sair
    </button>
  );
}

describe('logout', () => {
  it('detaches this device from push before ending the session', async () => {
    const replace = vi.fn();
    vi.spyOn(window, 'location', 'get').mockReturnValue({ ...window.location, replace } as Location);
    const { calls } = renderCore(<LogoutButton />, {
      routes: {
        'POST /api/auth/logout': () => {
          order.push('POST /api/auth/logout');
          return { ok: true };
        },
      },
    });
    await userEvent.click(await screen.findByRole('button', { name: 'sair' }));
    await waitFor(() => expect(replace).toHaveBeenCalledWith('/entrar'));
    expect(order).toEqual(['releaseDevicePush', 'POST /api/auth/logout']);
    expect(calls.some((c) => c.method === 'POST' && c.path === '/api/auth/logout')).toBe(true);
  });
});
