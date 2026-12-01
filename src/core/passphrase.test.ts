import { describe, expect, it } from 'vitest';
import { PASSPHRASE_WORDS, PASSPHRASE_WORD_COUNT, generatePassphrase } from './passphrase';

describe('generatePassphrase', () => {
  it('uses exactly 256 unique lowercase words so byte indexing has zero bias', () => {
    expect(PASSPHRASE_WORDS).toHaveLength(256);
    expect(new Set(PASSPHRASE_WORDS).size).toBe(256);
    for (const word of PASSPHRASE_WORDS) {
      expect(word).toMatch(/^[a-z]{3,8}$/);
    }
  });

  it('produces four hyphen-separated words from the list and varies across calls', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 20; i += 1) {
      const phrase = generatePassphrase();
      const parts = phrase.split('-');
      expect(parts).toHaveLength(PASSPHRASE_WORD_COUNT);
      for (const part of parts) expect(PASSPHRASE_WORDS).toContain(part);
      seen.add(phrase);
    }
    expect(seen.size).toBeGreaterThan(15);
  });
});
