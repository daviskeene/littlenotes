import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';

const FOCUSABLE = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => el.tabIndex >= 0 && !el.closest('[inert]') && el.getClientRects().length > 0,
  );
}

/**
 * Makes `sheetRef` behave as a modal dialog while mounted: everything else in
 * `<body>` is inert, the page behind stops scrolling, focus moves into the
 * sheet and Tab cycles within it, Escape calls `onClose`, and focus returns to
 * whatever had it before (normally the trigger) on unmount.
 *
 * `backdropRef` is the sheet's top-level ancestor rendered directly into
 * `<body>`, which is the one child left interactive.
 */
export function useModal(
  backdropRef: RefObject<HTMLElement | null>,
  sheetRef: RefObject<HTMLElement | null>,
  onClose: () => void,
): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useLayoutEffect(() => {
    const backdrop = backdropRef.current;
    const sheet = sheetRef.current;
    if (!backdrop || !sheet) return;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;

    // Only elements that were interactive are made inert, so restoring never un-inerts something else's.
    const inerted: Element[] = [];
    for (const child of Array.from(document.body.children)) {
      if (child === backdrop || child.hasAttribute('inert')) continue;
      child.setAttribute('inert', '');
      inerted.push(child);
    }

    // Hiding the scrollbar would widen the page; padding keeps the content behind from shifting.
    const root = document.documentElement;
    const scrollbar = window.innerWidth - root.clientWidth;
    const saved = { overflow: root.style.overflow, paddingRight: root.style.paddingRight };
    root.style.overflow = 'hidden';
    if (scrollbar > 0) root.style.paddingRight = `${scrollbar}px`;

    sheet.focus({ preventScroll: true });

    return () => {
      for (const el of inerted) el.removeAttribute('inert');
      root.style.overflow = saved.overflow;
      root.style.paddingRight = saved.paddingRight;
      if (previous?.isConnected) previous.focus({ preventScroll: true });
    };
  }, [backdropRef, sheetRef]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const sheet = sheetRef.current;
      if (!sheet) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusableIn(sheet);
      if (items.length === 0) {
        event.preventDefault();
        sheet.focus({ preventScroll: true });
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const outside = !(active instanceof Node) || !sheet.contains(active);
      if (event.shiftKey && (active === first || active === sheet || outside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (active === last || outside)) {
        event.preventDefault();
        first.focus();
      }
    };
    // Capture, so app shortcuts registered on the document never see keys meant for the dialog.
    document.addEventListener('keydown', onKeyDown, true);
    return () => document.removeEventListener('keydown', onKeyDown, true);
  }, [sheetRef]);
}
