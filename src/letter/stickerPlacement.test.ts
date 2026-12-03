import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { copy } from '../copy';
import { FREE_IMAGE_LIMITS, STICKER_IDS, STICKER_LIMITS } from '../core/model';
import {
  cleanStickerAttrs,
  PHONE_HANG_PX,
  PHONE_MAX_SHARE,
  phoneMaxStickerWidthAt,
  phoneStickerBounds,
  phoneStickerLeft,
  phoneStickerWidth,
  readSticker,
  stickerSpot,
  type StickerSpotInput,
} from './stickerPlacement';
import { STICKERS, StickerArt } from './stickers';

describe('reading sticker attributes', () => {
  it('drops a sticker that is not in the built-in set', () => {
    expect(readSticker({ sticker: 'unicorn', width: 0.2 })).toBeNull();
    expect(readSticker(null)).toBeNull();
    expect(cleanStickerAttrs({ sticker: 42 })).toBeNull();
  });

  it('forces every value into its range and fills the missing ones', () => {
    expect(cleanStickerAttrs({ sticker: 'tape', width: 9, x: -4, y: 80, rotate: -90, z: 4000.6 })).toEqual({
      sticker: 'tape',
      width: STICKER_LIMITS.width.max,
      x: -FREE_IMAGE_LIMITS.overhang,
      y: FREE_IMAGE_LIMITS.y,
      rotate: -FREE_IMAGE_LIMITS.rotate,
      z: FREE_IMAGE_LIMITS.z,
    });
    expect(cleanStickerAttrs({ sticker: 'seal' })).toEqual({ sticker: 'seal', width: 0.15, x: 0, y: 0, rotate: 0, z: 0 });
    expect(readSticker({ sticker: 'seal', width: 0.001 })?.width).toBe(STICKER_LIMITS.width.min);
  });
});

describe('the sticker set', () => {
  it('draws every sticker id exactly once, with a name, valid box, tone, size and turn', () => {
    expect(STICKERS.map((def) => def.id).sort()).toEqual([...STICKER_IDS].sort());
    expect(Object.keys(copy.stickers.names).sort()).toEqual([...STICKER_IDS].sort());
    for (const def of STICKERS) {
      expect(copy.stickers.names[def.id].trim().length, def.id).toBeGreaterThan(0);
      expect(def.box[0], def.id).toBeGreaterThan(0);
      expect(def.box[1], def.id).toBeGreaterThan(0);
      if (def.kind === 'mark') expect(['title', 'accent'], def.id).toContain(def.tone);
      else expect(def.tone, def.id).toBeUndefined();
      expect(def.width, def.id).toBeGreaterThanOrEqual(STICKER_LIMITS.width.min);
      expect(def.width, def.id).toBeLessThanOrEqual(STICKER_LIMITS.width.max);
      expect(Math.abs(def.rotate), def.id).toBeLessThanOrEqual(FREE_IMAGE_LIMITS.rotate);
    }
  });

  it('prefixes every internal SVG def id with uid so copies on the same page never collide', () => {
    for (const def of STICKERS) {
      const uid = `u-${def.id}`;
      const markup = renderToStaticMarkup(StickerArt({ id: def.id, uid }));
      expect(markup, def.id).toContain('<svg');
      const ids = [...markup.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
      for (const id of ids) {
        expect(id.startsWith(`${uid}-`), `${def.id}: ${id}`).toBe(true);
      }
      const refs = [...markup.matchAll(/url\(#([^)]+)\)/g)].map((match) => match[1]);
      for (const ref of refs) {
        expect(ids, `${def.id}: dangling ref #${ref}`).toContain(ref);
      }
    }
  });
});

describe('stickers on a phone', () => {
  const column = 342;
  const hang = PHONE_HANG_PX / column;

  it('are drawn no wider than a quarter of the column and no smaller than a readable mark', () => {
    expect(phoneStickerWidth(0.6, column)).toBe(PHONE_MAX_SHARE);
    expect(phoneStickerWidth(0.15, column)).toBe(0.15);
    // 40px of a 342px column.
    expect(phoneStickerWidth(0.05, column)).toBeCloseTo(40 / column, 5);
  });

  it('stay where they were put relative to the column when they fit', () => {
    expect(phoneStickerLeft(0.4, 0.15, column)).toBe(0.4);
    expect(phoneStickerLeft(0, 0.15, column)).toBe(0);
  });

  it('are pulled in to hang only a few pixels past either side of the column', () => {
    // A wide screen's spot for a new sticker hangs 70% of it past the right edge.
    expect(phoneStickerLeft(0.895, 0.15, column)).toBeCloseTo(1 + hang - 0.15, 5);
    expect(phoneStickerLeft(-0.08, 0.15, column)).toBeCloseTo(-hang, 5);
  });

  it('keep the left limit when a sticker is wider than the room', () => {
    expect(phoneStickerLeft(0.5, 1.2, column)).toBeCloseTo(-hang, 5);
  });

  it('round-trip: a place and size set on a phone draw there again', () => {
    const width = phoneStickerWidth(0.2, column);
    const left = phoneStickerLeft(0.31, width, column);
    expect(phoneStickerWidth(width, column)).toBe(width);
    expect(phoneStickerLeft(left, width, column)).toBe(left);
  });

  it('are resized within a readable size, a quarter of the column, and the room to the right', () => {
    expect(phoneStickerBounds(column)).toEqual({ min: 40 / column, max: PHONE_MAX_SHARE });
    expect(phoneMaxStickerWidthAt(0.1, column)).toBe(PHONE_MAX_SHARE);
    expect(phoneMaxStickerWidthAt(0.9, column)).toBeCloseTo(0.1 + hang, 5);
    expect(phoneMaxStickerWidthAt(1, column)).toBeCloseTo(40 / column, 5);
  });
});

describe('where a new sticker goes', () => {
  const base: StickerSpotInput = {
    target: 300,
    minTop: 100,
    maxTop: 2000,
    columnLeft: 100,
    column: 600,
    width: 0.1,
    aspect: 1,
    candidates: [
      { pos: 0, top: 200 },
      { pos: 10, top: 260 },
      { pos: 20, top: 340 },
    ],
    taken: [],
  };

  it('lands at the right edge of the text being looked at, anchored to the nearest block', () => {
    const spot = stickerSpot(base);
    // 60px tall, its top 40% of its height above the target: 276, nearest the anchor at 260.
    expect(spot).toEqual({ pos: 10, x: 0.93, y: 0.0267 });
  });

  it('moves to the left edge, then further down, rather than covering a sticker already there', () => {
    const right = { left: 100 + 0.93 * 600, top: 276, right: 100 + 1.03 * 600, bottom: 336 };
    expect(stickerSpot({ ...base, taken: [right] })?.x).toBeCloseTo(-0.03, 5);
    const left = { left: 100 - 0.03 * 600, top: 276, right: 100 + 0.07 * 600, bottom: 336 };
    const spot = stickerSpot({ ...base, taken: [right, left] });
    expect(spot?.x).toBeCloseTo(0.93, 5);
    expect(spot?.pos).toBe(20);
  });

  it('stays below the top of the paper', () => {
    const spot = stickerSpot({ ...base, target: 0 });
    expect(spot?.pos).toBe(0);
    expect(spot?.y).toBeCloseTo(-100 / 600, 3);
  });

  it('places nothing without a column or anchors', () => {
    expect(stickerSpot({ ...base, column: 0 })).toBeNull();
    expect(stickerSpot({ ...base, candidates: [] })).toBeNull();
  });
});
