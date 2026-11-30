import { isStickerId, STICKER_ATTRS, STICKER_LIMITS, type StickerId } from '../core/model';
import {
  clampFreeX,
  clampRotate,
  clampWidthTo,
  clampXRange,
  clampY,
  clampZ,
  nearestAnchor,
  type AnchorCandidate,
  type WidthBounds,
} from './placement';

/**
 * Rules for stickers that need no DOM: reading and cleaning their stored
 * attributes, where a new one is put, and how one is drawn on a phone.
 *
 * A sticker is placed like a free photo: `x` is its left edge as a fraction
 * of the column, `y` its top edge below its anchor in column widths, `width`
 * its width as a fraction of the column. Every length scales with the column,
 * so a sticker keeps its spot relative to the paragraph it is anchored to
 * when the column narrows.
 */

export const STICKER_WIDTH_BOUNDS: WidthBounds = STICKER_LIMITS.width;

export interface StickerPlacement {
  sticker: StickerId;
  width: number;
  x: number;
  y: number;
  rotate: number;
  z: number;
}

function num(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

/** A sticker's stored attributes, each forced into its range; null when it names no known sticker. */
export function readSticker(attrs: Record<string, unknown> | null | undefined): StickerPlacement | null {
  const sticker = attrs?.[STICKER_ATTRS.sticker];
  if (!attrs || !isStickerId(sticker)) return null;
  return {
    sticker,
    width: clampWidthTo(num(attrs[STICKER_ATTRS.width], 0.15), STICKER_WIDTH_BOUNDS),
    x: clampXRange(attrs[STICKER_ATTRS.x]),
    y: clampY(attrs[STICKER_ATTRS.y]),
    rotate: clampRotate(attrs[STICKER_ATTRS.rotate]),
    z: clampZ(attrs[STICKER_ATTRS.z]),
  };
}

/**
 * The attributes of a stored sticker node as the editor and the server
 * accept them, or null for a sticker that is not in the built-in set, which
 * is dropped rather than drawn as nothing.
 */
export function cleanStickerAttrs(attrs: Record<string, unknown> | null | undefined): Record<string, unknown> | null {
  const read = readSticker(attrs);
  if (!read) return null;
  return {
    [STICKER_ATTRS.sticker]: read.sticker,
    [STICKER_ATTRS.width]: read.width,
    [STICKER_ATTRS.x]: read.x,
    [STICKER_ATTRS.y]: read.y,
    [STICKER_ATTRS.rotate]: read.rotate,
    [STICKER_ATTRS.z]: read.z,
  };
}

/*
 * On a phone (at or below the 640px breakpoint) a sticker is drawn at the
 * same place relative to the column as on a wide screen: `x`, `y` and its
 * turn mean the same thing at every width. Two limits keep it from hiding a
 * passage or widening the page:
 *
 * - it is drawn at most `PHONE_MAX_SHARE` of the column wide, and never
 *   smaller than `PHONE_MIN_PX`, so it stays a readable mark; on a 390px
 *   screen that covers at most a few words of two or three lines;
 * - it is pulled in from the side only as far as needed to hang no more than
 *   `PHONE_HANG_PX` past the column, since a phone's sheet has almost no
 *   margin. A sticker that hung into a wide sheet's margin therefore sits at
 *   the edge of a phone's column, overlapping the text from the side.
 *
 * Both limits can be undone: a sticker moved or resized on a phone is stored
 * at the place and size it is drawn at there (`phoneStickerLeft`,
 * `phoneStickerWidth`), so a reader on a wide screen sees it at the same
 * place relative to the text the writer put it.
 *
 * The stylesheet draws the same rule with `clamp()`; the two must agree.
 */
export const PHONE_MAX_SHARE = 0.24;
export const PHONE_MIN_PX = 40;
export const PHONE_HANG_PX = 6;

/** The width a sticker is drawn at on a phone, as a fraction of a column `column` pixels wide. */
export function phoneStickerWidth(width: number, column: number): number {
  if (column <= 0) return width;
  return Math.max(Math.min(width, PHONE_MAX_SHARE), Math.min(PHONE_MAX_SHARE, PHONE_MIN_PX / column));
}

/**
 * The left edge a sticker at `x`, drawn `drawnWidth` wide, is drawn at on a
 * phone, as a fraction of a column `column` pixels wide: `x`, held so the
 * sticker hangs at most `PHONE_HANG_PX` past either side of the column. As in
 * CSS `clamp()`, the left limit wins when the two cross.
 */
export function phoneStickerLeft(x: number, drawnWidth: number, column: number): number {
  if (column <= 0) return x;
  const hang = PHONE_HANG_PX / column;
  return Math.max(-hang, Math.min(x, 1 + hang - drawnWidth));
}

/** The sizes a sticker can be given on a phone, as fractions of a column `column` pixels wide. */
export function phoneStickerBounds(column: number): WidthBounds {
  return { min: phoneStickerWidth(STICKER_WIDTH_BOUNDS.min, column), max: PHONE_MAX_SHARE };
}

/**
 * The widest a sticker whose left edge is at `left` can be resized to on a
 * phone, so its right edge stays within `PHONE_HANG_PX` of the column.
 */
export function phoneMaxStickerWidthAt(left: number, column: number): number {
  const bounds = phoneStickerBounds(column);
  const room = column > 0 ? 1 + PHONE_HANG_PX / column - left : bounds.max;
  return Math.max(bounds.min, Math.min(bounds.max, room));
}

/** A box already on the page, in the same pixel frame as the anchor candidates. */
export interface Box {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface StickerSpotInput {
  /** The vertical point, in pixels, the writer is looking at: the block they are in, or the middle of what shows. */
  target: number;
  /** Highest and lowest the sticker's top may be, in pixels. */
  minTop: number;
  maxTop: number;
  /** The column's left edge and width, in pixels. */
  columnLeft: number;
  column: number;
  width: number;
  /** Height over width of the drawing. */
  aspect: number;
  candidates: readonly AnchorCandidate[];
  /** Stickers and free photos already on the page, which a new sticker avoids covering. */
  taken: readonly Box[];
}

export interface StickerSpot {
  pos: number;
  x: number;
  y: number;
}

/** The spots a new sticker tries, in order, as a left edge in column widths and a step down in sticker heights. */
const SLOTS: readonly { x: (width: number) => number; down: number }[] = [
  { x: (w) => 1 - w * 0.7, down: 0 },
  { x: (w) => -w * 0.3, down: 0 },
  { x: (w) => 1 - w * 0.7, down: 1.15 },
  { x: (w) => -w * 0.3, down: 1.15 },
  { x: (w) => 1 - w * 0.7, down: 2.3 },
  { x: (w) => -w * 0.3, down: 2.3 },
];

function overlaps(a: Box, b: Box): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

/**
 * Where a new sticker goes: at the corner of the text the writer is looking
 * at, hanging a little past the right edge of the column, or the left one, or
 * a step further down, whichever first covers nothing already placed. It is
 * anchored to the nearest place between blocks so it moves with that text.
 */
export function stickerSpot(input: StickerSpotInput): StickerSpot | null {
  const { target, minTop, maxTop, columnLeft, column, width, aspect, candidates, taken } = input;
  if (column <= 0 || candidates.length === 0) return null;
  const height = width * aspect * column;
  const baseTop = target - height * 0.4;

  const place = (slot: (typeof SLOTS)[number]) => {
    const x = clampFreeX(slot.x(width), width, aspect, 0);
    const top = Math.min(maxTop, Math.max(minTop, baseTop + slot.down * height));
    const left = columnLeft + x * column;
    return { x, top, box: { left, top, right: left + width * column, bottom: top + height } };
  };

  const chosen = SLOTS.map(place).find((spot) => !taken.some((box) => overlaps(box, spot.box))) ?? place(SLOTS[0]);
  const anchor = nearestAnchor(candidates, chosen.top);
  if (!anchor) return null;
  return { pos: anchor.pos, x: chosen.x, y: clampY((chosen.top - anchor.top) / column) };
}
