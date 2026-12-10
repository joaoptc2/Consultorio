import type { ReactNode } from 'react';
import { Outlet } from 'react-router';
import { useTheme } from '../tenant/ThemeProvider';
import { BrandLogo } from '../ui/Brand';

/**
 * Branded shell for login / invite / password pages: logo or wordmark on top, a single centered
 * column (mobile-first), works on any screen size.
 */
export function AuthLayout({ children }: { children?: ReactNode }) {
  const { theme } = useTheme();
  return (
    <div className="flex min-h-dvh flex-col bg-bg pl-safe pr-safe">
      <header className="mx-auto flex w-full max-w-[440px] items-center px-6 pt-[calc(env(safe-area-inset-top)+2.25rem)]">
        <BrandLogo size="md" imageClassName="h-9" />
      </header>
      <main id="conteudo" className="mx-auto flex w-full max-w-[440px] flex-1 flex-col justify-center px-6 py-10">
        {children ?? <Outlet />}
      </main>
      <footer className="mx-auto w-full max-w-[440px] px-6 pb-[calc(env(safe-area-inset-bottom)+1.5rem)] text-xs text-text-muted">
        © {new Date().getFullYear()} {theme.brand.name}
      </footer>
    </div>
  );
}
