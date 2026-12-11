import { type ThemeConfig, googleFontsHref, themeColorScheme, themeToCssVars } from '@jornada/shared';

const FONTS_LINK_ID = 'jr-theme-fonts';
const PRECONNECT_ID = 'jr-theme-fonts-preconnect';

function ensureMeta(doc: Document, name: string, content: string): void {
  let meta = doc.head.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (!meta) {
    meta = doc.createElement('meta');
    meta.name = name;
    doc.head.appendChild(meta);
  }
  if (meta.content !== content) meta.content = content;
}

function ensureLink(doc: Document, rel: string, href: string, attrs: Record<string, string> = {}): void {
  // Respect links injected server-side (production): only add when missing.
  if (doc.head.querySelector(`link[rel="${rel}"]`)) return;
  const link = doc.createElement('link');
  link.rel = rel;
  link.href = href;
  for (const [k, v] of Object.entries(attrs)) link.setAttribute(k, v);
  doc.head.appendChild(link);
}

/** Applies the theme CSS variables (`--jr-*`) on an element (default `:root`). */
export function applyThemeVars(theme: ThemeConfig, target: HTMLElement = document.documentElement): void {
  for (const [name, value] of Object.entries(themeToCssVars(theme))) {
    target.style.setProperty(name, value);
  }
}

/** Adds/updates the Google Fonts stylesheet of the theme (removes it when the theme has none). */
export function applyThemeFonts(theme: ThemeConfig, doc: Document = document): void {
  const href = googleFontsHref(theme);
  const existing = doc.getElementById(FONTS_LINK_ID) as HTMLLinkElement | null;
  // A server-injected fonts link (production) with the same URL is enough.
  const injected = Array.from(doc.head.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')).find(
    (l) => l.id !== FONTS_LINK_ID && href !== null && l.href === href,
  );
  if (!href || injected) {
    existing?.remove();
    return;
  }
  if (!doc.getElementById(PRECONNECT_ID)) {
    const pre = doc.createElement('link');
    pre.id = PRECONNECT_ID;
    pre.rel = 'preconnect';
    pre.href = 'https://fonts.gstatic.com';
    pre.crossOrigin = 'anonymous';
    doc.head.appendChild(pre);
  }
  if (existing) {
    if (existing.href !== href) existing.href = href;
    return;
  }
  const link = doc.createElement('link');
  link.id = FONTS_LINK_ID;
  link.rel = 'stylesheet';
  link.href = href;
  doc.head.appendChild(link);
}

export interface HeadOptions {
  title?: string;
  iconUrl?: string;
  /** Add `<link rel="manifest">` when missing (dev; production injects it). */
  manifest?: boolean;
}

/** Title, theme-color, color-scheme, iOS status bar, apple title, manifest and icons (only adds links that are missing). */
export function applyDocumentHead(theme: ThemeConfig, options: HeadOptions = {}, doc: Document = document): void {
  doc.title = options.title ?? theme.pwa.appName;
  ensureMeta(doc, 'theme-color', theme.pwa.themeColor);
  // Same values the server injects (spa.ts): one meta each, following the theme background.
  const scheme = themeColorScheme(theme);
  ensureMeta(doc, 'color-scheme', scheme);
  ensureMeta(doc, 'apple-mobile-web-app-status-bar-style', scheme === 'dark' ? 'black-translucent' : 'default');
  ensureMeta(doc, 'apple-mobile-web-app-title', theme.pwa.shortName);
  ensureMeta(doc, 'application-name', theme.pwa.appName);
  if (options.manifest !== false) ensureLink(doc, 'manifest', '/manifest.webmanifest');
  if (options.iconUrl) {
    ensureLink(doc, 'icon', options.iconUrl, { type: 'image/png' });
    ensureLink(doc, 'apple-touch-icon', options.iconUrl);
  }
}

/** Everything at once: CSS variables on :root, fonts and document head. */
export function applyTheme(theme: ThemeConfig, options: HeadOptions = {}, doc: Document = document): void {
  applyThemeVars(theme, doc.documentElement);
  applyThemeFonts(theme, doc);
  applyDocumentHead(theme, options, doc);
}
