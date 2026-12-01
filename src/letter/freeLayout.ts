import { useSyncExternalStore } from 'react';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { closeHistory } from '@tiptap/pm/history';
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { IMAGE_ATTRS, IMAGE_NODE, STICKER_ATTRS, STICKER_NODE } from '../core/model';
import { clampImageWidth } from './imageWidth';
import {
  chooseAnchor,
  clampFreeX,
  clampRotate,
  clampRotationAt,
  clampY,
  FLOW_PLACEMENT,
  frontZ,
  nearestAnchor,
  NUDGE,
  NUDGE_LARGE,
  readPlacement,
  restack,
  ROTATE_STEP,
  ROTATE_STEP_LARGE,
  type AnchorCandidate,
  type StackItem,
  type WidthBounds,
} from './placement';
import { collageAt } from './collagePlugin';
import { phoneStickerLeft, phoneStickerWidth, readSticker, STICKER_WIDTH_BOUNDS } from './stickerPlacement';

/**
 * Where free objects (free photos and stickers) meet the page: measuring the
 * column and the places an object can be anchored, writing a placement back
 * as one transaction, the keys that move a selected object, and growing the
 * sheet to hold objects that hang below the text. Each object's node view
 * marks the box it draws with `data-free-frame`, which is what is measured.
 */

/**
 * Free photos are drawn freely only above the phone breakpoint used across
 * the app's CSS (`max-width: 640px`); below it they sit in the flow.
 */
export const FREE_LAYOUT_QUERY = '(min-width: 641px)';

/** Pointer that can place a photo precisely enough to drop or lift it freely. */
const FINE_POINTER_QUERY = '(hover: hover) and (pointer: fine)';

/** Fired on the editor's root while a photo is moved by transforms, so the sheet can grow under it. */
export const LAYOUT_EVENT = 'letter-image-layout';

/** Keeps a moved photo this far inside the top of the paper, in pixels. */
const PAPER_INSET = 12;

/** Space kept below the lowest free photo before whatever follows the body, in pixels. */
const BOTTOM_GAP = 24;

function matches(query: string): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia(query).matches;
}

export function freeLayoutActive(): boolean {
  return matches(FREE_LAYOUT_QUERY);
}

export function finePointer(): boolean {
  return matches(FINE_POINTER_QUERY);
}

function subscribe(query: string) {
  return (onChange: () => void) => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
    const list = window.matchMedia(query);
    list.addEventListener('change', onChange);
    return () => list.removeEventListener('change', onChange);
  };
}

const subscribeLayout = subscribe(FREE_LAYOUT_QUERY);
const subscribePointer = subscribe(FINE_POINTER_QUERY);

/** Whether free photos are drawn freely at the current window width, updating as it changes. */
export function useFreeLayout(): boolean {
  return useSyncExternalStore(subscribeLayout, freeLayoutActive, () => false);
}

/** Whether the main pointer is fine, updating if that changes. */
export function useFinePointer(): boolean {
  return useSyncExternalStore(subscribePointer, finePointer, () => false);
}

export function columnWidth(view: EditorView): number {
  return view.dom.clientWidth;
}

/** Top edge of the sheet a photo may not be moved above, in client pixels. */
export function paperTop(view: EditorView): number {
  const sheet = view.dom.closest('.sheet');
  return (sheet ?? view.dom).getBoundingClientRect().top + PAPER_INSET;
}

/** The element a free photo measures `y` from: its node's outer element, which has no height. */
function anchorElement(view: EditorView, pos: number): HTMLElement | null {
  const dom = view.nodeDOM(pos);
  return dom instanceof HTMLElement ? dom : null;
}

export function anchorTop(view: EditorView, pos: number): number | null {
  return anchorElement(view, pos)?.getBoundingClientRect().top ?? null;
}

function isFreeImage(node: ProseMirrorNode): boolean {
  return node.type.name === IMAGE_NODE && readPlacement(node.attrs).placement === 'free';
}

/** A free photo or a sticker: something drawn over the text from an anchor that takes no room. */
export function isFreeObject(node: ProseMirrorNode): boolean {
  return node.type.name === STICKER_NODE || isFreeImage(node);
}

/** Whether a node is one the placement machinery writes to. */
function isPlaceable(node: ProseMirrorNode): boolean {
  return node.type.name === IMAGE_NODE || node.type.name === STICKER_NODE;
}

/** The size range of a placeable node: a photo's, or a sticker's. */
export function widthBoundsOf(node: ProseMirrorNode): WidthBounds | undefined {
  return node.type.name === STICKER_NODE ? STICKER_WIDTH_BOUNDS : undefined;
}

/** Where a placeable node is drawn, read from its attributes the same way for photos and stickers. */
function placementOf(node: ProseMirrorNode): { x: number; y: number; rotate: number; z: number; width: number } {
  if (node.type.name === STICKER_NODE) {
    const sticker = readSticker(node.attrs);
    return sticker ?? { x: 0, y: 0, rotate: 0, z: 0, width: STICKER_WIDTH_BOUNDS.min };
  }
  return { ...readPlacement(node.attrs), width: clampImageWidth(node.attrs[IMAGE_ATTRS.width]) };
}

/**
 * Every place between top-level blocks a free object could be anchored at,
 * with where its anchor would sit: just below the block before it, past that
 * block's bottom margin, which is where a box with no height lands. Free
 * objects are skipped, since they take no room.
 */
export function anchorCandidates(view: EditorView): AnchorCandidate[] {
  const body = view.dom.getBoundingClientRect();
  const style = getComputedStyle(view.dom);
  const candidates: AnchorCandidate[] = [{ pos: 0, top: body.top + parseFloat(style.paddingTop || '0') }];
  view.state.doc.forEach((child, offset) => {
    if (isFreeObject(child)) return;
    const dom = view.nodeDOM(offset);
    if (!(dom instanceof HTMLElement)) return;
    const margin = parseFloat(getComputedStyle(dom).marginBottom || '0');
    candidates.push({ pos: offset + child.nodeSize, top: dom.getBoundingClientRect().bottom + margin });
  });
  return candidates;
}

/** Every free object in the document with its position and stacking order; photos and stickers share one stack. */
export function freeItems(doc: ProseMirrorNode): StackItem[] {
  const items: StackItem[] = [];
  doc.descendants((node, pos) => {
    if (isFreeObject(node)) items.push({ pos, z: placementOf(node).z });
    return node.isBlock && !node.isAtom;
  });
  return items;
}

/** The box a free object at `pos` is drawn in. */
function frameAt(view: EditorView, pos: number): HTMLElement | null {
  return anchorElement(view, pos)?.querySelector<HTMLElement>('[data-free-frame]') ?? null;
}

/** Intrinsic height over width of the object at `pos`, from its frame's reserved aspect ratio. */
export function aspectAt(view: EditorView, pos: number): number {
  const frame = frameAt(view, pos);
  // Layout sizes, unlike the client rect, ignore rotation, so they give the photo's own proportions.
  return frame && frame.offsetWidth > 0 ? frame.offsetHeight / frame.offsetWidth : 1;
}

/** Attribute names photos and stickers share, which is every one a placement writes. */
type PlacementAttr = (typeof IMAGE_ATTRS)[keyof typeof IMAGE_ATTRS] | (typeof STICKER_ATTRS)[keyof typeof STICKER_ATTRS];
type ImageAttrPatch = Partial<Record<PlacementAttr, string | number>>;

/**
 * Writes `patch` onto the photo or sticker at `pos` as one transaction, so it
 * is one undo step, and leaves it selected. When it is free and `reanchor` is
 * set, one whose new top sits far from its anchor is moved in the document to
 * the nearest block, and `y` is measured again from there so it does not move
 * on screen. Must be called while the object is drawn free, after any
 * transforms of a gesture have been measured but while they are still drawn.
 * With `ownStep`, the change is never merged into the undo step before it,
 * as a finished pointer gesture should not be; key nudges leave it off, so a
 * held arrow key undoes as one move.
 */
export function commitImage(
  view: EditorView,
  pos: number,
  patch: ImageAttrPatch,
  reanchor = false,
  ownStep = false,
): void {
  const { state } = view;
  const node = state.doc.nodeAt(pos);
  if (!node || !isPlaceable(node)) return;
  const attrs: Record<string, unknown> = { ...node.attrs, ...patch };
  const unchanged = Object.keys(attrs).every((key) => attrs[key] === node.attrs[key]);

  let target: AnchorCandidate | null = null;
  const column = columnWidth(view);
  const current = anchorTop(view, pos);
  const free = node.type.name === STICKER_NODE || attrs[IMAGE_ATTRS.placement] === 'free';
  if (reanchor && free && current !== null && column > 0) {
    const photoTop = current + Number(attrs[IMAGE_ATTRS.y]) * column;
    target = chooseAnchor({ photoTop, currentTop: current, column, candidates: anchorCandidates(view) });
    if (target && (target.pos === pos || target.pos === pos + node.nodeSize)) target = null;
    if (target) attrs[IMAGE_ATTRS.y] = clampY((photoTop - target.top) / column);
  }
  if (unchanged && !target) return;

  const tr = state.tr;
  let at = pos;
  if (target) {
    tr.delete(pos, pos + node.nodeSize);
    at = tr.mapping.map(target.pos);
    tr.insert(at, node.type.create(attrs));
  } else {
    tr.setNodeMarkup(pos, undefined, attrs);
  }
  tr.setSelection(NodeSelection.create(tr.doc, at));
  view.dispatch(ownStep ? closeHistory(tr) : tr);
}

/**
 * Where a photo of `width` (column widths) and `aspect` dropped at a client
 * point should go to be free and centred under the pointer: the nearest place
 * in the document and the placement measured from it.
 */
export function freeDropPlacement(
  view: EditorView,
  clientX: number,
  clientY: number,
  width: number,
  aspect: number,
): { pos: number; x: number; y: number; z: number } | null {
  const column = columnWidth(view);
  if (column <= 0) return null;
  const left = view.dom.getBoundingClientRect().left;
  const photoTop = Math.max(paperTop(view), clientY - (width * aspect * column) / 2);
  const anchor = nearestAnchor(anchorCandidates(view), photoTop);
  if (!anchor) return null;
  return {
    pos: anchor.pos,
    x: clampFreeX((clientX - left) / column - width / 2, width, aspect, 0),
    y: clampY((photoTop - anchor.top) / column),
    z: frontZ(freeItems(view.state.doc)),
  };
}

function frameRect(view: EditorView, pos: number): DOMRect | null {
  return frameAt(view, pos)?.getBoundingClientRect() ?? null;
}

/** The drawn boxes of every free object, in client pixels, for placing a new one clear of them. */
export function freeBoxes(view: EditorView): DOMRect[] {
  return freeItems(view.state.doc)
    .map((item) => frameRect(view, item.pos))
    .filter((rect): rect is DOMRect => rect !== null);
}

function rectsOverlap(a: DOMRect | null, b: DOMRect | null): boolean {
  if (!a || !b) return false;
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/** Moves the free object at `pos` one step forward or back past the objects it overlaps, as one undo step. */
export function restackImage(view: EditorView, pos: number, direction: 'forward' | 'back'): void {
  const changes = restack(freeItems(view.state.doc), pos, direction, (a, b) =>
    rectsOverlap(frameRect(view, a), frameRect(view, b)),
  );
  if (!changes) return;
  const tr = view.state.tr;
  for (const [at, z] of changes) {
    const node = tr.doc.nodeAt(at);
    if (node) tr.setNodeMarkup(at, undefined, { ...node.attrs, [IMAGE_ATTRS.z]: z });
  }
  tr.setSelection(NodeSelection.create(tr.doc, pos));
  view.dispatch(closeHistory(tr));
}

/** Lifts the flow photo at `pos` off the page at `x`/`y`, on top of every other free photo. */
export function liftImage(view: EditorView, pos: number, x: number, y: number, reanchor = false, ownStep = false): void {
  const node = view.state.doc.nodeAt(pos);
  if (!node) return;
  const width = clampImageWidth(node.attrs[IMAGE_ATTRS.width]);
  commitImage(
    view,
    pos,
    {
      [IMAGE_ATTRS.placement]: 'free',
      [IMAGE_ATTRS.width]: width,
      [IMAGE_ATTRS.x]: clampFreeX(x, width, aspectAt(view, pos), 0),
      [IMAGE_ATTRS.y]: clampY(y),
      [IMAGE_ATTRS.rotate]: 0,
      [IMAGE_ATTRS.z]: frontZ(freeItems(view.state.doc)),
    },
    reanchor,
    ownStep,
  );
}

/** Sets the free photo at `pos` back into the text at its anchor, keeping its width. */
export function setIntoFlow(view: EditorView, pos: number): void {
  commitImage(view, pos, {
    [IMAGE_ATTRS.placement]: FLOW_PLACEMENT.placement,
    [IMAGE_ATTRS.x]: FLOW_PLACEMENT.x,
    [IMAGE_ATTRS.y]: FLOW_PLACEMENT.y,
    [IMAGE_ATTRS.rotate]: FLOW_PLACEMENT.rotate,
    [IMAGE_ATTRS.z]: FLOW_PLACEMENT.z,
  });
}

/** A run of key presses on one object within this many milliseconds of each other undoes as one step. */
const KEY_RUN_MS = 1000;

/** The object and time of the last placement key, for grouping a held or repeated key into one undo step. */
let lastKey: { doc: ProseMirrorNode; pos: number; at: number } | null = null;

/**
 * Keys for a selected free photo or sticker: arrows nudge it (further with
 * Shift), `,` and `.` turn it (further with Shift, as `<` and `>`), and `[`
 * and `]` send it back or bring it forward. Free photos are placed only where
 * they are drawn free; stickers are placed at every width.
 */
function handleFreeKey(view: EditorView, event: KeyboardEvent): boolean {
  const { selection } = view.state;
  if (!(selection instanceof NodeSelection) || !isFreeObject(selection.node)) return false;
  if (event.metaKey || event.ctrlKey || event.altKey) return false;
  if (selection.node.type.name === IMAGE_NODE && !freeLayoutActive()) return false;
  const pos = selection.from;
  const node = selection.node;
  const placement = placementOf(node);
  const width = placement.width;
  const aspect = aspectAt(view, pos);
  const step = event.shiftKey ? NUDGE_LARGE : NUDGE;
  const turn = event.shiftKey ? ROTATE_STEP_LARGE : ROTATE_STEP;
  // The first key after anything else (placing the object, typing, a drag) starts its own undo step.
  const now = Date.now();
  const continuing = lastKey !== null && lastKey.doc === view.state.doc && lastKey.pos === pos && now - lastKey.at < KEY_RUN_MS;
  const ownStep = !continuing;
  const remember = () => {
    const after = view.state.selection;
    lastKey = after instanceof NodeSelection ? { doc: view.state.doc, pos: after.from, at: now } : null;
  };

  // A sticker on a phone is nudged from where the phone rule draws it (see `stickerPlacement.ts`), unless it is drawn in a collage.
  const collage = freeLayoutActive() ? null : collageAt(view.state, pos);
  const narrow = node.type.name === STICKER_NODE && !freeLayoutActive() && collage === null;
  const column = columnWidth(view);
  const shown = narrow ? phoneStickerWidth(width, column) : width;
  const nextX = (dx: number) =>
    narrow
      ? phoneStickerLeft(phoneStickerLeft(placement.x, shown, column) + dx, shown, column)
      : clampFreeX(placement.x + dx, width, aspect, placement.rotate);
  const move = (dx: number, dy: number) =>
    commitImage(
      view,
      pos,
      {
        [IMAGE_ATTRS.x]: nextX(dx),
        [IMAGE_ATTRS.y]: clampY(placement.y + dy),
      },
      // In a collage every length is scaled, so the anchor stays where it is.
      collage === null,
      ownStep,
    );
  const rotate = (by: number) =>
    commitImage(
      view,
      pos,
      {
        [IMAGE_ATTRS.rotate]: narrow
          ? clampRotate(placement.rotate + by)
          : clampRotationAt(placement.rotate + by, placement.x, width, aspect),
      },
      false,
      ownStep,
    );

  const handled = placementKey(event.key, step, turn, move, rotate, (direction) => restackImage(view, pos, direction));
  if (handled) remember();
  return handled;
}

function placementKey(
  key: string,
  step: number,
  turn: number,
  move: (dx: number, dy: number) => void,
  rotate: (by: number) => void,
  restackTo: (direction: 'forward' | 'back') => void,
): boolean {
  switch (key) {
    case 'ArrowLeft':
      move(-step, 0);
      return true;
    case 'ArrowRight':
      move(step, 0);
      return true;
    case 'ArrowUp':
      move(0, -step);
      return true;
    case 'ArrowDown':
      move(0, step);
      return true;
    case ',':
    case '<':
      rotate(-turn);
      return true;
    case '.':
    case '>':
      rotate(turn);
      return true;
    case '[':
      restackTo('back');
      return true;
    case ']':
      restackTo('forward');
      return true;
    default:
      return false;
  }
}

/**
 * Absolutely placed objects add no height to the body, so one that hangs
 * below the last line would spill past the sheet. This keeps a bottom margin
 * on the body just large enough to hold the lowest one, measured after every
 * change, resize, image load and live drag.
 */
class SheetGrowth {
  private frame = 0;
  private readonly observer: ResizeObserver | null;

  constructor(private readonly view: EditorView) {
    this.observer = typeof ResizeObserver === 'function' ? new ResizeObserver(this.schedule) : null;
    this.observer?.observe(view.dom);
    view.dom.addEventListener(LAYOUT_EVENT, this.schedule);
    view.dom.addEventListener('load', this.schedule, true);
    window.addEventListener('resize', this.schedule);
    this.schedule();
  }

  schedule = () => {
    if (this.frame) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = 0;
      this.measure();
    });
  };

  private measure() {
    const dom = this.view.dom;
    let lowest = -Infinity;
    for (const frame of dom.querySelectorAll<HTMLElement>('[data-free-frame]')) {
      if (getComputedStyle(frame).position !== 'absolute') continue;
      lowest = Math.max(lowest, frame.getBoundingClientRect().bottom);
    }
    const bottom = dom.getBoundingClientRect().bottom;
    const need = lowest === -Infinity ? 0 : Math.max(0, Math.ceil(lowest + BOTTOM_GAP - bottom));
    const value = need > 0 ? `${need}px` : '';
    if (dom.style.marginBottom !== value) dom.style.marginBottom = value;
  }

  destroy() {
    cancelAnimationFrame(this.frame);
    this.observer?.disconnect();
    this.view.dom.removeEventListener(LAYOUT_EVENT, this.schedule);
    this.view.dom.removeEventListener('load', this.schedule, true);
    window.removeEventListener('resize', this.schedule);
    this.view.dom.style.marginBottom = '';
  }
}

/** The plugin behind free photos and stickers: sheet growth in the editor and the reader, and placement keys while writing. */
export function freeImagesPlugin(): Plugin {
  return new Plugin({
    key: new PluginKey('letterFreeImages'),
    view: (view) => {
      const growth = new SheetGrowth(view);
      return { update: growth.schedule, destroy: () => growth.destroy() };
    },
    props: {
      handleKeyDown: (view, event) => view.editable && handleFreeKey(view, event),
    },
  });
}
