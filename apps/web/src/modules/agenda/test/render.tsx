/**
 * Renders agenda components inside the real core providers (query client, tenant, modules, i18n
 * with the agenda dictionary, router, auth, toasts) with `fetch` stubbed by a route table.
 * Socket hooks must be mocked by the test file (`vi.mock('@/core/realtime', …)`).
 *
 * Other modules are represented by tiny stub definitions (`withChat`, `withJourney`) — the agenda
 * never imports them, it only reacts to "enabled" flags and slots.
 */
import type { ModuleKey, Permission } from '@jornada/shared';
import { defaultTheme } from '@jornada/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes as RouterRoutes, useLocation } from 'react-router';
import { vi } from 'vitest';
import { createQueryClient } from '@/core/api/queryClient';
import { AuthProvider, useAuth } from '@/core/auth';
import { I18nProvider } from '@/core/i18n/I18nProvider';
import { type WebModuleDefinition, ModulesProvider } from '@/core/modules';
import type { AppBootstrap } from '@/core/tenant/bootstrap';
import { TenantProvider } from '@/core/tenant/TenantProvider';
import { ToastProvider } from '@/core/ui';
import { agendaWebModule } from '../index';
import { IDS, TZ } from './fixtures';

// jsdom lacks ResizeObserver (Radix Switch/Checkbox/Select measure themselves).
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
}
// jsdom lacks scrollIntoView (deep links scroll the card into view).
if (typeof Element.prototype.scrollIntoView !== 'function') {
  Element.prototype.scrollIntoView = () => undefined;
}

export const AGENDA_SETTINGS = { weekDays: [1, 2, 3, 4, 5, 6], dayStart: '07:00', dayEnd: '19:00', slotMinutes: 30, patientCanReschedule: true };

/** Stub of the chat module: enabled flag + the "Abrir conversa" patient action. */
export const chatStub: WebModuleDefinition = {
  key: 'chat',
  slots: { 'patient.actions': ({ patientId }: { patientId: string }) => <button type="button">Abrir conversa {patientId.slice(0, 4)}</button> },
};
export const journeyStub: WebModuleDefinition = { key: 'journey' };

export function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

export type Routes = Record<string, unknown | ((init: RequestInit | undefined, url: URL) => unknown)>;

export interface RenderOptions {
  role?: 'patient' | 'staff' | 'admin' | 'doctor';
  permissions?: Permission[];
  name?: string;
  path?: string;
  /** `"GET /api/m/agenda/me/appointments"` → JSON body (or a function returning one / a Response). */
  routes?: Routes;
  /** Other enabled modules (stubs). */
  modules?: WebModuleDefinition[];
  settings?: Record<string, unknown>;
}

function AuthReady({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  return status === 'authenticated' ? children : null;
}

/** Exposes the current URL to assertions (`screen.getByTestId('location')`). */
function LocationProbe() {
  const location = useLocation();
  return <output data-testid="location">{`${location.pathname}${location.search}`}</output>;
}

export const STAFF_PERMISSIONS: Permission[] = ['agenda.read', 'agenda.write', 'patients.read'];

export function renderAgenda(ui: ReactNode, options: RenderOptions = {}) {
  const { role = 'staff', permissions = STAFF_PERMISSIONS, name = 'Ana Ribeiro', path = '/', routes = {}, modules = [], settings = AGENDA_SETTINGS } = options;
  document.cookie = 'jr_s=1; path=/';
  const bootstrap: AppBootstrap = {
    tenant: { id: IDS.tenant, slug: 'fadel', name: 'Fadel Clinic', timezone: TZ },
    theme: defaultTheme,
    assets: { logoUrl: null, logoDarkUrl: null, iconUrl: '/icons/icon-192.png' },
    modules: [{ key: 'agenda', settings }, ...modules.map((m) => ({ key: m.key as ModuleKey, settings: {} }))],
    push: { publicKey: null },
  };
  const registered = [agendaWebModule, ...modules];
  const calls: { method: string; path: string; search: string; body: unknown }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    calls.push({ method, path: url.pathname, search: url.search, body });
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
      <TenantProvider bootstrap={bootstrap}>
        <ModulesProvider registered={registered} bootstrapModules={bootstrap.modules}>
          <I18nProvider modules={registered}>
            <ToastProvider>
              <MemoryRouter initialEntries={[path]}>
                <AuthProvider>
                  <AuthReady>
                    <RouterRoutes>
                      <Route path="*" element={ui} />
                    </RouterRoutes>
                    <LocationProbe />
                  </AuthReady>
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

/**
 * Controls `useMediaQuery`: `true` = desktop layout (week grid + side panel), `false` = small
 * screens (day list + sheets), or a viewport width in px, matched against `(min-width: <n>rem)`
 * queries (16px rem). Returns the restore function.
 */
export function mockMatchMedia(matchesOrWidth: boolean | number) {
  const original = window.matchMedia;
  const matchesQuery = (query: string) => {
    if (typeof matchesOrWidth === 'boolean') return matchesOrWidth;
    const min = /min-width:\s*([\d.]+)rem/.exec(query);
    return min ? matchesOrWidth >= Number(min[1]) * 16 : false;
  };
  window.matchMedia = ((query: string) => ({
    matches: matchesQuery(query),
    media: query,
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
  return () => {
    window.matchMedia = original;
  };
}
