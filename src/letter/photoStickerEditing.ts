import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { closeHistory } from '@tiptap/pm/history';
import { NodeSelection, Plugin, PluginKey, type EditorState, type Transaction } from '@tiptap/pm/state';
import { Decoration, DecorationSet, type EditorView } from '@tiptap/pm/view';
import { IMAGE_ATTRS, IMAGE_NODE, PHOTO_STICKER_LIMITS, STICKER_ATTRS, STICKER_NODE, type PhotoSticker } from '../core/model';
import { collageAt } from './collagePlugin';
import { anchorCandidates, columnWidth, freeItems } from './freeLayout';
import {
  clampFreeX,
  clampRotate,
  clampWidthTo,
  clampY,
  frontZ,
  nearestAnchor,
  NUDGE,
  NUDGE_LARGE,
  ROTATE_STEP,
  ROTATE_STEP_LARGE,
} from './placement';
import {
  frontPhotoZ,
  isOnPhoto,
  readPhotoSticker,
  readPhotoStickers,
  restackPhotoSticker,
  toPhotoSticker,
  type PhotoBox,
  type PlacedSticker,
} from './photoStickers';
import { STICKER_WIDTH_BOUNDS } from './stickerPlacement';

/**
 * Editing stickers stuck on photos (see `photoStickers.ts`). Such a sticker
 * is not a node of its own, so which one is selected is kept here: the photo
 * holds the document's selection and this plugin remembers which of its
 * stickers is meant, handing it to the photo's node view as a decoration.
 * Every change is one transaction, so each gesture or removal is one undo
 * step, and the selection follows the sticker wherever a change puts it.
 */

interface Active {
  pos: number;
  index: number;
}

const key = new PluginKey<Active | null>('photoStickers');

interface ActiveSpec {
  activeSticker: number;
}

function stickersAt(doc: ProseMirrorNode, pos: number): PhotoSticker[] | null {
  const node = doc.nodeAt(pos);
  if (!node || node.type.name !== IMAGE_NODE) return null;
  return readPhotoStickers(node.attrs[IMAGE_ATTRS.stickers]);
}

/** The index of the photo's sticker that is selected, from the decorations its node view was given, or null. */
export function activeStickerOf(decorations: readonly { spec: unknown }[] | undefined): number | null {
  for (const decoration of decorations ?? []) {
    const spec = decoration.spec as Partial<ActiveSpec> | undefined;
    if (typeof spec?.activeSticker === 'number') return spec.activeSticker;
  }
  return null;
}

/** Selects the photo at `pos` and, unless `index` is null, the sticker on it at `index`. */
function select(tr: Transaction, pos: number, index: number | null): Transaction {
  tr.setSelection(NodeSelection.create(tr.doc, pos));
  return tr.setMeta(key, index === null ? null : { pos, index });
}

export function selectPhotoSticker(view: EditorView, pos: number, index: number | null): void {
  view.dispatch(select(view.state.tr, pos, index).setMeta('addToHistory', false));
}

/** Writes a photo's stickers as one undo step and keeps `index` selected. */
export function setPhotoStickers(
  view: EditorView,
  pos: number,
  stickers: readonly PhotoSticker[],
  index: number | null,
  ownStep = true,
): void {
  const node = view.state.doc.nodeAt(pos);
  if (!node || node.type.name !== IMAGE_NODE) return;
  const tr = view.state.tr.setNodeMarkup(pos, undefined, { ...node.attrs, [IMAGE_ATTRS.stickers]: [...stickers] });
  select(tr, pos, index);
  view.dispatch(ownStep ? closeHistory(tr) : tr);
}

export function updatePhotoSticker(view: EditorView, pos: number, index: number, patch: Partial<PhotoSticker>, ownStep = true): void {
  const stickers = stickersAt(view.state.doc, pos);
  const current = stickers?.[index];
  if (!stickers || !current) return;
  const next = readPhotoSticker({ ...current, ...patch });
  if (!next) return;
  if ((Object.keys(next) as (keyof PhotoSticker)[]).every((name) => next[name] === current[name])) return;
  stickers[index] = next;
  setPhotoStickers(view, pos, stickers, index, ownStep);
}

export function removePhotoSticker(view: EditorView, pos: number, index: number): void {
  const stickers = stickersAt(view.state.doc, pos);
  if (!stickers || !stickers[index]) return;
  stickers.splice(index, 1);
  setPhotoStickers(view, pos, stickers, null);
}

export function restackPhotoStickerAt(view: EditorView, pos: number, index: number, direction: 'forward' | 'back'): void {
  const stickers = stickersAt(view.state.doc, pos);
  const next = stickers && restackPhotoSticker(stickers, index, direction);
  if (next) setPhotoStickers(view, pos, next, index);
}

/** The frame of the photo at `pos` as drawn now, in client pixels, or null when it is not drawn. */
export function photoBoxAt(view: EditorView, pos: number): PhotoBox | null {
  const dom = view.nodeDOM(pos);
  const frame = dom instanceof HTMLElement ? dom.querySelector<HTMLElement>('.letter-image__frame') : null;
  if (!frame || frame.offsetWidth <= 0) return null;
  const rect = frame.getBoundingClientRect();
  const turn = parseFloat(getComputedStyle(frame).rotate);
  const width = frame.offsetWidth;
  const height = frame.offsetHeight;
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  return { left: cx - width / 2, top: cy - height / 2, width, height, rotate: Number.isFinite(turn) ? turn : 0 };
}

/** The topmost photo a sticker drawn as `placed` (client pixels) is on, with its drawn frame. */
export function photoUnder(view: EditorView, placed: PlacedSticker): { pos: number; box: PhotoBox } | null {
  let best: { pos: number; box: PhotoBox; stack: number } | null = null;
  view.state.doc.forEach((node, pos) => {
    if (node.type.name !== IMAGE_NODE) return;
    const box = photoBoxAt(view, pos);
    if (!box || !isOnPhoto(box, placed)) return;
    const dom = view.nodeDOM(pos);
    const frame = dom instanceof HTMLElement ? dom.querySelector<HTMLElement>('.letter-image__frame') : null;
    const stack = (frame ? parseInt(getComputedStyle(frame).zIndex, 10) : 0) || 0;
    // A later photo with the same stacking draws over an earlier one.
    if (!best || stack >= best.stack) best = { pos, box, stack };
  });
  return best;
}

/**
 * Where a sticker drawn as `placed` (client pixels) goes on the column: the
 * nearest place between blocks and its placement measured from there, in
 * the collage's scale when that place is in a collage on a phone.
 */
function columnSpot(view: EditorView, placed: PlacedSticker): { pos: number; attrs: Record<string, number> } | null {
  const column = columnWidth(view);
  if (column <= 0) return null;
  const top = placed.cy - (placed.width * placed.aspect) / 2;
  const anchor = nearestAnchor(anchorCandidates(view), top);
  if (!anchor) return null;
  const $pos = view.state.doc.resolve(anchor.pos);
  const near =
    ($pos.nodeBefore && collageAt(view.state, anchor.pos - $pos.nodeBefore.nodeSize)) ||
    ($pos.nodeAfter && collageAt(view.state, anchor.pos)) ||
    null;
  const scale = near?.scale ?? 1;
  const shift = near?.left ?? 0;
  const drawn = column * scale;
  const width = clampWidthTo(placed.width / drawn, STICKER_WIDTH_BOUNDS);
  const rotate = clampRotate(placed.rotate);
  const left = view.dom.getBoundingClientRect().left;
  return {
    pos: anchor.pos,
    attrs: {
      [STICKER_ATTRS.width]: width,
      [STICKER_ATTRS.x]: clampFreeX((placed.cx - left) / drawn + shift - width / 2, width, placed.aspect, rotate),
      [STICKER_ATTRS.y]: clampY((top - anchor.top) / drawn),
      [STICKER_ATTRS.rotate]: rotate,
      [STICKER_ATTRS.z]: frontZ(freeItems(view.state.doc)),
    },
  };
}

/**
 * Sticks the column sticker at `pos`, drawn as `placed` (client pixels), onto
 * the photo it was let go on, as one undo step with it selected there.
 * Returns false, changing nothing, when it is on no photo.
 */
export function stickColumnSticker(view: EditorView, pos: number, placed: PlacedSticker): boolean {
  const node = view.state.doc.nodeAt(pos);
  if (!node || node.type.name !== STICKER_NODE) return false;
  const host = photoUnder(view, placed);
  const stickers = host && stickersAt(view.state.doc, host.pos);
  if (!host || !stickers || stickers.length >= PHOTO_STICKER_LIMITS.count) return false;
  const stuck = toPhotoSticker(host.box, placed, node.attrs[STICKER_ATTRS.sticker], frontPhotoZ(stickers));
  const tr = view.state.tr.delete(pos, pos + node.nodeSize);
  const at = tr.mapping.map(host.pos);
  const photo = tr.doc.nodeAt(at);
  if (!photo) return false;
  tr.setNodeMarkup(at, undefined, { ...photo.attrs, [IMAGE_ATTRS.stickers]: [...stickers, stuck] });
  view.dispatch(closeHistory(select(tr, at, stickers.length)));
  return true;
}

/**
 * Sticks a new sticker that would be drawn as `placed` (client pixels) onto
 * the photo it would land on, as one undo step with it selected there.
 * Returns false, changing nothing, when it would land on no photo.
 */
export function stickNewSticker(view: EditorView, sticker: PhotoSticker['sticker'], placed: PlacedSticker): boolean {
  const host = photoUnder(view, placed);
  const stickers = host && stickersAt(view.state.doc, host.pos);
  const photo = host && view.state.doc.nodeAt(host.pos);
  if (!host || !stickers || !photo || stickers.length >= PHOTO_STICKER_LIMITS.count) return false;
  const stuck = toPhotoSticker(host.box, placed, sticker, frontPhotoZ(stickers));
  const tr = view.state.tr.setNodeMarkup(host.pos, undefined, { ...photo.attrs, [IMAGE_ATTRS.stickers]: [...stickers, stuck] });
  view.dispatch(closeHistory(select(tr, host.pos, stickers.length)));
  return true;
}

/**
 * Puts down the sticker at `index` on the photo at `pos` where it was let go,
 * drawn as `placed` (client pixels): on the same photo at its new spot, on
 * another photo it now sits on, or back on the column, as one undo step.
 */
export function dropPhotoSticker(view: EditorView, pos: number, index: number, placed: PlacedSticker): void {
  const stickers = stickersAt(view.state.doc, pos);
  const current = stickers?.[index];
  if (!stickers || !current) return;
  const host = photoUnder(view, placed);
  if (host && host.pos === pos) {
    stickers[index] = toPhotoSticker(host.box, placed, current.sticker, current.z);
    setPhotoStickers(view, pos, stickers, index);
    return;
  }
  const rest = stickers.filter((_, i) => i !== index);
  const source = view.state.doc.nodeAt(pos);
  if (!source) return;
  const tr = view.state.tr.setNodeMarkup(pos, undefined, { ...source.attrs, [IMAGE_ATTRS.stickers]: rest });
  const others = host && stickersAt(view.state.doc, host.pos);
  if (host && others && others.length < PHOTO_STICKER_LIMITS.count) {
    const target = tr.doc.nodeAt(host.pos);
    if (!target) return;
    const stuck = toPhotoSticker(host.box, placed, current.sticker, frontPhotoZ(others));
    tr.setNodeMarkup(host.pos, undefined, { ...target.attrs, [IMAGE_ATTRS.stickers]: [...others, stuck] });
    view.dispatch(closeHistory(select(tr, host.pos, others.length)));
    return;
  }
  const spot = columnSpot(view, placed);
  if (!spot) return;
  const sticker = view.state.schema.nodes[STICKER_NODE].create({ [STICKER_ATTRS.sticker]: current.sticker, ...spot.attrs });
  const at = tr.mapping.map(spot.pos);
  tr.insert(at, sticker);
  tr.setSelection(NodeSelection.create(tr.doc, at)).setMeta(key, null);
  view.dispatch(closeHistory(tr));
}

/** A run of key presses on one sticker within this many milliseconds of each other undoes as one step. */
const KEY_RUN_MS = 1000;
let lastKey: { doc: ProseMirrorNode; at: number } | null = null;

/**
 * Keys for a selected sticker on a photo, matching those for a sticker on the
 * column: arrows move it (further with Shift), `,` and `.` turn it, `[` and
 * `]` restack it among the photo's stickers, Delete or Backspace removes it,
 * and Escape goes back to the photo.
 */
function handleKey(view: EditorView, event: KeyboardEvent): boolean {
  const active = key.getState(view.state);
  if (!active || event.metaKey || event.ctrlKey || event.altKey) return false;
  const { pos, index } = active;
  const current = stickersAt(view.state.doc, pos)?.[index];
  if (!current) return false;
  const now = Date.now();
  const ownStep = !(lastKey && lastKey.doc === view.state.doc && now - lastKey.at < KEY_RUN_MS);
  const box = photoBoxAt(view, pos);
  // Steps are a share of the column, as for a sticker on it, measured on this photo.
  const column = columnWidth(view);
  const across = box && column > 0 ? (column / box.width) : 1;
  const down = box && column > 0 ? (column / box.height) : 1;
  const step = event.shiftKey ? NUDGE_LARGE : NUDGE;
  const turn = event.shiftKey ? ROTATE_STEP_LARGE : ROTATE_STEP;
  const update = (patch: Partial<PhotoSticker>) => updatePhotoSticker(view, pos, index, patch, ownStep);
  switch (event.key) {
    case 'ArrowLeft':
      update({ x: current.x - step * across });
      break;
    case 'ArrowRight':
      update({ x: current.x + step * across });
      break;
    case 'ArrowUp':
      update({ y: current.y - step * down });
      break;
    case 'ArrowDown':
      update({ y: current.y + step * down });
      break;
    case ',':
    case '<':
      update({ rotate: current.rotate - turn });
      break;
    case '.':
    case '>':
      update({ rotate: current.rotate + turn });
      break;
    case '[':
      restackPhotoStickerAt(view, pos, index, 'back');
      break;
    case ']':
      restackPhotoStickerAt(view, pos, index, 'forward');
      break;
    case 'Delete':
    case 'Backspace':
      removePhotoSticker(view, pos, index);
      break;
    case 'Escape':
      selectPhotoSticker(view, pos, null);
      break;
    default:
      return false;
  }
  lastKey = { doc: view.state.doc, at: now };
  return true;
}

function nextActive(tr: Transaction, value: Active | null, state: EditorState): Active | null {
  const meta = tr.getMeta(key) as Active | null | undefined;
  if (meta !== undefined) return meta;
  if (!value) return null;
  let pos = value.pos;
  if (tr.docChanged) {
    const mapped = tr.mapping.mapResult(pos);
    if (mapped.deleted) return null;
    pos = mapped.pos;
  }
  const stickers = stickersAt(state.doc, pos);
  if (!stickers || value.index >= stickers.length) return null;
  const { selection } = state;
  if (!(selection instanceof NodeSelection) || selection.from !== pos) return null;
  return pos === value.pos ? value : { pos, index: value.index };
}

export function photoStickerPlugin(): Plugin<Active | null> {
  return new Plugin<Active | null>({
    key,
    state: {
      init: () => null,
      apply: (tr, value, _old, state) => nextActive(tr, value, state),
    },
    props: {
      decorations: (state) => {
        const active = key.getState(state);
        const node = active && state.doc.nodeAt(active.pos);
        if (!active || !node) return null;
        const spec: ActiveSpec = { activeSticker: active.index };
        return DecorationSet.create(state.doc, [Decoration.node(active.pos, active.pos + node.nodeSize, {}, spec)]);
      },
      handleKeyDown: (view, event) => view.editable && handleKey(view, event),
    },
  });
}
