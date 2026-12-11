import { defaultTheme } from '@jornada/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createQueryClient } from '../api/queryClient';
import { I18nProvider } from '../i18n/I18nProvider';
import type { AppBootstrap } from '../tenant/bootstrap';
import { TenantProvider } from '../tenant/TenantProvider';
import { AuthProvider } from './AuthProvider';
import { RequirePatient, RequireStaff } from './guards';

const bootstrap: AppBootstrap = {
  tenant: { id: '0bcd7cff-f974-41e9-9b09-9e47c2bd6a19', slug: 'fadel', name: 'Fadel Clinic', timezone: 'America/Sao_Paulo' },
  theme: defaultTheme,
  assets: { logoUrl: null, logoDarkUrl: null, iconUrl: '/icons/icon-192.png' },
  modules: [],
  push: { publicKey: null },
};

function meResponse(role: 'patient' | 'staff') {
  return {
    user: {
      id: 'u1',
      tenantId: bootstrap.tenant!.id,
      role,
      name: 'Mariana Costa',
      email: 'mariana@fadel.demo',
      phone: null,
      jobTitle: null,
      avatarUrl: null,
      isProfessional: false,
      color: null,
    },
    permissions: [],
    tenant: bootstrap.tenant,
  };
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

function Where() {
  const location = useLocation();
  return <p data-testid="where">{`${location.pathname}${location.search}`}</p>;
}

function renderAt(path: string) {
  return render(
    <QueryClientProvider client={createQueryClient()}>
      <TenantProvider bootstrap={bootstrap}>
        <I18nProvider modules={[]}>
          <MemoryRouter initialEntries={[path]}>
            <AuthProvider>
              <Routes>
                <Route path="/entrar" element={<Where />} />
                <Route
                  path="/painel"
                  element={
                    <RequireStaff>
                      <p>área da equipe</p>
                    </RequireStaff>
                  }
                />
                <Route
                  path="/*"
                  element={
                    <RequirePatient>
                      <p>área da paciente</p>
                    </RequirePatient>
                  }
                />
              </Routes>
            </AuthProvider>
          </MemoryRouter>
        </I18nProvider>
      </TenantProvider>
    </QueryClientProvider>,
  );
}

function setSessionHint(present: boolean) {
  document.cookie = present ? 'jr_s=1; path=/' : 'jr_s=; path=/; expires=Thu, 01 Jan 1970 00:00:00 GMT';
}

describe('route guards', () => {
  beforeEach(() => setSessionHint(true));
  afterEach(() => {
    setSessionHint(false);
    vi.unstubAllGlobals();
  });

  it('without the session hint cookie, goes to /entrar without asking the API', async () => {
    setSessionHint(false);
    const fetchMock = vi.fn(async () => json(200, meResponse('patient')));
    vi.stubGlobal('fetch', fetchMock);
    renderAt('/conta');
    expect(await screen.findByTestId('where')).toHaveTextContent('/entrar?next=%2Fconta');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('sends anonymous users to /entrar with ?next=', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(401, { error: { code: 'UNAUTHENTICATED', message: 'x' } })));
    renderAt('/conta');
    expect(await screen.findByTestId('where')).toHaveTextContent('/entrar?next=%2Fconta');
  });

  it('shows a retry screen (not the login) when the session cannot be checked offline', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    renderAt('/conta');
    expect(await screen.findByRole('button', { name: 'Tentar novamente' })).toBeInTheDocument();
    expect(screen.queryByTestId('where')).not.toBeInTheDocument();
  });

  // PW9: opening the installed app offline lands here (the SW serves the shell, /api is never
  // cached). The screen says the device is offline and opens the app by itself once it is back.
  it('offline: says so and retries the session check when the connection comes back', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
    let offline = true;
    const fetchMock = vi.fn(async () => {
      if (offline) throw new TypeError('Failed to fetch');
      return json(200, meResponse('patient'));
    });
    vi.stubGlobal('fetch', fetchMock);
    try {
      renderAt('/conta');
      expect(await screen.findByRole('button', { name: 'Tentar novamente' })).toBeInTheDocument();
      expect(screen.getByText('Você está sem conexão. O app abre sozinho assim que a internet voltar.')).toBeInTheDocument();

      offline = false;
      onLine.mockReturnValue(true);
      act(() => {
        window.dispatchEvent(new Event('online'));
      });
      expect(await screen.findByText('área da paciente')).toBeInTheDocument();
    } finally {
      onLine.mockRestore();
    }
  });

  it('renders the patient area for patients and redirects staff to /painel', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(200, meResponse('patient'))));
    const { unmount } = renderAt('/');
    expect(await screen.findByText('área da paciente')).toBeInTheDocument();
    unmount();

    vi.stubGlobal('fetch', vi.fn(async () => json(200, meResponse('staff'))));
    renderAt('/');
    expect(await screen.findByText('área da equipe')).toBeInTheDocument();
  });

  it('redirects patients away from the team area', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json(200, meResponse('patient'))));
    renderAt('/painel');
    expect(await screen.findByText('área da paciente')).toBeInTheDocument();
  });
});
