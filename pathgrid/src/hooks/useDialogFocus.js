import { useCallback, useEffect } from 'react';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]';

/** Keyboard-reachable elements inside `container`, in document order. */
export const focusableIn = (container) => [...container.querySelectorAll(FOCUSABLE)]
  .filter((el) => el.tabIndex >= 0 && !el.closest('[inert]'));

/**
 * Focus handling for a modal dialog (WAI-ARIA dialog pattern):
 * - focuses the dialog when it opens;
 * - keeps Tab and Shift+Tab inside it;
 * - gives focus back to whatever was focused before (usually the button
 *   that opened it) when it closes.
 *
 * Call the returned handler from the dialog's onKeyDown.
 *
 * @param {{ current: HTMLElement | null }} ref - the element with role="dialog" (tabIndex -1)
 * @returns {(event: KeyboardEvent) => void}
 */
export default function useDialogFocus(ref) {
  useEffect(() => {
    const opener = document.activeElement;
    ref.current?.focus();
    return () => {
      if (opener instanceof HTMLElement && opener !== document.body && opener.isConnected) opener.focus();
    };
  }, [ref]);

  return useCallback((event) => {
    if (event.key !== 'Tab' || !ref.current) return;
    const items = focusableIn(ref.current);
    if (items.length === 0) {
      event.preventDefault();
      return;
    }
    const first = items[0];
    const last = items[items.length - 1];
    const active = document.activeElement;
    const outside = !ref.current.contains(active);
    if (event.shiftKey && (active === first || active === ref.current || outside)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && (active === last || outside)) {
      event.preventDefault();
      first.focus();
    }
  }, [ref]);
}
