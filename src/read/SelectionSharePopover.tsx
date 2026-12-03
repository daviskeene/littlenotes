import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { QuotesIcon } from '@phosphor-icons/react/dist/csr/Quotes';
import { copy } from '../copy';
import { ICON_SIZE } from '../ui/icons';
import { isShareableSelection, sanitizeSelectionText } from './snippet';

export interface SelectionSharePopoverProps {
  /** The open note's `.rd-sheet` element; selections outside it are ignored. */
  sheetRef: RefObject<HTMLElement | null>;
  /** True while the snippet dialog is open so the pill stays hidden behind it. */
  suspended: boolean;
  /** Opens the snippet dialog pre-populated with the reader's selected text. */
  onShare: (selectedText: string) => void;
}

interface PopoverState {
  open: boolean;
  text: string;
  /** Viewport coordinates of the selection's bounding box. */
  x: number;
  top: number;
  bottom: number;
}

const CLOSED: PopoverState = { open: false, text: '', x: 0, top: 0, bottom: 0 };
const EDGE_PX = 12;
const OFFSET_PX = 10;

function prefersBelow(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
}

function samePopover(a: PopoverState, b: PopoverState): boolean {
  return a.open === b.open && a.text === b.text && a.x === b.x && a.top === b.top && a.bottom === b.bottom;
}

function isNodeInside(root: HTMLElement, node: Node | null): boolean {
  if (!node) return false;
  return root.contains(node.nodeType === Node.TEXT_NODE ? node.parentNode : node);
}

/**
 * Floating pill near text the reader highlights inside an open `link` note's
 * `.rd-sheet`, styled in the note's chrome tone. Clicking it opens the Share
 * Snippet modal pre-filled with that selection.
 */
export function SelectionSharePopover({ sheetRef, suspended, onShare }: SelectionSharePopoverProps) {
  const [popover, setPopover] = useState<PopoverState>(CLOSED);
  const pillRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);

  const sync = useCallback(() => {
    if (suspended || draggingRef.current) {
      setPopover((prev) => (prev.open ? CLOSED : prev));
      return;
    }

    const sheet = sheetRef.current;
    const selection = window.getSelection();
    if (!sheet || !selection || selection.isCollapsed || selection.rangeCount === 0) {
      setPopover((prev) => (prev.open ? CLOSED : prev));
      return;
    }

    const range = selection.getRangeAt(0);
    if (!isNodeInside(sheet, range.startContainer) || !isNodeInside(sheet, range.endContainer)) {
      setPopover((prev) => (prev.open ? CLOSED : prev));
      return;
    }

    const raw = selection.toString();
    if (!isShareableSelection(raw)) {
      setPopover((prev) => (prev.open ? CLOSED : prev));
      return;
    }

    let rect = range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      const first = range.getClientRects()[0];
      if (!first) {
        setPopover((prev) => (prev.open ? CLOSED : prev));
        return;
      }
      rect = first;
    }

    // Hide if the selection has scrolled completely out of the viewport.
    if (rect.bottom < 0 || rect.top > window.innerHeight) {
      setPopover((prev) => (prev.open ? CLOSED : prev));
      return;
    }

    const next: PopoverState = {
      open: true,
      text: sanitizeSelectionText(raw),
      x: Math.round(rect.left + rect.width / 2),
      top: Math.round(rect.top),
      bottom: Math.round(rect.bottom),
    };
    setPopover((prev) => (samePopover(prev, next) ? prev : next));
  }, [sheetRef, suspended]);

  useEffect(() => {
    if (suspended) {
      setPopover(CLOSED);
      return;
    }

    let rafId = 0;
    const scheduleSync = () => {
      window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(sync);
    };

    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (pillRef.current?.contains(target)) return;
      if (sheetRef.current && isNodeInside(sheetRef.current, target)) {
        draggingRef.current = true;
        setPopover((prev) => (prev.open ? CLOSED : prev));
      }
    };

    const onPointerUp = () => {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      scheduleSync();
    };

    const onKeyUp = () => scheduleSync();

    document.addEventListener('selectionchange', scheduleSync);
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('pointerup', onPointerUp);
    document.addEventListener('pointercancel', onPointerUp);
    document.addEventListener('keyup', onKeyUp);
    window.addEventListener('scroll', scheduleSync, { passive: true });
    window.addEventListener('resize', scheduleSync, { passive: true });

    return () => {
      window.cancelAnimationFrame(rafId);
      document.removeEventListener('selectionchange', scheduleSync);
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('pointerup', onPointerUp);
      document.removeEventListener('pointercancel', onPointerUp);
      document.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('scroll', scheduleSync);
      window.removeEventListener('resize', scheduleSync);
    };
  }, [sheetRef, suspended, sync]);

  useLayoutEffect(() => {
    const el = pillRef.current;
    if (!el || !popover.open) return;
    const width = el.offsetWidth;
    const height = el.offsetHeight;
    const maxLeft = Math.max(EDGE_PX, window.innerWidth - width - EDGE_PX);
    const left = Math.max(EDGE_PX, Math.min(maxLeft, popover.x - width / 2));

    const above = popover.top - height - OFFSET_PX;
    const below = popover.bottom + OFFSET_PX;
    const fitsAbove = !prefersBelow() && above >= EDGE_PX;
    const fitsBelow = below + height <= window.innerHeight - EDGE_PX;
    const placeAbove = fitsAbove || (!fitsBelow && above >= EDGE_PX);
    const top = placeAbove
      ? Math.max(EDGE_PX, above)
      : Math.min(Math.max(EDGE_PX, window.innerHeight - height - EDGE_PX), below);

    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
    el.dataset.placement = placeAbove ? 'above' : 'below';
  });

  if (!popover.open) return null;

  return (
    <div
      ref={pillRef}
      className="rd-snippet-pill ui-material"
      role="toolbar"
      aria-label={copy.snippet.selectionToolbarLabel}
    >
      <button
        type="button"
        className="rd-snippet-pill__btn"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          const text = popover.text;
          setPopover(CLOSED);
          onShare(text);
        }}
      >
        <QuotesIcon size={ICON_SIZE.sm} />
        <span>{copy.snippet.trigger}</span>
      </button>
    </div>
  );
}
