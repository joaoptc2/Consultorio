import { useCallback, useMemo, useRef } from 'react';

/**
 * Radix `Dialog.Content` focus handlers for modals opened by state (no Radix `Trigger`): Radix
 * would return focus to a null trigger — i.e. to <body> — on close. Remembers what had focus when
 * the modal opened and gives it back on close (keyboard and screen-reader users keep their place).
 * When that element is gone (e.g. a menu item that opened the sheet), Radix's default applies.
 */
export function useReturnFocus() {
  const returnFocusRef = useRef<HTMLElement | null>(null);
  const onOpenAutoFocus = useCallback(() => {
    const active = document.activeElement;
    returnFocusRef.current = active instanceof HTMLElement && active !== document.body ? active : null;
  }, []);
  const onCloseAutoFocus = useCallback((event: Event) => {
    const target = returnFocusRef.current;
    returnFocusRef.current = null;
    if (!target?.isConnected) return;
    event.preventDefault();
    target.focus();
  }, []);
  return useMemo(() => ({ onOpenAutoFocus, onCloseAutoFocus }), [onOpenAutoFocus, onCloseAutoFocus]);
}
