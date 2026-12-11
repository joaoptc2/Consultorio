import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderAgenda } from '../test/render';
import { useGoogleCallbackNotice } from './googleCallback';

vi.mock('@/core/realtime', () => ({ emitSocket: () => undefined, useSocketEvent: () => undefined }));

afterEach(() => {
  document.cookie = 'jr_s=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
  vi.unstubAllGlobals();
});

const A = '/api/m/agenda';

function Probe() {
  const result = useGoogleCallbackNotice();
  return <p data-testid="result">{result ?? 'none'}</p>;
}

describe('useGoogleCallbackNotice (SEC-9: the browser that started the flow finishes it)', () => {
  it('posts code + state from ?google=finish with the session, strips them from the URL and shows the result', async () => {
    const { calls } = renderAgenda(<Probe />, {
      role: 'admin',
      path: '/painel/configuracoes/agenda?google=finish&code=c-1&state=s-1',
      routes: { [`POST ${A}/google/finish`]: { result: 'connected', reason: null } },
    });
    await waitFor(() => expect(screen.getByTestId('result')).toHaveTextContent('connected'));
    expect(calls.find((c) => c.method === 'POST' && c.path.endsWith('/google/finish'))?.body).toEqual({ code: 'c-1', state: 's-1' });
    // setSearchParams navigates in a transition: under load the URL update can land after the result.
    await waitFor(() => expect(screen.getByTestId('location')).toHaveTextContent(/^\/painel\/configuracoes\/agenda$/));
    expect(await screen.findByText('Conta Google conectada')).toBeInTheDocument();
  });

  it('explains a flow finished by another browser/user', async () => {
    renderAgenda(<Probe />, {
      role: 'admin',
      path: '/painel/configuracoes/agenda?google=finish&code=c-1&state=s-1',
      routes: { [`POST ${A}/google/finish`]: { result: 'error', reason: 'session_mismatch' } },
    });
    expect(await screen.findByText(/concluída em outro navegador ou por outro usuário/)).toBeInTheDocument();
    expect(screen.getByTestId('result')).toHaveTextContent('error');
  });
});
