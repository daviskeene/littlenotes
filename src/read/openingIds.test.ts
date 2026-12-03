import { describe, expect, it } from 'vitest';
import { copy } from '../copy';
import { DEFAULT_OPENING_ID, OPENING_IDS, isOpeningId, parseOpeningId } from './openingIds';

describe('openingIds', () => {
  it('defaults to bloom and matches the labels in copy', () => {
    expect(DEFAULT_OPENING_ID).toBe('bloom');
    expect(OPENING_IDS).toEqual(['bloom', 'confetti', 'sparkles', 'hearts', 'unfold', 'petals']);
    expect([...OPENING_IDS].sort()).toEqual(Object.keys(copy.openings).sort());
  });

  it('recognises every valid opening id and rejects everything else', () => {
    for (const id of OPENING_IDS) {
      expect(isOpeningId(id)).toBe(true);
      expect(parseOpeningId(id)).toBe(id);
    }
    for (const invalid of [undefined, null, '', 'Bloom', 'fireworks', 'toString', 42, {}, []]) {
      expect(isOpeningId(invalid)).toBe(false);
      expect(parseOpeningId(invalid)).toBe('bloom');
    }
  });
});
