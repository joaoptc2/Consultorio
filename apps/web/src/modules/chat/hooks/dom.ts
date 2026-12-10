/**
 * Browser helpers of the chat screens: page visibility, the visual viewport (iOS keyboard) and
 * the “read while visible” rule.
 */
import { useEffect, useRef, useState } from 'react';

/** `document.visibilityState === 'visible'`, kept in sync. */
export function useDocumentVisible(): boolean {
  const [visible, setVisible] = useState(() => typeof document === 'undefined' || document.visibilityState !== 'hidden');
  useEffect(() => {
    const update = () => setVisible(document.visibilityState !== 'hidden');
    document.addEventListener('visibilitychange', update);
    window.addEventListener('focus', update);
    return () => {
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('focus', update);
    };
  }, []);
  return visible;
}

export interface VisualViewportState {
  /** Visible height in px (null when the API is missing → use 100dvh). */
  height: number | null;
  /** How far the visual viewport is scrolled inside the layout viewport (iOS with the keyboard open). */
  offsetTop: number;
  /** On-screen keyboard (or another overlay) is covering part of the layout viewport. */
  keyboardOpen: boolean;
}

function readViewport(): VisualViewportState {
  const vv = typeof window !== 'undefined' ? window.visualViewport : null;
  if (!vv) return { height: null, offsetTop: 0, keyboardOpen: false };
  const zoomed = Math.abs(vv.scale - 1) > 0.01;
  return {
    height: Math.round(vv.height),
    offsetTop: zoomed ? 0 : Math.max(0, Math.round(vv.offsetTop)),
    keyboardOpen: !zoomed && window.innerHeight - vv.height > 120,
  };
}

/**
 * Tracks `window.visualViewport`. A fixed full-screen container sized to `height` and shifted by
 * `offsetTop` keeps the composer right above the iOS keyboard (Safari does not resize the layout
 * viewport when the keyboard opens; Android does, and then height simply equals innerHeight).
 */
export function useVisualViewport(): VisualViewportState {
  const [state, setState] = useState<VisualViewportState>(readViewport);
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv) return;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() =>
        setState((prev) => {
          const next = readViewport();
          return prev.height === next.height && prev.offsetTop === next.offsetTop && prev.keyboardOpen === next.keyboardOpen ? prev : next;
        }),
      );
    };
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    window.addEventListener('orientationchange', update);
    update();
    return () => {
      cancelAnimationFrame(frame);
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      window.removeEventListener('orientationchange', update);
    };
  }, []);
  return state;
}

/**
 * Calls `markRead` when the thread is on screen, the tab is visible and there is something unread.
 * Single-flight: a new attempt waits for the previous request; failures retry on the next change.
 */
export function useAutoMarkRead({
  active,
  unread,
  markRead,
}: {
  /** Thread mounted and data loaded. */
  active: boolean;
  /** Unread count known by the client (0 = nothing to do). */
  unread: number;
  markRead: () => Promise<unknown>;
}): void {
  const visible = useDocumentVisible();
  const inFlight = useRef(false);
  const latest = useRef(markRead);
  latest.current = markRead;

  useEffect(() => {
    if (!active || !visible || unread <= 0 || inFlight.current) return;
    const id = setTimeout(() => {
      inFlight.current = true;
      void latest.current()
        .catch(() => undefined)
        .finally(() => {
          inFlight.current = false;
        });
    }, 350);
    return () => clearTimeout(id);
  }, [active, visible, unread]);
}

/** True on devices with a precise pointer (desktop): Enter sends, composer gets focus on open. */
export function prefersFinePointer(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: fine)').matches;
}
