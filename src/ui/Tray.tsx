import {
  useEffect,
  useLayoutEffect,
  useRef,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { prefersReducedMotion, usePresence } from './usePresence';
import './ui.css';

export interface TrayProps {
  /** Id for the dock item's `aria-controls`. */
  id: string;
  open: boolean;
  /** Called on Escape, on the phone grabber, and when the sheet is dragged or flicked down. */
  onClose: () => void;
  /** Accessible name of the tray, normally the dock item's label. */
  label: string;
  /** Accessible name of the grabber button shown on phones, which closes the tray. */
  closeLabel: string;
  /** Where focus goes when the tray is closed from the keyboard, normally the dock item that opened it. */
  returnFocusRef?: RefObject<HTMLElement | null>;
  /** `fixed` (the default) floats the tray above the dock; `inline` leaves it in the flow, for previews. */
  placement?: 'fixed' | 'inline';
  /** `wide` (the default) spans the dock's width or more; `fit` is as wide as its contents. */
  size?: 'wide' | 'fit';
  /** The control that opened the tray, which it grows out of and shrinks back into. Defaults to `returnFocusRef`. */
  originRef?: RefObject<HTMLElement | null>;
  /**
   * Where focus goes on opening: `tray` (the default) is the tray itself, so
   * its name is read and Tab moves into it; `first` is its first control.
   */
  initialFocus?: 'tray' | 'first';
  /**
   * Closes the tray on a press anywhere outside it and the dock, for trays
   * that sit over a page rather than beside a note being written.
   */
  closeOnOutsidePress?: boolean;
  children: ReactNode;
}

/** How long the tray takes to leave, which is how long it stays mounted after closing. */
const EXIT_MS = 200;
/** A downward flick faster than this, in px per ms, closes the sheet however far it moved. */
const FLICK_VELOCITY = 0.5;
/** A drag past this share of the sheet's height closes it on release. */
const CLOSE_FRACTION = 0.3;
/** What a tray's first control can be. */
const FOCUSABLE = 'button:not([disabled]), a[href], input:not([disabled]), [tabindex="0"]';

/** Resistance past the top edge: the further the sheet is pulled up, the less it follows. */
function rubberband(overshoot: number, dimension: number): number {
  const constant = 0.55;
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

/**
 * A panel of options that opens from the tool dock, such as theme previews
 * or text styles. On wide screens it floats just above the dock and grows
 * from it; on phones it is a bottom sheet with a grabber, which follows the
 * finger and closes when dragged down far enough or flicked. It is not
 * modal: the note stays usable beside it. Opening moves focus into it;
 * Escape closes it and returns focus to `returnFocusRef`.
 */
export function Tray({
  id,
  open,
  onClose,
  label,
  closeLabel,
  returnFocusRef,
  placement = 'fixed',
  size = 'wide',
  originRef,
  initialFocus = 'tray',
  closeOnOutsidePress = false,
  children,
}: TrayProps) {
  const mounted = usePresence(open, prefersReducedMotion() ? 0 : EXIT_MS);
  const ref = useRef<HTMLElement>(null);
  const drag = useRef<{
    pointerId: number;
    startY: number;
    height: number;
    samples: { y: number; t: number }[];
  } | null>(null);
  /** Set when a drag ends, so the click that follows the pointer release does not also close the sheet. */
  const dragged = useRef(false);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!open || !el) return;
    // Grow from the opener: the transform origin sits under its centre, measured from the tray's layout box.
    const opener = (originRef ?? returnFocusRef)?.current;
    if (opener) {
      const style = getComputedStyle(el);
      const left = parseFloat(style.left) + parseFloat(style.marginLeft);
      const box = opener.getBoundingClientRect();
      const x = Math.min(Math.max(box.left + box.width / 2 - left, 24), el.offsetWidth - 24);
      if (Number.isFinite(x)) el.style.setProperty('--ui-tray-origin-x', `${Math.round(x)}px`);
    }
    const first = initialFocus === 'first' ? el.querySelector<HTMLElement>(`.ui-tray__body :is(${FOCUSABLE})`) : null;
    (first ?? el).focus({ preventScroll: true });
    // Measured once per opening; the opener does not move while its tray is open.
  }, [open]);

  useEffect(() => {
    if (!open || !closeOnOutsidePress) return;
    const onPointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target as Element | null;
      if (!target || ref.current?.contains(target) || target.closest('.ui-dock')) return;
      onClose();
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open, closeOnOutsidePress, onClose]);

  // A tray closed while it held focus hands focus back, so the keyboard is never left on a removed element.
  useEffect(() => {
    if (open) return;
    const tray = ref.current;
    if (tray && document.activeElement instanceof Node && tray.contains(document.activeElement)) {
      returnFocusRef?.current?.focus({ preventScroll: true });
    }
  }, [open, returnFocusRef]);

  if (!mounted) return null;

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape') return;
    event.stopPropagation();
    onClose();
  };

  const setOffset = (y: number | null) => {
    const el = ref.current;
    if (!el) return;
    if (y === null) {
      el.style.removeProperty('translate');
      el.style.removeProperty('transition');
    } else {
      el.style.translate = `0 ${y}px`;
      el.style.transition = 'none';
    }
  };

  const onPointerDown = (event: PointerEvent<HTMLElement>) => {
    // Only the sheet drags, and only from its grabber strip; ignore a second finger.
    if (drag.current || !window.matchMedia('(max-width: 640px)').matches) return;
    const el = ref.current;
    if (!el) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = {
      pointerId: event.pointerId,
      startY: event.clientY,
      height: el.offsetHeight,
      samples: [{ y: event.clientY, t: event.timeStamp }],
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId) return;
    const dy = event.clientY - d.startY;
    setOffset(dy >= 0 ? dy : rubberband(dy, d.height));
    d.samples.push({ y: event.clientY, t: event.timeStamp });
    if (d.samples.length > 6) d.samples.shift();
  };

  const onPointerUp = (event: PointerEvent<HTMLElement>) => {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId) return;
    drag.current = null;
    const dy = event.clientY - d.startY;
    dragged.current = Math.abs(dy) > 4;
    const first = d.samples[0];
    const elapsed = Math.max(1, event.timeStamp - first.t);
    const velocity = (event.clientY - first.y) / elapsed;
    const el = ref.current;
    if (dy > 4 && (velocity > FLICK_VELOCITY || dy > d.height * CLOSE_FRACTION)) {
      // Hand the sheet to the closing transition from exactly where the finger left it.
      if (el) el.style.removeProperty('transition');
      onClose();
      requestAnimationFrame(() => setOffset(null));
      return;
    }
    // Not far enough: settle back with a little bounce, since the hand threw it.
    if (el) {
      el.style.transition = 'translate var(--ui-spring-bouncy-duration) var(--ui-spring-bouncy)';
      el.style.translate = '0 0';
      window.setTimeout(() => {
        if (!drag.current) setOffset(null);
      }, 460);
    }
  };

  return (
    <section
      ref={ref}
      id={id}
      role="dialog"
      aria-label={label}
      tabIndex={-1}
      className={`ui-material ui-tray ui-tray--${placement} ui-tray--${size}`}
      data-open={open}
      onKeyDown={onKeyDown}
    >
      <div
        className="ui-tray__handle"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <button
          type="button"
          className="ui-tray__grabber"
          aria-label={closeLabel}
          onClick={() => {
            if (dragged.current) dragged.current = false;
            else onClose();
          }}
        />
      </div>
      <div className="ui-tray__body">{children}</div>
    </section>
  );
}
