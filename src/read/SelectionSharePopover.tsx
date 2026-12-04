import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { QuotesIcon } from '@phosphor-icons/react/dist/csr/Quotes';
import { copy } from '../copy';
import { ICON_SIZE } from '../ui/icons';
import {
  isShareableSelection,
  plainTextOfRuns,
  sameMarks,
  sanitizeSelectionRuns,
  type SnippetMarks,
  type SnippetRun,
  type SnippetSelection,
} from './snippet';

export interface SelectionSharePopoverProps {
  /** The open note's `.rd-sheet` element; selections outside it are ignored. */
  sheetRef: RefObject<HTMLElement | null>;
  /** True while the snippet dialog is open so the pill stays hidden behind it. */
  suspended: boolean;
  /** Opens the snippet dialog pre-populated with the reader's selected text and inline formatting. */
  onShare: (selection: SnippetSelection) => void;
}

interface PopoverState {
  open: boolean;
  selection: SnippetSelection;
  /** Viewport coordinates of the selection's bounding box. */
  x: number;
  top: number;
  bottom: number;
}

const EMPTY_SELECTION: SnippetSelection = { text: '', runs: [], isQuote: false };
const CLOSED: PopoverState = { open: false, selection: EMPTY_SELECTION, x: 0, top: 0, bottom: 0 };
const EDGE_PX = 12;
const OFFSET_PX = 10;
/**
 * How long the pill stays up after a press on it ends. A tap on a phone can
 * collapse the selection before the tap's `click` arrives, so the pill holds
 * the text it was offering until the click lands or this time runs out.
 */
const PRESS_GRACE_MS = 600;

/** Elements whose text a reader sees as its own paragraph, or as its own line. */
const PARAGRAPH_TAGS = new Set(['P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'BLOCKQUOTE', 'PRE', 'UL', 'OL', 'FIGURE']);
const LINE_TAGS = new Set(['LI', 'DIV']);
const SKIP_TAGS = new Set(['SVG', 'BUTTON', 'IFRAME', 'IMG']);

function prefersBelow(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
}

function sameRuns(a: readonly SnippetRun[], b: readonly SnippetRun[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i].text !== b[i].text || !sameMarks(a[i].marks, b[i].marks)) return false;
  }
  return true;
}

function samePopover(a: PopoverState, b: PopoverState): boolean {
  return (
    a.open === b.open &&
    a.x === b.x &&
    a.top === b.top &&
    a.bottom === b.bottom &&
    a.selection.text === b.selection.text &&
    a.selection.isQuote === b.selection.isQuote &&
    sameRuns(a.selection.runs, b.selection.runs)
  );
}

function isNodeInside(root: HTMLElement, node: Node | null): boolean {
  if (!node) return false;
  return root.contains(node.nodeType === Node.TEXT_NODE ? node.parentNode : node);
}

/** Applies inline formatting tags (bold, italic, underline, strikethrough); links and list markers are intentionally ignored. */
function applyTagMark(marks: SnippetMarks | undefined, tagName: string): SnippetMarks | undefined {
  if (tagName === 'STRONG' || tagName === 'B') return { ...marks, bold: true };
  if (tagName === 'EM' || tagName === 'I') return { ...marks, italic: true };
  if (tagName === 'U') return { ...marks, underline: true };
  if (tagName === 'S' || tagName === 'DEL' || tagName === 'STRIKE') return { ...marks, strike: true };
  return marks;
}

/** Collects inline marks and blockquote context inherited from ancestors above `range.commonAncestorContainer`. */
function inheritedContext(node: Node, stopAt: Element): { marks: SnippetMarks | undefined; isQuote: boolean } {
  let marks: SnippetMarks | undefined;
  let isQuote = false;
  let current: Node | null = node.nodeType === Node.TEXT_NODE ? node.parentNode : node;
  while (current && current !== stopAt) {
    if (current.nodeType === Node.ELEMENT_NODE) {
      const tag = current.nodeName.toUpperCase();
      marks = applyTagMark(marks, tag);
      if (tag === 'BLOCKQUOTE') isQuote = true;
    }
    current = current.parentNode;
  }
  return { marks, isQuote };
}

/** Walks a cloned DOM fragment and emits styled text runs with paragraph/line breaks. */
function collectRuns(node: Node, marks: SnippetMarks | undefined, out: SnippetRun[]): void {
  if (node.nodeType === Node.TEXT_NODE) {
    const text = node.textContent ?? '';
    if (text) out.push(marks ? { text, marks } : { text });
    return;
  }
  if (node.nodeType !== Node.ELEMENT_NODE && node.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) return;

  const tag = node.nodeName.toUpperCase();
  if (tag === 'BR') {
    out.push({ text: '\n' });
    return;
  }
  if (SKIP_TAGS.has(tag)) return;

  const nextMarks = node.nodeType === Node.ELEMENT_NODE ? applyTagMark(marks, tag) : marks;
  const isPara = PARAGRAPH_TAGS.has(tag);
  const isLine = LINE_TAGS.has(tag);

  if (isPara) out.push({ text: '\n\n' });
  else if (isLine) out.push({ text: '\n' });

  for (const child of Array.from(node.childNodes)) {
    collectRuns(child, nextMarks, out);
  }

  if (isPara) out.push({ text: '\n\n' });
  else if (isLine) out.push({ text: '\n' });
}

/**
 * Extracts sanitized inline runs (preserving bold, italic, underline, and
 * strikethrough, while ignoring links and list bullets) from a DOM `Range`
 * inside `body`.
 */
export function extractSelectionFromRange(range: Range, body: Element): SnippetSelection {
  const { marks, isQuote } = inheritedContext(range.commonAncestorContainer, body);
  const rawRuns: SnippetRun[] = [];
  collectRuns(range.cloneContents(), marks, rawRuns);
  const runs = sanitizeSelectionRuns(rawRuns);
  return {
    text: plainTextOfRuns(runs),
    runs,
    isQuote,
  };
}

/**
 * The part of `range` inside the note's body, leaving out its title and
 * signature, which the snippet card draws on its own. Null when the range
 * holds none of the body.
 */
function bodyRange(range: Range, sheet: HTMLElement): { range: Range; body: Element } | null {
  const body = sheet.querySelector('.ws-body');
  if (!body || !range.intersectsNode(body)) return null;
  const bounds = document.createRange();
  bounds.selectNodeContents(body);
  const clipped = range.cloneRange();
  if (clipped.compareBoundaryPoints(Range.START_TO_START, bounds) < 0) {
    clipped.setStart(bounds.startContainer, bounds.startOffset);
  }
  if (clipped.compareBoundaryPoints(Range.END_TO_END, bounds) > 0) {
    clipped.setEnd(bounds.endContainer, bounds.endOffset);
  }
  return clipped.collapsed ? null : { range: clipped, body };
}

/**
 * Floating pill near text the reader highlights inside an open `link` note's
 * `.rd-sheet`, styled in the note's chrome tone. Clicking it opens the Share
 * Snippet modal pre-filled with the body text of that selection.
 */
export function SelectionSharePopover({ sheetRef, suspended, onShare }: SelectionSharePopoverProps) {
  const [popover, setPopover] = useState<PopoverState>(CLOSED);
  const pillRef = useRef<HTMLDivElement>(null);
  const draggingRef = useRef(false);
  /** True from a press on the pill until its click, or until `PRESS_GRACE_MS` after the press ends. */
  const pressingRef = useRef(false);
  const pressTimer = useRef<number | undefined>(undefined);

  const sync = useCallback(() => {
    if (suspended || draggingRef.current) {
      setPopover((prev) => (prev.open ? CLOSED : prev));
      return;
    }
    if (pressingRef.current) return;

    const sheet = sheetRef.current;
    const selection = window.getSelection();
    if (!sheet || !selection || selection.isCollapsed || selection.rangeCount === 0) {
      setPopover((prev) => (prev.open ? CLOSED : prev));
      return;
    }

    const selected = selection.getRangeAt(0);
    if (!isNodeInside(sheet, selected.startContainer) || !isNodeInside(sheet, selected.endContainer)) {
      setPopover((prev) => (prev.open ? CLOSED : prev));
      return;
    }

    const clipped = bodyRange(selected, sheet);
    const extracted = clipped ? extractSelectionFromRange(clipped.range, clipped.body) : null;
    if (!clipped || !extracted || !isShareableSelection(extracted.text)) {
      setPopover((prev) => (prev.open ? CLOSED : prev));
      return;
    }

    let rect = clipped.range.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      const first = clipped.range.getClientRects()[0];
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
      selection: extracted,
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
      if (pressingRef.current) {
        window.clearTimeout(pressTimer.current);
        pressTimer.current = window.setTimeout(() => {
          pressingRef.current = false;
          scheduleSync();
        }, PRESS_GRACE_MS);
      }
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
      window.clearTimeout(pressTimer.current);
      pressingRef.current = false;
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
        // Keeps the selection and focus where they are on a mouse press, and holds the pill and its
        // text through a tap that collapses the selection before the click arrives.
        onPointerDown={(event) => {
          event.preventDefault();
          window.clearTimeout(pressTimer.current);
          pressingRef.current = true;
        }}
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          window.clearTimeout(pressTimer.current);
          pressingRef.current = false;
          const nextSelection = popover.selection;
          setPopover(CLOSED);
          onShare(nextSelection);
        }}
      >
        <QuotesIcon size={ICON_SIZE.sm} />
        <span>{copy.snippet.trigger}</span>
      </button>
    </div>
  );
}
