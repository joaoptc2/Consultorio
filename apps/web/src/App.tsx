import { QueryClientProvider } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { RouterProvider } from 'react-router/dom';
import { queryClient } from './core/api';
import { I18nProvider, coreT } from './core/i18n';
import { ModulesProvider, selectEnabledModules } from './core/modules';
import { type AppBootstrap, BootError, BootLoading, type BootResult, TenantProvider, ThemeProvider, loadBootstrap } from './core/tenant';
import { ToastProvider } from './core/ui';
import { webModules } from './modules';
import { createAppRouter } from './router';

/** Providers + router for a loaded bootstrap. */
export function App({ bootstrap }: { bootstrap: AppBootstrap }) {
  const { theme } = bootstrap;
  const platformOnly = bootstrap.tenant === null;

  const router = useMemo(() => {
    const enabled = selectEnabledModules(
      webModules,
      bootstrap.modules.map((m) => m.key),
    );
    return createAppRouter({ modules: enabled, platformOnly });
  }, [bootstrap.modules, platformOnly]);

  const defaultVars = useMemo(() => ({ clinic: theme.brand.name, app: theme.pwa.appName }), [theme]);

  return (
    <QueryClientProvider client={queryClient}>
      <TenantProvider bootstrap={bootstrap}>
        <ThemeProvider theme={theme} assets={bootstrap.assets} title={platformOnly ? coreT('platform.title') : undefined}>
          <ModulesProvider registered={webModules} bootstrapModules={bootstrap.modules}>
            <I18nProvider modules={webModules} copy={platformOnly ? undefined : theme.copy} defaultVars={defaultVars}>
              <ToastProvider>
                <RouterProvider router={router} />
              </ToastProvider>
            </I18nProvider>
          </ModulesProvider>
        </ThemeProvider>
      </TenantProvider>
    </QueryClientProvider>
  );
}

/** Loads the tenant bootstrap, then renders the app (or a neutral loading/error screen). */
export function Boot() {
  const [result, setResult] = useState<BootResult | null>(null);

  const load = useCallback(() => {
    setResult(null);
    void loadBootstrap().then(setResult);
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (!result) return <BootLoading />;
  if (result.kind === 'error') return <BootError reason={result.reason} onRetry={load} />;
  return <App bootstrap={result.data} />;
}
