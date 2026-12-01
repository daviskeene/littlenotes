import type { JSONContent } from '@tiptap/core';
import {
  IMAGE_ATTRS,
  IMAGE_NODE,
  isStickerId,
  PHOTO_STICKER_LIMITS,
  STICKER_NODE,
  type PhotoSticker,
} from '../core/model';
import { clampImageWidth } from './imageWidth';
import { clampFreeX, fitFreeWidth, readPlacement } from './placement';
import { readSticker, STICKER_WIDTH_BOUNDS } from './stickerPlacement';
import { stickerAspect } from './stickers';

/**
 * Stickers stuck on photos, kept free of the DOM so it can be tested.
 *
 * A sticker belongs to what it is dropped on. One that lands on a photo is
 * stored with that photo (in its `stickers` attribute) in the photo's own
 * frame, so it is drawn on the photo at any width, moves, turns and resizes
 * with it, and goes wherever the photo goes: deleted, cut or pasted with it,
 * one undo step either way. One that lands anywhere else stays a sticker on
 * the column (`stickerPlacement.ts`).
 *
 * Geometry here works in any one unit (column widths or pixels) as long as
 * the photo's box and the sticker share it. Rotation is clockwise in degrees
 * about the box's centre, as CSS draws it.
 */

/** A photo's drawn box: its unrotated left, top, width and height, and its turn about its centre. */
export interface PhotoBox {
  left: number;
  top: number;
  width: number;
  height: number;
  rotate: number;
}

/** A sticker as drawn on the page: its centre, width, height over width, and turn. */
export interface PlacedSticker {
  cx: number;
  cy: number;
  width: number;
  aspect: number;
  rotate: number;
}

/**
 * A sticker counts as on a photo when its centre lies within the photo's
 * frame, or past an edge by no more than this share of the sticker's own
 * size, so a star stuck on a corner and hanging off it still belongs there.
 */
export const ATTACH_MARGIN = 0.4;

function finite(value: unknown, fallback: number): number {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/** One stored photo sticker with every value forced into its range, or null when it names no known sticker. */
export function readPhotoSticker(value: unknown): PhotoSticker | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (!isStickerId(record.sticker)) return null;
  const { edge, width, rotate, z } = PHOTO_STICKER_LIMITS;
  return {
    sticker: record.sticker,
    x: round4(clamp(finite(record.x, 0), -edge, 1 + edge)),
    y: round4(clamp(finite(record.y, 0), -edge, 1 + edge)),
    width: round4(clamp(finite(record.width, 0.2), width.min, width.max)),
    rotate: Math.round(clamp(finite(record.rotate, 0), -rotate, rotate) * 10) / 10,
    z: Math.round(clamp(finite(record.z, 0), 0, z)),
  };
}

/** A photo's stored stickers, cleaned, at most `PHOTO_STICKER_LIMITS.count` of them; [] for anything else. */
export function readPhotoStickers(value: unknown): PhotoSticker[] {
  if (!Array.isArray(value)) return [];
  return value
    .map(readPhotoSticker)
    .filter((sticker): sticker is PhotoSticker => sticker !== null)
    .slice(0, PHOTO_STICKER_LIMITS.count);
}

/** A photo's stickers from back to front: by `z`, then by stored order. */
export function stackedPhotoStickers(stickers: readonly PhotoSticker[]): { sticker: PhotoSticker; index: number }[] {
  return stickers.map((sticker, index) => ({ sticker, index })).sort((a, b) => a.sticker.z - b.sticker.z || a.index - b.index);
}

/** The point `(x, y)` in the photo's own unrotated frame, as fractions of its width and height. */
export function toPhotoFrame(box: PhotoBox, x: number, y: number): { u: number; v: number } {
  const rad = (box.rotate * Math.PI) / 180;
  const dx = x - (box.left + box.width / 2);
  const dy = y - (box.top + box.height / 2);
  const lx = dx * Math.cos(rad) + dy * Math.sin(rad);
  const ly = -dx * Math.sin(rad) + dy * Math.cos(rad);
  return { u: lx / box.width + 0.5, v: ly / box.height + 0.5 };
}

/** The point at fractions `(u, v)` of the photo's own frame, on the page. */
export function fromPhotoFrame(box: PhotoBox, u: number, v: number): { x: number; y: number } {
  const rad = (box.rotate * Math.PI) / 180;
  const lx = (u - 0.5) * box.width;
  const ly = (v - 0.5) * box.height;
  return {
    x: box.left + box.width / 2 + lx * Math.cos(rad) - ly * Math.sin(rad),
    y: box.top + box.height / 2 + lx * Math.sin(rad) + ly * Math.cos(rad),
  };
}

/** Whether a sticker drawn as `placed` is on the photo drawn as `box` (see `ATTACH_MARGIN`). */
export function isOnPhoto(box: PhotoBox, placed: PlacedSticker): boolean {
  if (box.width <= 0 || box.height <= 0) return false;
  const { u, v } = toPhotoFrame(box, placed.cx, placed.cy);
  const mu = (ATTACH_MARGIN * placed.width) / box.width;
  const mv = (ATTACH_MARGIN * placed.width * placed.aspect) / box.height;
  return u >= -mu && u <= 1 + mu && v >= -mv && v <= 1 + mv;
}

/** A sticker drawn as `placed`, as stored on the photo drawn as `box`. */
export function toPhotoSticker(box: PhotoBox, placed: PlacedSticker, sticker: PhotoSticker['sticker'], z: number): PhotoSticker {
  const { u, v } = toPhotoFrame(box, placed.cx, placed.cy);
  const width = placed.width / box.width;
  const height = (placed.width * placed.aspect) / box.height;
  return readPhotoSticker({
    sticker,
    x: u - width / 2,
    y: v - height / 2,
    width,
    rotate: placed.rotate - box.rotate,
    z,
  }) as PhotoSticker;
}

/** Where a sticker stored on the photo drawn as `box` is drawn on the page. */
export function fromPhotoSticker(box: PhotoBox, stored: PhotoSticker, aspect: number): PlacedSticker {
  const width = stored.width * box.width;
  const height = width * aspect;
  const centre = fromPhotoFrame(box, stored.x + stored.width / 2, stored.y + height / box.height / 2);
  return { cx: centre.x, cy: centre.y, width, aspect, rotate: stored.rotate + box.rotate };
}

/** The `z` for a sticker added on top of a photo's others. */
export function frontPhotoZ(stickers: readonly PhotoSticker[]): number {
  return Math.min(PHOTO_STICKER_LIMITS.z, stickers.reduce((most, sticker) => Math.max(most, sticker.z), -1) + 1);
}

/**
 * New stickers for a photo after moving the one at `index` one step forward
 * or back among them, every one renumbered 0…n−1; null when nothing would change.
 */
export function restackPhotoSticker(
  stickers: readonly PhotoSticker[],
  index: number,
  direction: 'forward' | 'back',
): PhotoSticker[] | null {
  const order = stackedPhotoStickers(stickers);
  const from = order.findIndex((entry) => entry.index === index);
  if (from < 0) return null;
  const to = direction === 'forward' ? from + 1 : from - 1;
  if (to < 0 || to >= order.length) return null;
  const [moving] = order.splice(from, 1);
  order.splice(to, 0, moving);
  const next = stickers.map((sticker) => ({ ...sticker }));
  order.forEach((entry, z) => {
    next[entry.index].z = z;
  });
  return next;
}

/** True when any photo in `body` carries a `stickers` attribute, which every photo the current editor saves does. */
function hasPhotoStickerAttr(node: JSONContent): boolean {
  if (node.type === IMAGE_NODE && node.attrs && IMAGE_ATTRS.stickers in node.attrs) return true;
  return (node.content ?? []).some(hasPhotoStickerAttr);
}

interface Host {
  index: number;
  box: PhotoBox;
  /** Stacking order: free photos by `z` above every photo in the text, ties by document order. */
  stack: [number, number, number];
}

/**
 * Reads stickers that were stored on the column before they could belong to
 * a photo, and sticks onto a photo each one that sat on it in the wide layout
 * it was placed in, so a note written then is drawn right at every width
 * without being edited again.
 *
 * Only what the stored document settles is used. Free objects anchored
 * between the same two blocks share one anchor on a wide sheet, since none of
 * them takes room, so their positions relative to each other are exact. A
 * photo in the text just before them ends exactly at that anchor, centred and
 * as tall as its width and shape make it. A sticker is stuck onto the topmost
 * such photo it is drawn on (see `isOnPhoto`) whose stacking puts the photo
 * beneath it; any other sticker is left on the column. Stickers stuck this
 * way keep their stacking order among themselves.
 *
 * A body that already carries `stickers` on any photo was saved by an editor
 * that sticks stickers on photos as they are placed, so it is returned as it
 * is: a sticker left beside a photo there was left there on purpose.
 * `photoAspect` gives a photo's height over its width.
 */
export function inferPhotoStickers(body: JSONContent, photoAspect: (hash: string) => number | undefined): JSONContent {
  if (body.type !== 'doc' || !body.content || hasPhotoStickerAttr(body)) return body;
  const content = body.content;
  const added = new Map<number, { stored: PhotoSticker; order: number }[]>();
  const removed = new Set<number>();

  let hosts: Host[] = [];
  content.forEach((node, index) => {
    const aspectOf = () => photoAspect(String(node.attrs?.[IMAGE_ATTRS.hash] ?? '')) ?? 0.75;
    const free = node.type === IMAGE_NODE && readPlacement(node.attrs).placement === 'free';
    if (node.type !== STICKER_NODE && !free) {
      // A new anchor: the free objects after this block measure from just below it.
      hosts = [];
      if (node.type === IMAGE_NODE) {
        const aspect = aspectOf();
        const width = clampImageWidth(node.attrs?.[IMAGE_ATTRS.width]);
        hosts.push({
          index,
          box: { left: (1 - width) / 2, top: -width * aspect, width, height: width * aspect, rotate: 0 },
          stack: [0, 0, index],
        });
      }
      return;
    }
    if (free) {
      const placement = readPlacement(node.attrs);
      const aspect = aspectOf();
      const width = fitFreeWidth(clampImageWidth(node.attrs?.[IMAGE_ATTRS.width]), aspect, placement.rotate);
      const x = clampFreeX(placement.x, width, aspect, placement.rotate);
      hosts.push({
        index,
        box: { left: x, top: placement.y, width, height: width * aspect, rotate: placement.rotate },
        stack: [1, placement.z, index],
      });
      return;
    }
    const sticker = readSticker(node.attrs);
    if (!sticker) return;
    const aspect = stickerAspect(sticker.sticker);
    const width = fitFreeWidth(sticker.width, aspect, sticker.rotate, STICKER_WIDTH_BOUNDS);
    const x = clampFreeX(sticker.x, width, aspect, sticker.rotate);
    const placed: PlacedSticker = { cx: x + width / 2, cy: sticker.y + (width * aspect) / 2, width, aspect, rotate: sticker.rotate };
    const own: [number, number, number] = [1, sticker.z, index];
    const beneath = (stack: readonly number[]) => compare(stack, own) < 0;
    let best: Host | null = null;
    for (const host of hosts) {
      if (!beneath(host.stack) || !isOnPhoto(host.box, placed)) continue;
      if (!best || compare(host.stack, best.stack) > 0) best = host;
    }
    if (!best) return;
    removed.add(index);
    const list = added.get(best.index) ?? [];
    list.push({ stored: toPhotoSticker(best.box, placed, sticker.sticker, 0), order: sticker.z * 100_000 + index });
    added.set(best.index, list);
  });

  if (removed.size === 0) return body;
  const next: JSONContent[] = [];
  content.forEach((node, index) => {
    if (removed.has(index)) return;
    const list = added.get(index);
    if (!list) {
      next.push(node);
      return;
    }
    const stickers = [...list].sort((a, b) => a.order - b.order).map((entry, z) => ({ ...entry.stored, z }));
    next.push({ ...node, attrs: { ...node.attrs, [IMAGE_ATTRS.stickers]: stickers } });
  });
  return { ...body, content: next };
}

function compare(a: readonly number[], b: readonly number[]): number {
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return a[i] - b[i];
  return 0;
}
