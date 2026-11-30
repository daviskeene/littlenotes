import { describe, expect, it } from 'vitest';
import { LIMITS, type AssetRef } from '../core/model';
import { TEXT_HEADROOM_BYTES, admitImage, jsonBytes } from './limits';

const asset = (n: number, bytes = 1000): AssetRef => ({
  hash: n.toString(16).padStart(64, '0'),
  mime: 'image/webp',
  bytes,
  width: 10,
  height: 10,
});

describe('admitImage', () => {
  it('admits an image into an empty letter', () => {
    expect(admitImage({ assets: [], incoming: asset(1), documentBytes: 200 })).toBe('ok');
  });

  it('refuses a single image over the per-image limit', () => {
    expect(admitImage({ assets: [], incoming: asset(1, LIMITS.imageBytes + 1), documentBytes: 0 })).toBe(
      'imageTooLarge',
    );
  });

  it('refuses the image after the last one a letter can hold', () => {
    const full = Array.from({ length: LIMITS.imagesPerLetter }, (_, i) => asset(i));
    const almost = full.slice(1);
    expect(admitImage({ assets: almost, incoming: asset(999), documentBytes: 0 })).toBe('ok');
    expect(admitImage({ assets: full, incoming: asset(999), documentBytes: 0 })).toBe('letterFull');
  });

  it('admits a photo the letter already holds, even when the letter is full', () => {
    const full = Array.from({ length: LIMITS.imagesPerLetter }, (_, i) => asset(i));
    expect(admitImage({ assets: full, incoming: asset(3), documentBytes: 0 })).toBe('ok');
  });

  it('refuses an image that would push the letter past its total size, keeping room for text', () => {
    const big = Array.from({ length: 4 }, (_, i) => asset(i, LIMITS.imageBytes));
    const remaining = LIMITS.letterBytes - 4 * LIMITS.imageBytes;
    const fits = remaining - TEXT_HEADROOM_BYTES - 10_000;
    expect(admitImage({ assets: big, incoming: asset(50, fits), documentBytes: 1000 })).toBe('ok');
    expect(admitImage({ assets: big, incoming: asset(50, remaining - 100), documentBytes: 1000 })).toBe(
      'letterFull',
    );
  });
});

describe('jsonBytes', () => {
  it('measures UTF-8 bytes rather than characters', () => {
    expect(jsonBytes('é')).toBe(4);
  });
});
