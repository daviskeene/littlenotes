import { describe, expect, it } from 'vitest';
import { activeTextStyle, TEXT_STYLES, textStyleTarget } from './textStyles';

describe('text styles', () => {
  it('map onto the existing schema without new node types', () => {
    expect(TEXT_STYLES.map(textStyleTarget)).toEqual([
      { block: { type: 'heading', level: 1 }, wrap: null },
      { block: { type: 'heading', level: 2 }, wrap: null },
      { block: { type: 'paragraph' }, wrap: null },
      { block: { type: 'paragraph' }, wrap: 'blockquote' },
      { block: { type: 'paragraph' }, wrap: 'bulletList' },
    ]);
  });

  it('read back from the block the cursor is in', () => {
    const plain = { heading: null, inQuote: false, inList: false };
    expect(activeTextStyle(plain)).toBe('body');
    expect(activeTextStyle({ ...plain, heading: 1 })).toBe('title');
    expect(activeTextStyle({ ...plain, heading: 2 })).toBe('heading');
    // Older notes may hold third-level headings, which read as headings.
    expect(activeTextStyle({ ...plain, heading: 3 })).toBe('heading');
    expect(activeTextStyle({ ...plain, inQuote: true })).toBe('quote');
    expect(activeTextStyle({ ...plain, inList: true })).toBe('list');
    expect(activeTextStyle({ heading: 1, inQuote: true, inList: false })).toBe('title');
    expect(activeTextStyle({ heading: null, inQuote: true, inList: true })).toBe('list');
  });

  it('round-trip: every style reads back as itself once applied', () => {
    for (const style of TEXT_STYLES) {
      const { block, wrap } = textStyleTarget(style);
      const context = {
        heading: block.type === 'heading' ? block.level : null,
        inQuote: wrap === 'blockquote',
        inList: wrap === 'bulletList',
      };
      expect(activeTextStyle(context)).toBe(style);
    }
  });
});
