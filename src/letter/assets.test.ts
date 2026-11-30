import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import type { AssetRef } from '../core/model';
import { assetsForBody, imageHashes, sameAssets } from './assets';

const hash = (c: string) => c.repeat(64);
const asset = (c: string): AssetRef => ({ hash: hash(c), mime: 'image/webp', bytes: 100, width: 4, height: 3 });
const image = (c: string): JSONContent => ({ type: 'letterImage', attrs: { hash: hash(c), alt: '', width: 1 } });

describe('imageHashes', () => {
  it('lists each referenced hash once in document order, at any depth', () => {
    const doc: JSONContent = {
      type: 'doc',
      content: [image('b'), { type: 'paragraph' }, image('a'), image('b'), { type: 'blockquote', content: [image('c')] }],
    };
    expect(imageHashes(doc)).toEqual([hash('b'), hash('a'), hash('c')]);
  });

  it('ignores malformed hashes and other nodes', () => {
    const doc: JSONContent = {
      type: 'doc',
      content: [
        { type: 'letterImage', attrs: { hash: 'nope' } },
        { type: 'paragraph', attrs: { hash: hash('a') } },
      ],
    };
    expect(imageHashes(doc)).toEqual([]);
  });
});

describe('assetsForBody', () => {
  const known = new Map([asset('a'), asset('b'), asset('c')].map((a) => [a.hash, a]));

  it('keeps exactly the assets the body references', () => {
    const doc: JSONContent = { type: 'doc', content: [image('c'), image('a')] };
    expect(assetsForBody(doc, known).map((a) => a.hash)).toEqual([hash('c'), hash('a')]);
  });

  it('drops an asset when its last image is removed and restores it when the image returns', () => {
    const withImage: JSONContent = { type: 'doc', content: [image('a'), image('b')] };
    const removed: JSONContent = { type: 'doc', content: [image('a')] };
    expect(assetsForBody(removed, known).map((a) => a.hash)).toEqual([hash('a')]);
    expect(assetsForBody(withImage, known).map((a) => a.hash)).toEqual([hash('a'), hash('b')]);
  });

  it('skips hashes it has no record of', () => {
    const doc: JSONContent = { type: 'doc', content: [image('d')] };
    expect(assetsForBody(doc, known)).toEqual([]);
  });
});

describe('sameAssets', () => {
  it('compares by hash and order', () => {
    expect(sameAssets([asset('a'), asset('b')], [asset('a'), asset('b')])).toBe(true);
    expect(sameAssets([asset('a'), asset('b')], [asset('b'), asset('a')])).toBe(false);
    expect(sameAssets([asset('a')], [])).toBe(false);
  });
});
