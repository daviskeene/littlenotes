import { FREE_IMAGE_LIMITS, IMAGE_ATTRS, type ImagePlacement } from '../core/model';
import { clampImageWidth, MIN_IMAGE_WIDTH } from './imageWidth';

/**
 * Geometry of free photos and stickers, kept free of the DOM so it can be tested.
 *
 * Every length is in column widths: `x` is the left edge measured from the
 * column's left edge, `y` the top edge measured from the photo's anchor (its
 * place in the document), and `width` the photo's width. `aspect` is the
 * photo's height divided by its width. Rotation is about the photo's centre,
 * clockwise in degrees, which is how CSS `rotate` draws it.
 */

export interface Placement {
  placement: ImagePlacement;
  x: number;
  y: number;
  rotate: number;
  z: number;
}

export const FLOW_PLACEMENT: Placement = { placement: 'flow', x: 0, y: 0, rotate: 0, z: 0 };

/** Arrow-key nudge, and the larger one with Shift. */
export const NUDGE = 0.01;
export const NUDGE_LARGE = 0.05;

/** Rotation keys turn by these many degrees, and by the larger step with Shift. */
export const ROTATE_STEP = 1;
export const ROTATE_STEP_LARGE = 5;

/** A drag that ends within this many degrees of upright settles upright. */
export const ROTATE_SNAP = 1.5;

/**
 * How much nearer, in column widths, another place in the document must be to
 * a free photo's top than its anchor is before the photo moves there. A photo
 * is kept anchored at the block boundary nearest its top, so that nothing but
 * empty room lies between the two: its offset is then a distance across space
 * that scales with the column, never across text, whose height changes when
 * it wraps differently on a narrow screen. The margin only stops a photo
 * sitting midway between two places from switching back and forth.
 */
export const REANCHOR_DISTANCE = 0.02;

/** Width a photo dropped freely onto the sheet starts at, unless it is narrower itself. */
export const FREE_DROP_WIDTH = 0.45;

const { overhang: OVERHANG } = FREE_IMAGE_LIMITS;

function finite(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** Rounds to four decimals, enough for a fraction of a pixel on any screen and short in saved JSON. */
function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

export function clampY(value: unknown): number {
  return round4(clamp(finite(value, 0), -FREE_IMAGE_LIMITS.y, FREE_IMAGE_LIMITS.y));
}

export function clampRotate(value: unknown): number {
  const n = Math.round(finite(value, 0) * 10) / 10;
  return clamp(n, -FREE_IMAGE_LIMITS.rotate, FREE_IMAGE_LIMITS.rotate);
}

export function clampZ(value: unknown): number {
  return clamp(Math.round(finite(value, 0)), 0, FREE_IMAGE_LIMITS.z);
}

/** Range check only; `clampFreeX` also keeps the photo's whole drawn box on the paper. */
export function clampXRange(value: unknown): number {
  return round4(clamp(finite(value, 0), -OVERHANG, 1 + OVERHANG));
}

/** The placement stored in an image node's attributes, with missing or malformed values falling back to the flow. */
export function readPlacement(attrs: Record<string, unknown> | null | undefined): Placement {
  if (!attrs || attrs[IMAGE_ATTRS.placement] !== 'free') return FLOW_PLACEMENT;
  return {
    placement: 'free',
    x: clampXRange(attrs[IMAGE_ATTRS.x]),
    y: clampY(attrs[IMAGE_ATTRS.y]),
    rotate: clampRotate(attrs[IMAGE_ATTRS.rotate]),
    z: clampZ(attrs[IMAGE_ATTRS.z]),
  };
}

/**
 * Copies `attrs` with each placement attribute that is present coerced into
 * its allowed range, so a body the editor saves always passes the server.
 * Absent attributes stay absent, so letters written before photos could be
 * placed freely load unchanged.
 */
export function cleanPlacementAttrs(attrs: Record<string, unknown>): Record<string, unknown> {
  const next = { ...attrs };
  if (IMAGE_ATTRS.placement in next) next[IMAGE_ATTRS.placement] = next[IMAGE_ATTRS.placement] === 'free' ? 'free' : 'flow';
  if (IMAGE_ATTRS.x in next) next[IMAGE_ATTRS.x] = clampXRange(next[IMAGE_ATTRS.x]);
  if (IMAGE_ATTRS.y in next) next[IMAGE_ATTRS.y] = clampY(next[IMAGE_ATTRS.y]);
  if (IMAGE_ATTRS.rotate in next) next[IMAGE_ATTRS.rotate] = clampRotate(next[IMAGE_ATTRS.rotate]);
  if (IMAGE_ATTRS.z in next) next[IMAGE_ATTRS.z] = clampZ(next[IMAGE_ATTRS.z]);
  return next;
}

/** The narrowest and widest a free object may be drawn, as fractions of the column. */
export interface WidthBounds {
  min: number;
  max: number;
}

/** Free photos range from `MIN_IMAGE_WIDTH` to the full column. */
export const IMAGE_WIDTH_BOUNDS: WidthBounds = { min: MIN_IMAGE_WIDTH, max: 1 };

/** `width` held within `bounds`; photos use the photo rule, which also rounds and falls back to full width. */
export function clampWidthTo(width: number, bounds: WidthBounds): number {
  if (bounds === IMAGE_WIDTH_BOUNDS) return clampImageWidth(width);
  const n = Number.isFinite(width) ? Math.round(width * 1000) / 1000 : bounds.max;
  return Math.min(bounds.max, Math.max(bounds.min, n));
}

/** Width of the drawn, rotated box of a photo `width` wide, as a multiple of `width`. */
function spanFactor(aspect: number, rotate: number): number {
  const rad = (rotate * Math.PI) / 180;
  return Math.abs(Math.cos(rad)) + aspect * Math.abs(Math.sin(rad));
}

/** Left and right edges of the drawn, rotated box of an object at `x`, `width` wide, in column widths. */
export function drawnExtent(x: number, width: number, aspect: number, rotate: number): [number, number] {
  const centre = x + width / 2;
  const half = (width * spanFactor(aspect, rotate)) / 2;
  return [centre - half, centre + half];
}

/** True when the rotated photo's drawn box lies within the column plus its overhang on both sides. */
export function fitsPaper(x: number, width: number, aspect: number, rotate: number): boolean {
  const centre = x + width / 2;
  const half = (width * spanFactor(aspect, rotate)) / 2;
  // Stored values are rounded to four decimals, a small fraction of a pixel, so that much is allowed.
  const epsilon = 1e-4;
  return centre - half >= -OVERHANG - epsilon && centre + half <= 1 + OVERHANG + epsilon;
}

/**
 * The widest a free photo can be at this rotation and still fit across the
 * paper. Upright, that is the full column; a tilted photo's corners reach
 * further out, so it must be narrower.
 */
export function fitFreeWidth(
  width: number,
  aspect: number,
  rotate: number,
  bounds: WidthBounds = IMAGE_WIDTH_BOUNDS,
): number {
  // Rounded down, since rounding up could leave the corners just past the edge.
  const most = Math.floor(((1 + 2 * OVERHANG) / spanFactor(aspect, rotate)) * 1000) / 1000;
  return clampWidthTo(Math.min(width, most, bounds.max), bounds);
}

/** The nearest left edge to `x` at which the photo's drawn box stays on the paper. */
export function clampFreeX(x: number, width: number, aspect: number, rotate: number): number {
  const half = (width * spanFactor(aspect, rotate)) / 2;
  const minCentre = -OVERHANG + half;
  const maxCentre = 1 + OVERHANG - half;
  const centre = minCentre > maxCentre ? 0.5 : clamp(x + width / 2, minCentre, maxCentre);
  return clampXRange(centre - width / 2);
}

/**
 * The widest the photo may grow to while its left edge stays at `x`, which is
 * how a free photo resizes from its corner.
 */
export function maxFreeWidthAt(
  x: number,
  aspect: number,
  rotate: number,
  bounds: WidthBounds = IMAGE_WIDTH_BOUNDS,
): number {
  const k = spanFactor(aspect, rotate);
  // Right side: x + w/2 + w·k/2 ≤ 1 + overhang.
  let most = (1 + OVERHANG - x) / ((1 + k) / 2);
  // Left side only binds when the tilted box is wider than the photo: x + w/2 − w·k/2 ≥ −overhang.
  if (k > 1) most = Math.min(most, (x + OVERHANG) / ((k - 1) / 2));
  return Math.max(bounds.min, Math.min(bounds.max, most, fitFreeWidth(bounds.max, aspect, rotate, bounds)));
}

/**
 * `wanted` rotation, reduced toward upright as far as needed for the photo to
 * stay on the paper where it is. A photo against the edge of the sheet simply
 * cannot tilt any further into it.
 */
export function clampRotationAt(wanted: number, x: number, width: number, aspect: number): number {
  let r = clampRotate(wanted);
  while (r !== 0 && !fitsPaper(x, width, aspect, r)) {
    r = Math.abs(r) <= 0.5 ? 0 : Math.round((r - Math.sign(r) * 0.5) * 10) / 10;
  }
  return r;
}

/** Normalises an angle to the range −180 to 180 degrees. */
export function normaliseAngle(degrees: number): number {
  const n = ((((degrees + 180) % 360) + 360) % 360) - 180;
  return n === -180 ? 180 : n;
}

/** The rotation a rotate-handle drag lands on: snapped upright when close, or to 5° steps when `coarse`. */
export function settleRotation(degrees: number, coarse: boolean): number {
  const n = normaliseAngle(degrees);
  if (coarse) return clampRotate(Math.round(n / ROTATE_STEP_LARGE) * ROTATE_STEP_LARGE);
  return Math.abs(n) < ROTATE_SNAP ? 0 : clampRotate(n);
}

/** A place in the document a free photo could be anchored at, with the screen position of that place. */
export interface AnchorCandidate {
  /** Document position the photo node would be inserted at. */
  pos: number;
  /** Where a photo anchored there would measure its `y` from, in pixels in any shared frame. */
  top: number;
}

/** The candidate whose top is closest to `photoTop`; the earlier one wins a tie. */
export function nearestAnchor(candidates: readonly AnchorCandidate[], photoTop: number): AnchorCandidate | null {
  let best: AnchorCandidate | null = null;
  for (const candidate of candidates) {
    if (!best || Math.abs(candidate.top - photoTop) < Math.abs(best.top - photoTop)) best = candidate;
  }
  return best;
}

/**
 * Whether a free photo should move to another place in the document after
 * being placed, and where: the place nearest its top, when that is nearer
 * than its current anchor by more than `REANCHOR_DISTANCE`. `photoTop` and
 * `currentTop` are pixels in the same frame as the candidates' tops; `column`
 * is the column width in pixels.
 */
export function chooseAnchor(input: {
  photoTop: number;
  currentTop: number;
  column: number;
  candidates: readonly AnchorCandidate[];
}): AnchorCandidate | null {
  const { photoTop, currentTop, column, candidates } = input;
  if (column <= 0) return null;
  const offset = Math.abs(photoTop - currentTop);
  const best = nearestAnchor(candidates, photoTop);
  if (!best || Math.abs(best.top - photoTop) >= offset - REANCHOR_DISTANCE * column) return null;
  return best;
}

/** One free photo as stacking sees it: its document position, its `z`, and its drawn box. */
export interface StackItem {
  pos: number;
  z: number;
}

/** Free photos from back to front: by `z`, then by document order, which is how the browser draws ties. */
function stackOrder(items: readonly StackItem[]): StackItem[] {
  return [...items].sort((a, b) => a.z - b.z || a.pos - b.pos);
}

/**
 * New `z` values after moving the photo at `pos` one step forward or back.
 * A step passes the nearest photo it overlaps, since passing one it does not
 * touch would change nothing on the page; with none in the way it goes to the
 * front or the back. Every photo is renumbered 0…n−1 so values stay small.
 * Returns only the photos whose `z` changes, or null when nothing would.
 */
export function restack(
  items: readonly StackItem[],
  pos: number,
  direction: 'forward' | 'back',
  overlaps: (a: number, b: number) => boolean,
): Map<number, number> | null {
  const order = stackOrder(items);
  const from = order.findIndex((item) => item.pos === pos);
  if (from < 0) return null;
  const [moving] = order.splice(from, 1);
  let to: number;
  if (direction === 'forward') {
    const above = order.slice(from).findIndex((item) => overlaps(item.pos, pos));
    to = above < 0 ? order.length : from + above + 1;
  } else {
    const below = order
      .slice(0, from)
      .reverse()
      .findIndex((item) => overlaps(item.pos, pos));
    to = below < 0 ? 0 : from - below - 1;
  }
  // Renumbering alone, with the photo still in the same place in the order, changes nothing visible.
  if (to === from) return null;
  order.splice(to, 0, moving);
  const changes = new Map<number, number>();
  order.forEach((item, index) => {
    if (item.z !== index) changes.set(item.pos, index);
  });
  return changes;
}

/** The `z` for a photo placed freely on top of the others. */
export function frontZ(items: readonly StackItem[]): number {
  const top = items.reduce((most, item) => Math.max(most, item.z), -1);
  return clampZ(top + 1);
}
