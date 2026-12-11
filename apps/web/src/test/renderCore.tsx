/**
 * Renders core pages/layouts inside the real core providers (query client, tenant, modules, i18n,
 * router, auth, toasts) with `fetch` stubbed by a route table. Modules are passed in (usually small
 * fake `WebModuleDefinition`s) so core behaviour can be tested without the real modules.
 */
import type { ModuleKey, Permission } from "@jornada/shared";
import { defaultTheme } from "@jornada/shared";
import { QueryClientProvider } from "@tanstack/react-query";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { vi } from "vitest";
import { createQueryClient } from "@/core/api/queryClient";
import { AuthProvider, useAuth } from "@/core/auth";
import { I18nProvider } from "@/core/i18n/I18nProvider";
import { ModulesProvider, type WebModuleDefinition } from "@/core/modules";
import type { AppBootstrap } from "@/core/tenant/bootstrap";
import { TenantProvider } from "@/core/tenant/TenantProvider";
import { ThemeProvider } from "@/core/tenant/ThemeProvider";
import { ToastProvider } from "@/core/ui";

export const TENANT_ID = "0bcd7cff-f974-41e9-9b09-9e47c2bd6a19";

export function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

export type RouteTable = Record<
  string,
  unknown | ((init: RequestInit | undefined, url: URL) => unknown)
>;

export interface RenderCoreOptions {
  role?: "patient" | "staff" | "admin" | "doctor";
  name?: string;
  permissions?: Permission[];
  modules?: WebModuleDefinition[];
  path?: string;
  /** Route pattern the element is mounted at (default `*`). */
  pattern?: string;
  /** `"GET /api/notifications/unread-count"` → JSON body (or a function returning one / a Response). */
  routes?: RouteTable;
  theme?: AppBootstrap["theme"];
}

function AuthReady({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  return status === "authenticated" ? children : null;
}

export function renderCore(ui: ReactNode, options: RenderCoreOptions = {}) {
  const {
    role = "patient",
    name = "Mariana Costa",
    permissions = [],
    modules = [],
    path = "/",
    pattern = "*",
    routes = {},
    theme = defaultTheme,
  } = options;
  const bootstrap: AppBootstrap = {
    tenant: {
      id: TENANT_ID,
      slug: "fadel",
      name: "Fadel Clinic",
      timezone: "America/Sao_Paulo",
    },
    theme,
    assets: {
      logoUrl: null,
      logoDarkUrl: null,
      iconUrl: "/icons/icon-192.png",
    },
    modules: modules.map((m) => ({ key: m.key as ModuleKey, settings: {} })),
    push: { publicKey: null },
  };
  document.cookie = "jr_s=1; path=/";
  const calls: { method: string; path: string; body: unknown }[] = [];
  const fetchMock = vi.fn(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(
        typeof input === "string"
          ? input
          : input instanceof URL
            ? input.href
            : input.url,
        "http://localhost",
      );
      const method = (init?.method ?? "GET").toUpperCase();
      const body =
        typeof init?.body === "string"
          ? (JSON.parse(init.body) as unknown)
          : undefined;
      calls.push({ method, path: url.pathname, body });
      if (url.pathname === "/api/auth/me") {
        return json(200, {
          user: {
            id: "u1",
            tenantId: TENANT_ID,
            role,
            name,
            email: "user@fadel.demo",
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
      if (handler === undefined)
        return json(404, {
          error: {
            code: "NOT_FOUND",
            message: `no stub for ${method} ${url.pathname}`,
          },
        });
      const result: unknown = await (typeof handler === "function"
        ? (handler as (i: RequestInit | undefined, u: URL) => unknown)(
            init,
            url,
          )
        : handler);
      return result instanceof Response ? result : json(200, result);
    },
  );
  vi.stubGlobal("fetch", fetchMock);
  const client = createQueryClient();
  client.setDefaultOptions({ queries: { retry: false } });
  const utils = render(
    <QueryClientProvider client={client}>
      <TenantProvider bootstrap={bootstrap}>
        <ThemeProvider theme={bootstrap.theme} assets={bootstrap.assets}>
          <ModulesProvider
            registered={modules}
            bootstrapModules={bootstrap.modules}
          >
            <I18nProvider modules={modules}>
              <ToastProvider>
                <MemoryRouter initialEntries={[path]}>
                  <AuthProvider>
                    <AuthReady>
                      <Routes>
                        <Route path={pattern} element={ui} />
                      </Routes>
                    </AuthReady>
                  </AuthProvider>
                </MemoryRouter>
              </ToastProvider>
            </I18nProvider>
          </ModulesProvider>
        </ThemeProvider>
      </TenantProvider>
    </QueryClientProvider>,
  );
  return { ...utils, client, fetchMock, calls };
}
