/** Device/browser detection for install & push UX. */

export function isIos(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent;
  // iPadOS 13+ reports as Mac with touch.
  return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

export type IosBrowser = 'safari' | 'other' | 'in-app';

/**
 * Which iOS browser the page runs in, for the “Adicionar à Tela de Início” steps: Safari; another
 * browser (Chrome/Firefox/Edge — the Share button sits in the address bar, iOS 16.4+); or an app's
 * built-in browser (Instagram, Facebook, Google app…) that has no “Add to Home Screen” at all, so the
 * page must be opened in Safari first. Null when not iOS.
 */
export function iosBrowser(): IosBrowser | null {
  if (!isIos()) return null;
  const ua = navigator.userAgent;
  if (/FBAN|FBAV|FB_IAB|Instagram|LinkedInApp|Line\/|GSA\/|Snapchat|TikTok|musical_ly|Twitter/i.test(ua)) return 'in-app';
  if (/CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo|YaBrowser/i.test(ua)) return 'other';
  return 'safari';
}

export function isAndroid(): boolean {
  return typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent);
}

/** Running as an installed app (home screen / standalone window). */
export function isStandalone(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = navigator as Navigator & { standalone?: boolean };
  return (
    nav.standalone === true ||
    window.matchMedia?.('(display-mode: standalone)').matches === true ||
    window.matchMedia?.('(display-mode: fullscreen)').matches === true
  );
}

/** iOS major.minor version (null when not iOS or unknown). */
export function iosVersion(): number | null {
  if (!isIos()) return null;
  const match = /OS (\d+)[_.](\d+)/.exec(navigator.userAgent);
  if (!match) return null;
  return Number(match[1]) + Number(match[2]) / 10;
}

export function pushSupported(): boolean {
  return typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
}
