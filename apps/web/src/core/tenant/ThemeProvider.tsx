import { type BootstrapResponse, type ThemeConfig, themeToCssVars } from '@jornada/shared';
import { type CSSProperties, type ReactNode, createContext, useContext, useLayoutEffect, useMemo } from 'react';
import { applyTheme } from './applyTheme';

export interface ThemeContextValue {
  theme: ThemeConfig;
  assets: BootstrapResponse['assets'];
}

const ThemeContext = createContext<ThemeContextValue | null>(null);

export interface ThemeProviderProps {
  theme: ThemeConfig;
  assets: BootstrapResponse['assets'];
  /** Document title (default `theme.pwa.appName`). */
  title?: string;
  children: ReactNode;
}

/**
 * Applies the tenant theme to the document: `--jr-*` variables on :root, Google Fonts link,
 * `document.title`, `theme-color` and Apple meta. In production the API already injected the same
 * values in index.html, so this is a no-op visually (no brand flash).
 */
export function ThemeProvider({ theme, assets, title, children }: ThemeProviderProps) {
  useLayoutEffect(() => {
    applyTheme(theme, { title, iconUrl: assets.iconUrl });
  }, [theme, assets.iconUrl, title]);
  const value = useMemo(() => ({ theme, assets }), [theme, assets]);
  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

/** `{ theme, assets }` of the current tenant. */
export function useTheme(): ThemeContextValue {
  const value = useContext(ThemeContext);
  if (!value) throw new Error('useTheme must be used inside <ThemeProvider>');
  return value;
}

/**
 * Scopes a different theme to a subtree via inline CSS variables (e.g. live preview in the
 * platform appearance editor). Tokens (`bg-surface`…) inside it resolve to the scoped theme.
 */
export function ThemeScope({
  theme,
  className,
  style,
  children,
}: {
  theme: ThemeConfig;
  className?: string;
  style?: CSSProperties;
  children: ReactNode;
}) {
  const vars = useMemo(() => themeToCssVars(theme) as CSSProperties, [theme]);
  return (
    <div
      className={className}
      style={{
        ...vars,
        colorScheme: 'var(--jr-color-scheme)',
        fontFamily: 'var(--jr-font-sans)',
        color: 'var(--jr-text)',
        fontSize: 'var(--jr-base-size)',
        ...style,
      }}
    >
      {children}
    </div>
  );
}
