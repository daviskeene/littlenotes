import { describe, expect, it } from 'vitest';
import { FADE_IN_MS, FADE_OUT_S, fadeVolume } from './previewAudio';

describe('fadeVolume', () => {
  it('rises from silence to full over the fade in', () => {
    expect(fadeVolume(0, 30)).toBe(0);
    expect(fadeVolume(FADE_IN_MS / 2, 30)).toBeGreaterThan(0);
    expect(fadeVolume(FADE_IN_MS / 2, 30)).toBeLessThan(1);
    expect(fadeVolume(FADE_IN_MS, 30)).toBe(1);
    expect(fadeVolume(FADE_IN_MS * 10, 30)).toBe(1);
  });

  it('falls away over the last seconds of the preview, to silence at its end', () => {
    expect(fadeVolume(FADE_IN_MS * 10, FADE_OUT_S)).toBe(1);
    expect(fadeVolume(FADE_IN_MS * 10, FADE_OUT_S / 2)).toBeLessThan(1);
    expect(fadeVolume(FADE_IN_MS * 10, 0)).toBe(0);
  });

  it('stays at full volume while the length is not known yet', () => {
    expect(fadeVolume(FADE_IN_MS, Number.NaN)).toBe(1);
  });
});
