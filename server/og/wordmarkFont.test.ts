import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { copy } from '../../src/copy.js';

/**
 * Code points with a real glyph in a TrueType cmap (Unicode BMP or full).
 * The round face used for the link-preview wordmark is subset to just that
 * word, so a rename that forgets to rebuild it draws the new letters from
 * the wrong face.
 */
function drawnCodePoints(ttf: Buffer): Set<number> {
  const numTables = ttf.readUInt16BE(4);
  let cmap = -1;
  for (let i = 0; i < numTables; i++) {
    const record = 12 + i * 16;
    if (ttf.toString('ascii', record, record + 4) === 'cmap') cmap = ttf.readUInt32BE(record + 8);
  }
  if (cmap < 0) throw new Error('Allo-BoldRound.ttf has no cmap table.');

  const points = new Set<number>();
  const subtables = ttf.readUInt16BE(cmap + 2);
  for (let i = 0; i < subtables; i++) {
    const entry = cmap + 4 + i * 8;
    const platform = ttf.readUInt16BE(entry);
    const encoding = ttf.readUInt16BE(entry + 2);
    const unicode = platform === 0 || (platform === 3 && (encoding === 1 || encoding === 10));
    if (!unicode) continue;
    readCmapSubtable(ttf, cmap + ttf.readUInt32BE(entry + 4), points);
  }
  return points;
}

function readCmapSubtable(ttf: Buffer, offset: number, points: Set<number>): void {
  const format = ttf.readUInt16BE(offset);
  if (format === 4) {
    const segCount = ttf.readUInt16BE(offset + 6) / 2;
    const endAt = offset + 14;
    const startAt = endAt + segCount * 2 + 2;
    const deltaAt = startAt + segCount * 2;
    const offsetAt = deltaAt + segCount * 2;
    for (let i = 0; i < segCount; i++) {
      const end = ttf.readUInt16BE(endAt + i * 2);
      const start = ttf.readUInt16BE(startAt + i * 2);
      const delta = ttf.readInt16BE(deltaAt + i * 2);
      const rangeOffset = ttf.readUInt16BE(offsetAt + i * 2);
      for (let code = start; code <= end && code !== 0xffff; code++) {
        let glyph: number;
        if (rangeOffset === 0) glyph = (code + delta) & 0xffff;
        else {
          const glyphAt = offsetAt + i * 2 + rangeOffset + (code - start) * 2;
          glyph = ttf.readUInt16BE(glyphAt);
          if (glyph !== 0) glyph = (glyph + delta) & 0xffff;
        }
        if (glyph !== 0) points.add(code);
      }
    }
    return;
  }
  if (format === 12) {
    const groups = ttf.readUInt32BE(offset + 12);
    for (let i = 0; i < groups; i++) {
      const group = offset + 16 + i * 12;
      const start = ttf.readUInt32BE(group);
      const end = ttf.readUInt32BE(group + 4);
      const glyph = ttf.readUInt32BE(group + 8);
      for (let code = start; code <= end; code++) {
        if (glyph + (code - start) !== 0) points.add(code);
      }
    }
  }
}

describe('link-preview wordmark face', () => {
  it('draws every character of the app title, including the space', () => {
    const font = readFileSync(new URL('./fonts/Allo-BoldRound.ttf', import.meta.url));
    const drawn = drawnCodePoints(font);
    for (const char of copy.meta.appTitle) {
      expect(drawn.has(char.codePointAt(0) ?? -1), `missing ${JSON.stringify(char)}`).toBe(true);
    }
  });
});
