import { useCallback, useSyncExternalStore } from 'react';
import { readStorage, writeStorage } from '../lib/storage';
import { isAndroid, isIos, isStandalone } from './platform';

/** Chromium `beforeinstallprompt` event (not in lib.dom). */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

const DISMISS_KEY = 'install.dismissedAt';
const DISMISS_DAYS = 30;

interface InstallState {
  deferred: BeforeInstallPromptEvent | null;
  installed: boolean;
  dismissedAt: number | null;
}

let state: InstallState = {
  deferred: null,
  installed: false,
  dismissedAt: Number(readStorage(DISMISS_KEY)) || null,
};
const listeners = new Set<() => void>();

function setState(patch: Partial<InstallState>) {
  state = { ...state, ...patch };
  for (const l of listeners) l();
}

let listening = false;
/**
 * Captures `beforeinstallprompt` as early as possible (called from main.tsx before React renders,
 * otherwise Chrome may fire it before any component subscribes).
 */
export function initInstallCapture(): void {
  if (listening || typeof window === 'undefined') return;
  listening = true;
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    setState({ deferred: event as BeforeInstallPromptEvent });
  });
  window.addEventListener('appinstalled', () => setState({ deferred: null, installed: true }));
}

/** Tests only: forget the captured prompt, the install and the dismiss memory (module state). */
export function resetInstallStateForTests(): void {
  setState({ deferred: null, installed: false, dismissedAt: null });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export type InstallPlatform = 'android' | 'ios' | 'desktop' | 'other';

export interface InstallPromptApi {
  /** Already running as an installed app (or installed during this session). */
  isInstalled: boolean;
  /** A native install prompt is available (Android/desktop Chromium). */
  canPrompt: boolean;
  /** iOS Safari-style manual instructions are needed (Share → Add to Home Screen). */
  needsIosInstructions: boolean;
  platform: InstallPlatform;
  /** Whether the banner should be shown (installable, not installed, not dismissed recently). */
  shouldShowBanner: boolean;
  /** Opens the native prompt. Resolves true when the user accepted. */
  promptInstall: () => Promise<boolean>;
  /** Hides the banner for 30 days. */
  dismiss: () => void;
}

/** PWA install state (Android `beforeinstallprompt`, iOS instructions, dismiss memory). */
export function useInstallPrompt(): InstallPromptApi {
  const snapshot = useSyncExternalStore(subscribe, () => state, () => state);
  const standalone = isStandalone();
  const ios = isIos();
  const platform: InstallPlatform = ios ? 'ios' : isAndroid() ? 'android' : snapshot.deferred ? 'desktop' : 'other';
  const isInstalled = standalone || snapshot.installed;
  const canPrompt = !isInstalled && snapshot.deferred !== null;
  const needsIosInstructions = !isInstalled && ios;
  const dismissedRecently = snapshot.dismissedAt !== null && Date.now() - snapshot.dismissedAt < DISMISS_DAYS * 86_400_000;

  const promptInstall = useCallback(async () => {
    const deferred = state.deferred;
    if (!deferred) return false;
    await deferred.prompt();
    const choice = await deferred.userChoice.catch(() => ({ outcome: 'dismissed' as const }));
    setState({ deferred: null, installed: choice.outcome === 'accepted' || state.installed });
    return choice.outcome === 'accepted';
  }, []);

  const dismiss = useCallback(() => {
    const now = Date.now();
    writeStorage(DISMISS_KEY, String(now));
    setState({ dismissedAt: now });
  }, []);

  return {
    isInstalled,
    canPrompt,
    needsIosInstructions,
    platform,
    shouldShowBanner: !isInstalled && !dismissedRecently && (canPrompt || needsIosInstructions),
    promptInstall,
    dismiss,
  };
}
