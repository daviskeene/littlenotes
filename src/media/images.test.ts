import { describe, expect, it } from 'vitest';
import { ENCODE_STEPS, MAX_EDGE, fitWithin, isAnimatedGif } from './images';

/** A minimal GIF89a with no global colour table and `frames` one-pixel frames. */
function gif(frames: number): Uint8Array {
  const bytes: number[] = [...'GIF89a'].map((c) => c.charCodeAt(0));
  bytes.push(1, 0, 1, 0, 0x00, 0, 0);
  // A Netscape looping extension, whose sub-blocks must be skipped, not read as frames.
  bytes.push(0x21, 0xff, 11, ...[...'NETSCAPE2.0'].map((c) => c.charCodeAt(0)), 3, 1, 0, 0, 0);
  for (let i = 0; i < frames; i += 1) {
    bytes.push(0x21, 0xf9, 4, 0, 10, 0, 0, 0);
    // Image data deliberately contains 0x2c and 0x21 to check they are not taken for blocks.
    bytes.push(0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0x00, 2, 3, 0x2c, 0x21, 0x01, 0);
  }
  bytes.push(0x3b);
  return new Uint8Array(bytes);
}

describe('isAnimatedGif', () => {
  it('tells a single-frame GIF from an animated one', () => {
    expect(isAnimatedGif(gif(1))).toBe(false);
    expect(isAnimatedGif(gif(2))).toBe(true);
    expect(isAnimatedGif(gif(5))).toBe(true);
  });

  it('is false for anything that is not a GIF', () => {
    expect(isAnimatedGif(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0]))).toBe(false);
    expect(isAnimatedGif(new Uint8Array())).toBe(false);
  });
});

describe('fitWithin', () => {
  it('scales the longest edge down to the maximum and keeps the aspect ratio', () => {
    expect(fitWithin(4032, 3024, 2000)).toEqual({ width: 2000, height: 1500 });
    expect(fitWithin(1000, 4000, 2000)).toEqual({ width: 500, height: 2000 });
  });

  it('never enlarges a small image', () => {
    expect(fitWithin(640, 480, 2000)).toEqual({ width: 640, height: 480 });
  });

  it('keeps at least one pixel on each side', () => {
    expect(fitWithin(10000, 1, 2000)).toEqual({ width: 2000, height: 1 });
  });
});

describe('ENCODE_STEPS', () => {
  it('starts at the full size and only ever steps down in size or quality', () => {
    expect(ENCODE_STEPS[0].maxEdge).toBe(MAX_EDGE);
    for (let i = 1; i < ENCODE_STEPS.length; i += 1) {
      const prev = ENCODE_STEPS[i - 1];
      const step = ENCODE_STEPS[i];
      expect(step.maxEdge <= prev.maxEdge && step.quality <= prev.quality).toBe(true);
      expect(step.maxEdge < prev.maxEdge || step.quality < prev.quality).toBe(true);
    }
  });
});
