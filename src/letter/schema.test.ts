import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import { findBodyProblem, findOpeningProblem, findReplyToProblem, findThemeProblem } from '../../server/schema';
import { FREE_IMAGE_LIMITS, PHOTO_STICKER_LIMITS, REPLY_LIMITS, STICKER_IDS, STICKER_LIMITS } from '../core/model';
import { OPENING_IDS } from '../read/openingIds';
import { THEME_IDS } from '../theme/ids';
import { letterContent, letterSchema } from './extensions';

const HASH = 'a'.repeat(64);
const text = (value: string, marks: JSONContent['marks'] = []): JSONContent => ({ type: 'text', text: value, marks });

/** One of everything the editor can produce, written with as few attributes as possible. */
const EVERYTHING: JSONContent = {
  type: 'doc',
  content: [
    { type: 'heading', attrs: { level: 1 }, content: [text('One')] },
    { type: 'heading', attrs: { level: 2 }, content: [text('Two')] },
    { type: 'heading', attrs: { level: 3 }, content: [text('Three')] },
    {
      type: 'paragraph',
      content: [
        text('bold', [{ type: 'bold' }]),
        text('italic', [{ type: 'italic' }]),
        text('underline', [{ type: 'underline' }]),
        text('strike', [{ type: 'strike' }]),
        text('code', [{ type: 'code' }]),
        text('link', [{ type: 'link', attrs: { href: 'https://example.com' } }]),
        { type: 'hardBreak' },
        text('after a break'),
      ],
    },
    { type: 'blockquote', content: [{ type: 'paragraph', content: [text('quoted')] }] },
    { type: 'bulletList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [text('a')] }] }] },
    { type: 'orderedList', content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [text('b')] }] }] },
    { type: 'horizontalRule' },
    { type: 'letterImage', attrs: { hash: HASH, alt: '', width: 0.65 } },
    { type: 'letterImage', attrs: { hash: HASH, alt: '', width: 0.4, placement: 'free', x: 0.62, y: -0.3, rotate: -6.5, z: 2 } },
    { type: 'letterEmbed', attrs: { provider: 'spotify', src: 'https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT' } },
    ...STICKER_IDS.map(
      (sticker, index): JSONContent => ({
        type: 'letterSticker',
        attrs: { sticker, width: 0.15, x: 0.8, y: -0.1, rotate: -4.5, z: index },
      }),
    ),
    { type: 'paragraph' },
  ],
};

describe('the letter schema and the server validator', () => {
  it('accepts everything the editor can write, with every default attribute filled in', () => {
    // Round-tripping through the schema adds the defaults Tiptap writes into saved documents.
    const saved = letterSchema().nodeFromJSON(EVERYTHING).toJSON() as JSONContent;
    expect(findBodyProblem(saved, new Set([HASH]))).toBeNull();
  });

  it('accepts a body after letterContent has cleaned it', () => {
    const cleaned = letterContent(EVERYTHING);
    expect(findBodyProblem(cleaned, new Set([HASH]))).toBeNull();
  });
});

describe('letterContent', () => {
  it('drops unknown nodes and marks and disallowed embeds instead of blanking the letter', () => {
    const body: JSONContent = {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [text('kept', [{ type: 'highlight' }])] },
        { type: 'iframe', attrs: { src: 'https://evil.example' } },
        { type: 'letterEmbed', attrs: { provider: 'spotify', src: 'https://evil.example/embed' } },
      ],
    };
    expect(letterContent(body)).toEqual({
      type: 'doc',
      content: [{ type: 'paragraph', content: [{ type: 'text', text: 'kept', marks: [] }] }],
    });
  });

  it('falls back to an empty page for a body that is not a document', () => {
    expect(letterContent({ type: 'paragraph' })).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
  });
});

const image = (attrs: Record<string, unknown>): JSONContent => ({
  type: 'doc',
  content: [{ type: 'letterImage', attrs: { hash: HASH, alt: '', width: 0.5, ...attrs } }, { type: 'paragraph' }],
});
const problem = (attrs: Record<string, unknown>) => findBodyProblem(image(attrs), new Set([HASH]));
const { overhang, y: maxY, rotate: maxRotate, z: maxZ } = FREE_IMAGE_LIMITS;

describe('photo placement on the server', () => {
  it('accepts a photo written before placement existed', () => {
    expect(problem({})).toBeNull();
  });

  it('accepts every placement value the editor can write, at the edges of each range', () => {
    for (const attrs of [
      { placement: 'flow', x: 0, y: 0, rotate: 0, z: 0 },
      { placement: 'free', x: -overhang, y: -maxY, rotate: -maxRotate, z: 0 },
      { placement: 'free', x: 1 + overhang, y: maxY, rotate: maxRotate, z: maxZ },
      { placement: 'free', x: 0.1234, y: 0.0001, rotate: 12.5, z: 7 },
    ]) {
      expect(problem(attrs)).toBeNull();
    }
  });

  it('rejects placement values of the wrong kind or out of range', () => {
    for (const attrs of [
      { placement: 'floating' },
      { placement: null },
      { x: -overhang - 0.001 },
      { x: 1 + overhang + 0.001 },
      { x: '0.5' },
      { x: Number.POSITIVE_INFINITY },
      { y: maxY + 0.01 },
      { y: -maxY - 0.01 },
      { rotate: maxRotate + 0.1 },
      { rotate: Number.NaN },
      { z: 1.5 },
      { z: -1 },
      { z: maxZ + 1 },
      { zIndex: 1 },
    ]) {
      expect(problem(attrs), JSON.stringify(attrs)).not.toBeNull();
    }
  });

  it('accepts whatever letterContent makes of out-of-range placement values', () => {
    const cleaned = letterContent(image({ placement: 'free', x: 3, y: -50, rotate: 90, z: 5000.4 }));
    expect(findBodyProblem(cleaned, new Set([HASH]))).toBeNull();
    const saved = letterSchema().nodeFromJSON(cleaned).toJSON() as JSONContent;
    expect(findBodyProblem(saved, new Set([HASH]))).toBeNull();
  });

  it('keeps a body without placement attributes exactly as it was', () => {
    const body = image({});
    expect(letterContent(body)).toEqual(body);
  });
});

const withSticker = (attrs: Record<string, unknown>): JSONContent => ({
  type: 'doc',
  content: [{ type: 'paragraph' }, { type: 'letterSticker', attrs }],
});
const STICKER = { sticker: 'stamp', width: 0.15, x: 0.5, y: 0, rotate: 0, z: 0 };
const stickerProblem = (attrs: Record<string, unknown>) => findBodyProblem(withSticker(attrs), new Set());

describe('stickers on the server', () => {
  it('accepts every sticker at the edges of each range', () => {
    for (const attrs of [
      STICKER,
      { ...STICKER, width: STICKER_LIMITS.width.min, x: -overhang, y: -maxY, rotate: -maxRotate, z: 0 },
      { ...STICKER, width: STICKER_LIMITS.width.max, x: 1 + overhang, y: maxY, rotate: maxRotate, z: maxZ },
    ]) {
      expect(stickerProblem(attrs), JSON.stringify(attrs)).toBeNull();
    }
  });

  it('rejects unknown stickers, missing attributes and values out of range', () => {
    const { sticker: _sticker, ...noId } = STICKER;
    for (const attrs of [
      { ...STICKER, sticker: 'unicorn' },
      { ...STICKER, sticker: 'toString' },
      noId,
      { ...STICKER, width: STICKER_LIMITS.width.min - 0.001 },
      { ...STICKER, width: STICKER_LIMITS.width.max + 0.001 },
      { ...STICKER, x: 1 + overhang + 0.001 },
      { ...STICKER, y: Number.NaN },
      { ...STICKER, rotate: maxRotate + 1 },
      { ...STICKER, z: 0.5 },
      { ...STICKER, z: null },
      { ...STICKER, hash: HASH },
      { ...STICKER, placement: 'free' },
    ]) {
      expect(stickerProblem(attrs), JSON.stringify(attrs)).not.toBeNull();
    }
  });

  it('rejects a sticker with content or text', () => {
    const body: JSONContent = {
      type: 'doc',
      content: [{ type: 'letterSticker', attrs: STICKER, content: [{ type: 'paragraph' }] }],
    };
    expect(findBodyProblem(body, new Set())).not.toBeNull();
  });

  it('accepts whatever letterContent makes of a stored sticker, and drops unknown ones', () => {
    const cleaned = letterContent(withSticker({ sticker: 'xo', width: 3, x: 9, y: -40, rotate: 400, z: -2 }));
    expect(findBodyProblem(cleaned, new Set())).toBeNull();
    const saved = letterSchema().nodeFromJSON(cleaned).toJSON() as JSONContent;
    expect(findBodyProblem(saved, new Set())).toBeNull();
    expect(letterContent(withSticker({ ...STICKER, sticker: 'unicorn' }))).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
  });

  it('accepts a sticker created with only an id, once the schema fills its defaults', () => {
    const saved = letterSchema().nodeFromJSON(withSticker({ sticker: 'heart' })).toJSON() as JSONContent;
    expect(findBodyProblem(saved, new Set())).toBeNull();
  });
});

describe('stickers on photos in a stored body', () => {
  const photo = (stickers: unknown): JSONContent => ({
    type: 'doc',
    content: [{ type: 'letterImage', attrs: { hash: HASH, alt: '', width: 0.5, stickers } }],
  });
  const star = { sticker: 'goldStar', x: 0.9, y: -0.1, width: 0.15, rotate: 6, z: 0 };

  it('accepts a photo with stickers at the edges of each range, and with none', () => {
    const { edge, width, rotate, z } = PHOTO_STICKER_LIMITS;
    expect(findBodyProblem(photo([]), new Set([HASH]))).toBeNull();
    expect(findBodyProblem(photo([star]), new Set([HASH]))).toBeNull();
    const edges = [
      { ...star, x: -edge, y: 1 + edge, width: width.min, rotate: -rotate, z: 0 },
      { ...star, x: 1 + edge, y: -edge, width: width.max, rotate, z },
    ];
    expect(findBodyProblem(photo(edges), new Set([HASH]))).toBeNull();
  });

  it('rejects stickers out of range, with missing or extra fields, unknown ids, or too many', () => {
    const bad: unknown[] = [
      { ...star, x: 1.6 },
      { ...star, y: -0.51 },
      { ...star, width: 0 },
      { ...star, width: 1.2 },
      { ...star, rotate: 90 },
      { ...star, z: 1.5 },
      { ...star, z: -1 },
      { ...star, x: Number.NaN },
      { ...star, x: '0.2' },
      { ...star, sticker: 'unicorn' },
      { ...star, host: 'elsewhere' },
      { sticker: 'goldStar', x: 0, y: 0, width: 0.2, rotate: 0 },
      null,
      [star],
    ];
    for (const item of bad) expect(findBodyProblem(photo([item]), new Set([HASH]))).not.toBeNull();
    expect(findBodyProblem(photo(star), new Set([HASH]))).not.toBeNull();
    expect(findBodyProblem(photo('[]'), new Set([HASH]))).not.toBeNull();
    const tooMany = Array.from({ length: PHOTO_STICKER_LIMITS.count + 1 }, () => star);
    expect(findBodyProblem(photo(tooMany), new Set([HASH]))).not.toBeNull();
  });

  it('accepts whatever letterContent makes of hostile photo stickers', () => {
    const hostile = photo([{ ...star, x: 99, y: -99, width: 50, rotate: 900, z: 1e9, extra: '<script>' }, { sticker: 'nope' }, 'x']);
    const cleaned = letterContent(hostile);
    expect(findBodyProblem(cleaned, new Set([HASH]))).toBeNull();
    expect(cleaned.content?.[0].attrs?.stickers).toHaveLength(1);
  });

  it('round-trips a photo and its stickers through copy and paste markup', () => {
    const schema = letterSchema();
    const node = schema.nodeFromJSON(photo([star]).content![0]);
    const spec = node.type.spec.toDOM?.(node) as [string, Record<string, string>];
    expect(JSON.parse(spec[1]['data-stickers'])).toEqual([star]);
  });

  it('accepts every built-in sticker id on a photo', () => {
    for (const sticker of STICKER_IDS) {
      expect(findBodyProblem(photo([{ ...star, sticker }]), new Set([HASH])), sticker).toBeNull();
    }
  });
});

describe('themes on the server', () => {
  it('accepts every built-in theme id', () => {
    for (const theme of THEME_IDS) {
      expect(findThemeProblem(theme), theme).toBeNull();
    }
    expect(findThemeProblem('unknown-theme')).not.toBeNull();
  });
});

describe('opening animation on the server', () => {
  it('accepts an omitted opening and every built-in opening id', () => {
    expect(findOpeningProblem(undefined)).toBeNull();
    for (const id of OPENING_IDS) {
      expect(findOpeningProblem(id), id).toBeNull();
    }
  });

  it('rejects unknown or malformed opening ids', () => {
    for (const bad of ['fireworks', 'Bloom', '', null, 42, { id: 'bloom' }]) {
      expect(findOpeningProblem(bad), JSON.stringify(bad)).not.toBeNull();
    }
  });
});

describe('replyTo on the server', () => {
  const valid = {
    remoteId: 'A'.repeat(22),
    from: 'Ana',
    title: 'Hello there',
    theme: 'grove',
  };

  it('accepts absent, null, valid reply references, and retired theme aliases', () => {
    expect(findReplyToProblem(undefined)).toBeNull();
    expect(findReplyToProblem(null)).toBeNull();
    expect(findReplyToProblem(valid)).toBeNull();
    expect(findReplyToProblem({ ...valid, from: '', title: '' })).toBeNull();
    expect(
      findReplyToProblem({
        ...valid,
        from: 'a'.repeat(REPLY_LIMITS.from),
        title: 'b'.repeat(REPLY_LIMITS.title),
      }),
    ).toBeNull();
    expect(findReplyToProblem({ ...valid, theme: 'night' })).toBeNull();
  });

  it('rejects malformed reply references, unknown keys, out-of-bounds strings, and unknown themes', () => {
    const { title: _omitTitle, ...missingTitle } = valid;
    const bad: unknown[] = [
      'string',
      123,
      [valid],
      {},
      missingTitle,
      { ...valid, extra: true },
      { ...valid, remoteId: 'short' },
      { ...valid, remoteId: 'A'.repeat(21) + '!' },
      { ...valid, remoteId: 'A'.repeat(23) },
      { ...valid, from: 7 },
      { ...valid, from: 'a'.repeat(REPLY_LIMITS.from + 1) },
      { ...valid, title: null },
      { ...valid, title: 'b'.repeat(REPLY_LIMITS.title + 1) },
      { ...valid, theme: 'neon' },
      { ...valid, theme: null },
    ];
    for (const item of bad) {
      expect(findReplyToProblem(item), JSON.stringify(item)).not.toBeNull();
    }
  });
});
