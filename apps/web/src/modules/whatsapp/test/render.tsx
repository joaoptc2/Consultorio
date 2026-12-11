/**
 * Renders whatsapp components inside the real core providers (query client, tenant, modules, i18n
 * with the whatsapp dictionary, router, auth, toasts) with `fetch` stubbed by a route table. The
 * bootstrap carries the module's public settings (`{ connected, displayPhone }`). Socket hooks must
 * be mocked by the test file (`vi.mock('@/core/realtime', …)`).
 */
import type { Permission, Role } from '@jornada/shared';
import { defaultTheme } from '@jornada/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { vi } from 'vitest';
import { createQueryClient } from '@/core/api/queryClient';
import { AuthProvider, useAuth } from '@/core/auth';
import { I18nProvider } from '@/core/i18n/I18nProvider';
import { ModulesProvider, type WebModuleDefinition } from '@/core/modules';
import type { AppBootstrap } from '@/core/tenant/bootstrap';
import { TenantProvider } from '@/core/tenant/TenantProvider';
import { ToastProvider } from '@/core/ui';
import { whatsappWebModule } from '../index';
import { IDS } from './fixtures';

// jsdom lacks ResizeObserver (Radix Switch measures itself).
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
}

export function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

export type RouteTable = Record<string, unknown | ((init: RequestInit | undefined, url: URL) => unknown)>;

export const STAFF_PERMISSIONS: Permission[] = [
  'whatsapp.read',
  'whatsapp.templates.send',
  'whatsapp.consent.manage',
  'whatsapp.unmatched.manage',
  'patients.read',
  'patients.write',
];
export const ADMIN_PERMISSIONS: Permission[] = [...STAFF_PERMISSIONS, 'whatsapp.manage', 'clinic.settings.manage'];

export interface RenderOptions {
  role?: Role;
  permissions?: Permission[];
  path?: string;
  pattern?: string;
  routes?: RouteTable;
  /** Public settings of the module in the bootstrap (default: connected). */
  publicSettings?: Record<string, unknown>;
  /** The whatsapp module is off for the tenant (not in the bootstrap). */
  disabled?: boolean;
  userPhone?: string | null;
}

export function renderWa(ui: ReactNode, options: RenderOptions = {}) {
  const {
    role = 'staff',
    permissions = role === 'patient' ? ['whatsapp.self'] : STAFF_PERMISSIONS,
    path = '/',
    pattern = '*',
    routes = {},
    publicSettings = { connected: true, displayPhone: '+55 11 4000-1234' },
    disabled = false,
    userPhone = role === 'patient' ? '11991110003' : null,
  } = options;
  const bootstrap: AppBootstrap = {
    tenant: { id: IDS.tenant, slug: 'fadel', name: 'Fadel Clinic', timezone: 'America/Sao_Paulo' },
    theme: defaultTheme,
    assets: { logoUrl: null, logoDarkUrl: null, iconUrl: '/icons/icon-192.png' },
    modules: disabled ? [] : [{ key: 'whatsapp', settings: publicSettings }],
    push: { publicKey: null },
  };
  const registered: WebModuleDefinition[] = [whatsappWebModule];
  document.cookie = 'jr_s=1; path=/';
  const calls: { method: string; path: string; body: unknown; query: URLSearchParams }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    calls.push({ method, path: url.pathname, body, query: url.searchParams });
    if (url.pathname === '/api/auth/me') {
      return json(200, {
        user: {
          id: role === 'patient' ? IDS.patient : IDS.ana,
          tenantId: IDS.tenant,
          role,
          name: role === 'patient' ? 'Carla Mendes' : 'Ana Ribeiro',
          email: 'user@fadel.demo',
          phone: userPhone,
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
      <TenantProvider bootstrap={bootstrap}>
        <ModulesProvider registered={registered} bootstrapModules={bootstrap.modules}>
          <I18nProvider modules={registered}>
            <ToastProvider>
              <MemoryRouter initialEntries={[path]}>
                <AuthProvider>
                  <AuthGate>
                    <Routes>
                      <Route path={pattern} element={ui} />
                    </Routes>
                  </AuthGate>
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

function AuthGate({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  return status === 'authenticated' ? children : null;
}

/** Shared registry for the mocked `@/core/realtime`. */
export type SocketHandlers = Map<string, Set<(payload: unknown) => void>>;

export function emitTo(handlers: SocketHandlers, event: string, payload: unknown): void {
  for (const handler of handlers.get(event) ?? []) handler(payload);
}
