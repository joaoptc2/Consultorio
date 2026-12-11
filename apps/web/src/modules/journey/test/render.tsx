/**
 * Renders journey components inside the real core providers (query client, tenant, i18n with the
 * journey dictionary, router, auth, toasts) with `fetch` stubbed by a route table.
 * Socket hooks must be mocked by the test file (`vi.mock('@/core/realtime', …)`).
 */
import type { Permission } from '@jornada/shared';
import { defaultTheme } from '@jornada/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router';
import { vi } from 'vitest';
import { createQueryClient } from '@/core/api/queryClient';
import { AuthProvider, useAuth } from '@/core/auth';
import { I18nProvider } from '@/core/i18n/I18nProvider';
import { ModulesProvider } from '@/core/modules';
import type { AppBootstrap } from '@/core/tenant/bootstrap';
import { TenantProvider } from '@/core/tenant/TenantProvider';
import { ToastProvider } from '@/core/ui';
import { journeyWebModule } from '../index';
import { IDS } from './fixtures';

export const bootstrap: AppBootstrap = {
  tenant: { id: IDS.tenant, slug: 'fadel', name: 'Fadel Clinic', timezone: 'America/Sao_Paulo' },
  theme: defaultTheme,
  assets: { logoUrl: null, logoDarkUrl: null, iconUrl: '/icons/icon-192.png' },
  modules: [{ key: 'journey', settings: { patientExamUpload: true, maxFilesPerExam: 10 } }],
  push: { publicKey: null },
};

/** Renders children once the session is loaded (like the core route guards). */
function AuthReady({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  return status === 'authenticated' ? children : null;
}

export function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

export type Routes = Record<string, unknown | ((init: RequestInit | undefined, url: URL) => unknown)>;

export interface RenderOptions {
  role?: 'patient' | 'staff' | 'admin' | 'doctor';
  permissions?: Permission[];
  name?: string;
  path?: string;
  /** `"GET /api/m/journey/me/current"` → JSON body (or a function returning one / a Response). */
  routes?: Routes;
  /** Server upload limit sent in the bootstrap (`uploads.maxMb`); absent → the field is omitted. */
  uploadMaxMb?: number;
}

export function renderJourney(ui: ReactNode, options: RenderOptions = {}) {
  const { role = 'patient', permissions = [], name = 'Mariana Costa', path = '/', routes = {}, uploadMaxMb } = options;
  const boot: AppBootstrap = uploadMaxMb === undefined ? bootstrap : { ...bootstrap, uploads: { maxMb: uploadMaxMb } };
  document.cookie = 'jr_s=1; path=/';
  const calls: { method: string; path: string; body: unknown }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    calls.push({ method, path: url.pathname, body });
    if (url.pathname === '/api/auth/me') {
      return json(200, {
        user: {
          id: 'u1',
          tenantId: IDS.tenant,
          role,
          name,
          email: 'user@fadel.demo',
          phone: null,
          jobTitle: null,
          avatarUrl: null,
          isProfessional: false,
          color: null,
        },
        permissions,
        tenant: bootstrap.tenant,
      });
    }
    const handler = routes[`${method} ${url.pathname}`];
    if (handler === undefined) return json(404, { error: { code: 'NOT_FOUND', message: `no stub for ${method} ${url.pathname}` } });
    const result: unknown = await (typeof handler === 'function' ? (handler as (i: RequestInit | undefined, u: URL) => unknown)(init, url) : handler);
    return result instanceof Response ? result : json(200, result);
  });
  vi.stubGlobal('fetch', fetchMock);
  const client = createQueryClient();
  client.setDefaultOptions({ queries: { retry: false } });
  const utils = render(
    <QueryClientProvider client={client}>
      <TenantProvider bootstrap={boot}>
        <ModulesProvider registered={[journeyWebModule]} bootstrapModules={boot.modules}>
          <I18nProvider modules={[journeyWebModule]}>
            <ToastProvider>
              <MemoryRouter initialEntries={[path]}>
                <AuthProvider>
                  <AuthReady>{ui}</AuthReady>
                </AuthProvider>
              </MemoryRouter>
            </ToastProvider>
          </I18nProvider>
        </ModulesProvider>
      </TenantProvider>
    </QueryClientProvider>,
  );
  return { ...utils, client, fetchMock, calls };
}
