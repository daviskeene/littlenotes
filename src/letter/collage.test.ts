import { describe, expect, it } from 'vitest';
import { collageBlock, collageLayout, type CollageBlock } from './collage';

const photo = (x: number, width: number, y = 0.1, rotate = 0, aspect = 1): CollageBlock => ({
  kind: 'free',
  photo: true,
  x,
  y,
  width,
  aspect,
  rotate,
});
const sticker = (x: number, width: number, y = 0): CollageBlock => ({ kind: 'free', photo: false, x, y, width, aspect: 1, rotate: 0 });
const empty: CollageBlock = { kind: 'empty' };
const text: CollageBlock = { kind: 'other' };

describe('collages on a phone', () => {
  it('keeps the owner’s three photos together between two paragraphs, filling the column', () => {
    const layout = collageLayout([text, sticker(0.02, 0.25), photo(0.485, 0.46), photo(-0.016, 0.46), sticker(0.358, 0.072), empty, empty, photo(0.485, 0.46), empty, text]);
    expect(layout[0]).toBeNull();
    expect(layout[9]).toBeNull();
    const place = layout[2]!;
    expect(place.left).toBeCloseTo(-0.016, 4);
    // The photos span from -0.016 to 0.945 of the column: drawn 1.04 times larger, they span it exactly.
    expect(place.scale).toBeCloseTo(1 / 0.961, 3);
    for (let i = 1; i <= 8; i += 1) expect(layout[i]).toEqual(place);
  });

  it('enlarges a lone small photo to the column and pulls an overhanging pair inside it', () => {
    const lone = collageLayout([text, photo(0.6, 0.3), empty, text]);
    expect(lone[1]).toEqual({ scale: 3.3333, left: 0.6 });
    const wide = collageLayout([text, photo(-0.08, 0.6), photo(0.48, 0.6), empty, text]);
    expect(wide[1]!.scale).toBeCloseTo(1 / 1.16, 4);
    expect(wide[1]!.left).toBeCloseTo(-0.08, 4);
  });

  it('measures a turned photo by its drawn box', () => {
    const [, upright] = collageLayout([text, photo(0.2, 0.5), empty]);
    const [, turned] = collageLayout([text, photo(0.2, 0.5, 0.1, 10, 1.3), empty]);
    expect(turned!.scale).toBeLessThan(upright!.scale);
    expect(turned!.left).toBeLessThan(0.2);
  });

  it('leaves photos laid over or beside text in the text', () => {
    expect(collageLayout([text, photo(0.6, 0.35), text])).toEqual([null, null, null]);
    // Ending the note but starting above the last line: beside it, not below it.
    expect(collageLayout([text, photo(0.6, 0.35, -0.2)])).toEqual([null, null]);
  });

  it('keeps a collage that ends the note below the last line, with no empty lines', () => {
    const layout = collageLayout([text, photo(0, 0.5, 0.05), photo(0.5, 0.5, 0.05)]);
    expect(layout[1]).toEqual({ scale: 1, left: 0 });
  });

  it('needs a photo: stickers and empty lines alone are not a collage', () => {
    expect(collageLayout([text, sticker(0.1, 0.2), empty, empty, text])).toEqual([null, null, null, null, null]);
  });

  it('keeps no arrangement when a photo starts outside its run’s room, across text', () => {
    // One empty line makes about 0.08 of room; the second photo starts 0.4 down, over the text that follows.
    const layout = collageLayout([text, photo(0, 0.5, 0.02), photo(0.1, 0.8, 0.4), empty, text, empty, empty, text]);
    expect(layout).toEqual(layout.map(() => null));
    // Above the run, across the text before it.
    expect(collageLayout([text, photo(0, 0.5, -0.3), empty, text])).toEqual([null, null, null, null]);
  });

  it('keeps a photo anchored after some of its run’s empty lines and reaching back up into them', () => {
    const layout = collageLayout([text, empty, empty, empty, photo(0, 0.5, -0.2), text]);
    expect(layout[4]).toEqual({ scale: 2, left: 0 });
  });

  it('treats each run on its own', () => {
    const layout = collageLayout([photo(0, 0.5), empty, text, photo(0.25, 0.5), empty]);
    expect(layout[0]).toEqual({ scale: 2, left: 0 });
    expect(layout[2]).toBeNull();
    expect(layout[3]).toEqual({ scale: 2, left: 0.25 });
  });
});

describe('reading blocks for the collage rule', () => {
  const aspect = () => 1.5;
  it('reads free photos, stickers and empty paragraphs, and nothing else', () => {
    expect(collageBlock('paragraph', null, true, aspect)).toEqual({ kind: 'empty' });
    expect(collageBlock('paragraph', null, false, aspect)).toEqual({ kind: 'other' });
    expect(collageBlock('letterImage', { hash: 'h', width: 0.5 }, false, aspect)).toEqual({ kind: 'other' });
    expect(collageBlock('heading', { level: 1 }, false, aspect)).toEqual({ kind: 'other' });
    expect(collageBlock('letterImage', { hash: 'h', width: 0.5, placement: 'free', x: 0.1, y: 0.2, rotate: 0, z: 0 }, false, aspect)).toEqual({
      kind: 'free',
      photo: true,
      x: 0.1,
      y: 0.2,
      width: 0.5,
      aspect: 1.5,
      rotate: 0,
    });
    const star = collageBlock('letterSticker', { sticker: 'goldStar', width: 0.1, x: 0.5, y: 0, rotate: 0, z: 0 }, false, aspect);
    expect(star).toMatchObject({ kind: 'free', photo: false, x: 0.5, width: 0.1 });
  });
});
