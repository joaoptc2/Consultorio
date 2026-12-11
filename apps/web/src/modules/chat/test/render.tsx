/**
 * Renders chat components inside the real core providers (query client, tenant, modules, i18n
 * with the chat dictionary, router, auth, toasts) with `fetch` stubbed by a route table.
 * Socket hooks must be mocked by the test file (see `socketMock`).
 */
import type { Permission } from '@jornada/shared';
import { defaultTheme } from '@jornada/shared';
import { QueryClientProvider } from '@tanstack/react-query';
import { render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter, Route, Routes as RouterRoutes } from 'react-router';
import { vi } from 'vitest';
import { createQueryClient } from '@/core/api/queryClient';
import { AuthProvider, useAuth } from '@/core/auth';
import { I18nProvider } from '@/core/i18n/I18nProvider';
import { ModulesProvider, type WebModuleDefinition } from '@/core/modules';
import type { AppBootstrap } from '@/core/tenant/bootstrap';
import { TenantProvider } from '@/core/tenant/TenantProvider';
import { ToastProvider } from '@/core/ui';
import { chatWebModule } from '../index';
import { ANA, IDS, MARIANA } from './fixtures';

// jsdom lacks ResizeObserver (Radix Switch/Checkbox measure themselves).
if (typeof globalThis.ResizeObserver === 'undefined') {
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver;
}

export const bootstrap: AppBootstrap = {
  tenant: { id: IDS.tenant, slug: 'fadel', name: 'Fadel Clinic', timezone: 'America/Sao_Paulo' },
  theme: defaultTheme,
  assets: { logoUrl: null, logoDarkUrl: null, iconUrl: '/icons/icon-192.png' },
  modules: [
    {
      key: 'chat',
      settings: { teamName: 'Equipe Fadel', teamInitials: 'FC', businessHoursLabel: 'Seg a sex, 8h às 18h', whatsappNotice: null, allowAttachments: true },
    },
  ],
  push: { publicKey: null },
};

function AuthReady({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  return status === 'authenticated' ? children : null;
}

export function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

export type RouteTable = Record<string, unknown | ((init: RequestInit | undefined, url: URL) => unknown)>;

export interface RenderOptions {
  role?: 'patient' | 'staff' | 'admin' | 'doctor';
  permissions?: Permission[];
  path?: string;
  /** Router pattern the element is mounted at (for `useParams`). */
  pattern?: string;
  /** `"GET /api/m/chat/me/conversation"` → JSON body (or a function returning one / a Response). */
  routes?: RouteTable;
  /** Overrides of the chat public settings in the bootstrap (e.g. `{ allowAttachments: false }`). */
  chatSettings?: Record<string, unknown>;
  /** Other (fake) web modules, enabled in the bootstrap — e.g. slot contributions. */
  extraModules?: WebModuleDefinition[];
  /** Public settings of the extra modules in the bootstrap (e.g. `{ whatsapp: { connected: false } }`). */
  moduleSettings?: Record<string, Record<string, unknown>>;
}

export const PATIENT_PERMISSIONS: Permission[] = ['chat.self'];
export const STAFF_PERMISSIONS: Permission[] = ['chat.read', 'chat.reply', 'chat.assign', 'staff.read', 'patients.read'];

export function renderChat(ui: ReactNode, options: RenderOptions = {}) {
  const { role = 'patient', permissions = role === 'patient' ? PATIENT_PERMISSIONS : STAFF_PERMISSIONS, path = '/', pattern, routes = {}, chatSettings, extraModules = [], moduleSettings = {} } = options;
  const modules = [
    ...(chatSettings ? bootstrap.modules.map((m) => (m.key === 'chat' ? { ...m, settings: { ...m.settings, ...chatSettings } } : m)) : bootstrap.modules),
    ...extraModules.map((m) => ({ key: m.key, settings: moduleSettings[m.key] ?? {} })),
  ];
  const registered = [chatWebModule, ...extraModules];
  document.cookie = 'jr_s=1; path=/';
  const me = role === 'patient' ? MARIANA : ANA;
  const calls: { method: string; path: string; body: unknown }[] = [];
  const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, 'http://localhost');
    const method = (init?.method ?? 'GET').toUpperCase();
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined;
    calls.push({ method, path: url.pathname, body });
    if (url.pathname === '/api/auth/me') {
      return json(200, {
        user: {
          id: me.id,
          tenantId: IDS.tenant,
          role,
          name: me.name,
          email: 'user@fadel.demo',
          phone: null,
          jobTitle: me.jobTitle,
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
  const content = pattern ? (
    <RouterRoutes>
      <Route path={pattern} element={ui} />
    </RouterRoutes>
  ) : (
    ui
  );
  const utils = render(
    <QueryClientProvider client={client}>
      <TenantProvider bootstrap={bootstrap}>
        <ModulesProvider registered={registered} bootstrapModules={modules}>
          <I18nProvider modules={registered}>
            <ToastProvider>
              <MemoryRouter initialEntries={[path]}>
                <AuthProvider>
                  <AuthReady>{content}</AuthReady>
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

/** Shared registry for the mocked `@/core/realtime` (`vi.mock` + `vi.hoisted` in the test file). */
export type SocketHandlers = Map<string, Set<(payload: unknown) => void>>;

export function emitTo(handlers: SocketHandlers, event: string, payload: unknown): void {
  for (const handler of handlers.get(event) ?? []) handler(payload);
}
