import { describe, expect, it } from 'vitest';
import { IMAGE_NODE, STICKER_NODE } from '../core/model';
import { THUMB_BLOCK_LIMIT, thumbDoc } from './thumbDoc';

function paragraph(text: string) {
  return { type: 'paragraph', content: [{ type: 'text', text }] };
}

function sticker(sticker: string, attrs: Record<string, unknown> = {}) {
  return { type: STICKER_NODE, attrs: { sticker, width: 0.2, x: 0.5, y: 0, rotate: 0, z: 0, ...attrs } };
}

const doc = (...content: object[]) => ({ type: 'doc', content });

describe('thumbDoc', () => {
  it('draws a short note whole, in order', () => {
    const body = doc(paragraph('Hello'), paragraph('Bye'));
    expect(thumbDoc(body)).toEqual({ blocks: body.content, complete: true });
  });

  it('leaves stickers off the card and still counts the note as drawn whole', () => {
    const body = doc(paragraph('Hello'), sticker('heart'), paragraph('Bye'), sticker('circle', { y: -1 }));
    const { blocks, complete } = thumbDoc(body);
    expect(blocks.some((node) => node.type === STICKER_NODE)).toBe(false);
    expect(blocks).toEqual([body.content[0], body.content[2]]);
    expect(complete).toBe(true);
  });

  it('stops a long note well below the card, so the sender’s name is left off', () => {
    const long = 'word '.repeat(200);
    const body = doc(...Array.from({ length: 40 }, () => paragraph(long)));
    const { blocks, complete } = thumbDoc(body);
    expect(complete).toBe(false);
    expect(blocks.length).toBeGreaterThan(3);
    expect(blocks.length).toBeLessThan(40);
  });

  it('counts free photos like photos in the text, since a phone draws them there', () => {
    const flow = { type: IMAGE_NODE, attrs: { hash: 'a'.repeat(64), alt: '', width: 1 } };
    const free = { type: IMAGE_NODE, attrs: { ...flow.attrs, width: 0.3, placement: 'free' } };
    expect(thumbDoc(doc(...Array.from({ length: 30 }, () => flow), paragraph('end'))).complete).toBe(false);
    expect(thumbDoc(doc(...Array.from({ length: 30 }, () => free), paragraph('end'))).complete).toBe(false);
    expect(thumbDoc(doc(free, paragraph('end'))).complete).toBe(true);
  });

  it('draws no more than its block limit of short blocks', () => {
    const body = doc(...Array.from({ length: THUMB_BLOCK_LIMIT + 10 }, () => ({ type: 'horizontalRule' })));
    expect(thumbDoc(body).blocks.length).toBeLessThanOrEqual(THUMB_BLOCK_LIMIT);
  });
});
