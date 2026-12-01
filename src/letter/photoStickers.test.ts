import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import { findBodyProblem } from '../../server/schema';
import { PHOTO_STICKER_LIMITS } from '../core/model';
import { letterContent } from './extensions';
import {
  fromPhotoFrame,
  fromPhotoSticker,
  inferPhotoStickers,
  isOnPhoto,
  readPhotoStickers,
  restackPhotoSticker,
  toPhotoFrame,
  toPhotoSticker,
  type PhotoBox,
  type PlacedSticker,
} from './photoStickers';
import { stickerAspect } from './stickers';

const box: PhotoBox = { left: 100, top: 50, width: 200, height: 300, rotate: 0 };
const turned: PhotoBox = { ...box, rotate: 12 };
const STAR = stickerAspect('goldStar');

describe('the photo frame', () => {
  it('maps points to fractions of the photo and back, upright and turned', () => {
    expect(toPhotoFrame(box, 100, 50)).toEqual({ u: 0, v: 0 });
    expect(toPhotoFrame(box, 300, 350)).toEqual({ u: 1, v: 1 });
    for (const frame of [box, turned]) {
      for (const [u, v] of [[0, 0], [1, 0], [0.3, 0.8], [-0.2, 1.3]]) {
        const point = fromPhotoFrame(frame, u, v);
        const back = toPhotoFrame(frame, point.x, point.y);
        expect(back.u).toBeCloseTo(u, 9);
        expect(back.v).toBeCloseTo(v, 9);
      }
    }
  });

  it('turns a corner with the photo', () => {
    // The top-right corner of a photo turned clockwise moves right and down.
    const corner = fromPhotoFrame(turned, 1, 0);
    expect(corner.x).toBeGreaterThan(300);
    expect(corner.y).toBeGreaterThan(50);
  });
});

describe('a sticker on a photo', () => {
  const star = (cx: number, cy: number, width = 40): PlacedSticker => ({ cx, cy, width, aspect: STAR, rotate: 6 });

  it('counts a sticker whose centre is on the photo, or just off an edge or corner', () => {
    expect(isOnPhoto(box, star(200, 200))).toBe(true);
    // Centre 10px past the top-right corner: a star hanging off the corner.
    expect(isOnPhoto(box, star(310, 40))).toBe(true);
    // Centre further off than 40% of the star's size.
    expect(isOnPhoto(box, star(320, 200))).toBe(false);
    expect(isOnPhoto(box, star(200, 400))).toBe(false);
    expect(isOnPhoto({ ...box, width: 0 }, star(200, 200))).toBe(false);
  });

  it('reads the photo turned', () => {
    // Just inside the turned photo's top-left corner, which an upright reading would miss.
    const inside = fromPhotoFrame(turned, 0.02, 0.02);
    expect(isOnPhoto(turned, star(inside.x, inside.y, 4))).toBe(true);
  });

  it('stores a sticker as fractions of the photo and draws it back where it was, at any size', () => {
    for (const frame of [box, turned]) {
      const placed = star(290, 70);
      const stored = toPhotoSticker(frame, placed, 'goldStar', 3);
      expect(stored.sticker).toBe('goldStar');
      expect(stored.z).toBe(3);
      expect(stored.width).toBeCloseTo(40 / 200, 4);
      expect(stored.rotate).toBeCloseTo(6 - frame.rotate, 1);
      const back = fromPhotoSticker(frame, stored, STAR);
      expect(back.cx).toBeCloseTo(placed.cx, 1);
      expect(back.cy).toBeCloseTo(placed.cy, 1);
      expect(back.width).toBeCloseTo(placed.width, 1);
      expect(back.rotate).toBeCloseTo(placed.rotate, 1);
      // Drawn on the same photo half the size, a corner is still a corner.
      const small = { ...frame, left: frame.left / 2, top: frame.top / 2, width: frame.width / 2, height: frame.height / 2 };
      const shrunk = fromPhotoSticker(small, stored, STAR);
      expect(shrunk.cx).toBeCloseTo(placed.cx / 2, 1);
      expect(shrunk.cy).toBeCloseTo(placed.cy / 2, 1);
      expect(shrunk.width).toBeCloseTo(placed.width / 2, 1);
    }
  });

  it('holds stored values within their ranges', () => {
    const far = toPhotoSticker(box, star(2000, -2000, 2000), 'goldStar', 9999);
    const { edge, width, z } = PHOTO_STICKER_LIMITS;
    expect(far.x).toBeLessThanOrEqual(1 + edge);
    expect(far.y).toBeGreaterThanOrEqual(-edge);
    expect(far.width).toBeLessThanOrEqual(width.max);
    expect(far.z).toBe(z);
    expect(readPhotoStickers('nope')).toEqual([]);
    expect(readPhotoStickers([{ sticker: 'nope' }, { sticker: 'heart', x: 'a' }])).toEqual([
      { sticker: 'heart', x: 0, y: 0, width: 0.2, rotate: 0, z: 0 },
    ]);
  });

  it('restacks one step at a time among the photo’s stickers', () => {
    const base = { x: 0, y: 0, width: 0.2, rotate: 0 };
    const stickers = [
      { ...base, sticker: 'heart' as const, z: 5 },
      { ...base, sticker: 'goldStar' as const, z: 1 },
      { ...base, sticker: 'seal' as const, z: 3 },
    ];
    expect(restackPhotoSticker(stickers, 1, 'forward')?.map((s) => s.z)).toEqual([2, 1, 0]);
    expect(restackPhotoSticker(stickers, 0, 'forward')).toBeNull();
    expect(restackPhotoSticker(stickers, 1, 'back')).toBeNull();
    expect(restackPhotoSticker(stickers, 0, 'back')?.map((s) => s.z)).toEqual([1, 0, 2]);
  });
});

const PRADO = 'a'.repeat(64);
const TIKI = 'b'.repeat(64);
const BUILDING = 'c'.repeat(64);
const ASPECTS: Record<string, number> = { [PRADO]: 1200 / 900, [TIKI]: 780 / 1200, [BUILDING]: 1030 / 1200 };
const aspect = (hash: string) => ASPECTS[hash];
const empty = (): JSONContent => ({ type: 'paragraph' });
const words = (text: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text }] });

/** The owner's note as it was stored: a quoted phrase with an underline, a three-photo collage with a gold star on the left photo's corner. */
function ownerNote(): JSONContent {
  return {
    type: 'doc',
    content: [
      words('…and which ones are "actually really good."'),
      { type: 'letterSticker', attrs: { sticker: 'underline', width: 0.25, x: 0.02, y: -0.004, rotate: 0, z: 4 } },
      { type: 'letterImage', attrs: { hash: TIKI, alt: '', width: 0.46, placement: 'free', x: 0.485, y: 0.115, rotate: 0, z: 1 } },
      { type: 'letterImage', attrs: { hash: PRADO, alt: '', width: 0.46, placement: 'free', x: -0.016, y: 0.151, rotate: 0, z: 2 } },
      { type: 'letterSticker', attrs: { sticker: 'goldStar', width: 0.072, x: 0.358, y: 0.161, rotate: 6, z: 5 } },
      empty(),
      empty(),
      empty(),
      empty(),
      { type: 'letterImage', attrs: { hash: BUILDING, alt: '', width: 0.46, placement: 'free', x: 0.485, y: 0.15, rotate: 0, z: 3 } },
      empty(),
      empty(),
      words('I was a little nervous to travel together, admittedly.'),
    ],
  };
}

describe('stickers stored before they could be stuck on photos', () => {
  it('sticks the owner’s star onto the photo it sits on, at the same spot, and leaves the underline on the column', () => {
    const before = ownerNote();
    const after = inferPhotoStickers(before, aspect);
    const types = after.content!.map((node) => node.type);
    expect(types.filter((type) => type === 'letterSticker')).toHaveLength(1);
    expect(after.content![1].attrs?.sticker).toBe('underline');
    const prado = after.content!.find((node) => node.attrs?.hash === PRADO)!;
    const [star] = prado.attrs!.stickers;
    expect(star.sticker).toBe('goldStar');
    // Near the top-right corner, as on the wide sheet.
    expect(star.x + star.width / 2).toBeCloseTo((0.358 + 0.036 + 0.016) / 0.46, 2);
    expect(star.x).toBeGreaterThan(0.75);
    expect(star.y).toBeLessThan(0.1);
    expect(star.width).toBeCloseTo(0.072 / 0.46, 3);
    expect(star.rotate).toBe(6);
    // The others are untouched, and the result is one the server stores.
    expect(after.content!.find((node) => node.attrs?.hash === TIKI)!.attrs).toEqual(before.content![2].attrs);
    expect(findBodyProblem(after, new Set([PRADO, TIKI, BUILDING]))).toBeNull();
  });

  it('is applied when a stored body is loaded, and only once', () => {
    const assets = [PRADO, TIKI, BUILDING].map((hash) => ({
      hash,
      mime: 'image/jpeg',
      bytes: 1,
      width: 1200,
      height: Math.round(ASPECTS[hash] * 1200),
    }));
    const loaded = letterContent(ownerNote(), assets);
    expect(loaded.content!.filter((node) => node.type === 'letterSticker')).toHaveLength(1);
    expect(inferPhotoStickers(loaded, aspect)).toBe(loaded);
  });

  it('leaves a body from the current editor as it is, even with a sticker over a photo', () => {
    const body = ownerNote();
    body.content![2] = { ...body.content![2], attrs: { ...body.content![2].attrs, stickers: [] } };
    expect(inferPhotoStickers(body, aspect)).toBe(body);
  });

  it('only compares objects that share an anchor', () => {
    const body = ownerNote();
    // The same star, anchored after a paragraph between it and the photos: its position relative to them is unknown.
    body.content!.splice(4, 0, words('a line between'));
    const after = inferPhotoStickers(body, aspect);
    expect(after).toBe(body);
  });

  it('leaves a sticker that the photo covers where it is', () => {
    const body = ownerNote();
    body.content![4] = { ...body.content![4], attrs: { ...body.content![4].attrs, z: 0 } };
    expect(inferPhotoStickers(body, aspect)).toBe(body);
  });

  it('sticks a sticker onto a photo in the text just before it', () => {
    const body: JSONContent = {
      type: 'doc',
      content: [
        words('Look'),
        { type: 'letterImage', attrs: { hash: PRADO, alt: '', width: 0.6 } },
        // A heart over the photo's bottom-right corner: the photo ends at the sticker's anchor.
        { type: 'letterSticker', attrs: { sticker: 'heart', width: 0.1, x: 0.7, y: -0.12, rotate: 0, z: 0 } },
        words('after'),
      ],
    };
    const after = inferPhotoStickers(body, aspect);
    const [heart] = after.content![1].attrs!.stickers;
    expect(heart.sticker).toBe('heart');
    expect(heart.x).toBeCloseTo((0.7 - 0.2) / 0.6, 3);
    expect(heart.x + heart.width).toBeCloseTo(1, 3);
    expect(after.content).toHaveLength(3);
  });

  it('keeps the stacking of several stickers stuck on one photo', () => {
    const body = ownerNote();
    body.content!.splice(5, 0, { type: 'letterSticker', attrs: { sticker: 'heart', width: 0.08, x: 0.1, y: 0.4, rotate: 0, z: 3 } });
    const after = inferPhotoStickers(body, aspect);
    const stickers = after.content!.find((node) => node.attrs?.hash === PRADO)!.attrs!.stickers;
    expect(stickers.map((s: { sticker: string; z: number }) => [s.sticker, s.z])).toEqual([
      ['heart', 0],
      ['goldStar', 1],
    ]);
  });
});
