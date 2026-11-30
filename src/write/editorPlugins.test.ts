import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import { letterSchema } from '../letter/extensions';
import { promptPosition } from './editorPlugins';

const doc = (content: JSONContent[]) => letterSchema().nodeFromJSON({ type: 'doc', content });
const sticker: JSONContent = { type: 'letterSticker', attrs: { sticker: 'heart', width: 0.1, x: 0.8, y: 0, rotate: 0, z: 0 } };

describe('the template prompt', () => {
  it('shows in the first empty paragraph of a blank note', () => {
    expect(promptPosition(doc([{ type: 'paragraph' }]))).toBe(0);
  });

  it('still shows when the note holds only stickers', () => {
    expect(promptPosition(doc([sticker, { type: 'paragraph' }]))).toBe(1);
  });

  it('goes as soon as there is a word, a heading, a list or a photo', () => {
    expect(promptPosition(doc([{ type: 'paragraph', content: [{ type: 'text', text: 'a' }] }]))).toBeNull();
    expect(promptPosition(doc([{ type: 'heading', attrs: { level: 1 } }]))).toBeNull();
    expect(
      promptPosition(doc([{ type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph' }] }] }])),
    ).toBeNull();
    expect(
      promptPosition(doc([{ type: 'letterImage', attrs: { hash: 'a'.repeat(64), alt: '', width: 1 } }, { type: 'paragraph' }])),
    ).toBeNull();
  });
});
