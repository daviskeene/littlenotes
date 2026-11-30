import { describe, expect, it } from 'vitest';
import { markdownToDoc } from './markdown';

const text = (value: string, marks?: { type: string; attrs?: Record<string, unknown> }[]) =>
  marks ? { type: 'text', text: value, marks } : { type: 'text', text: value };

function blocks(markdown: string) {
  return markdownToDoc(markdown).content ?? [];
}

describe('markdownToDoc blocks', () => {
  it('gives an empty note one blank paragraph', () => {
    expect(markdownToDoc('')).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
    expect(markdownToDoc('\n\n  \n')).toEqual({ type: 'doc', content: [{ type: 'paragraph' }] });
  });

  it('splits paragraphs on blank lines and keeps single newlines as hard breaks', () => {
    expect(blocks('one\ntwo\r\n\r\nthree')).toEqual([
      { type: 'paragraph', content: [text('one'), { type: 'hardBreak' }, text('two')] },
      { type: 'paragraph', content: [text('three')] },
    ]);
  });

  it('reads headings and shows levels past three as level three', () => {
    expect(blocks('# Hello\n## Two\n###### Six')).toEqual([
      { type: 'heading', attrs: { level: 1 }, content: [text('Hello')] },
      { type: 'heading', attrs: { level: 2 }, content: [text('Two')] },
      { type: 'heading', attrs: { level: 3 }, content: [text('Six')] },
    ]);
  });

  it('keeps a hash without a following space, and C#, as text', () => {
    expect(blocks('#hashtag')).toEqual([{ type: 'paragraph', content: [text('#hashtag')] }]);
    expect(blocks('# Learning C#')).toEqual([{ type: 'heading', attrs: { level: 1 }, content: [text('Learning C#')] }]);
  });

  it('reads quotes, including their own blocks', () => {
    expect(blocks('> first\n> second\n>\n> # inside')).toEqual([
      {
        type: 'blockquote',
        content: [
          { type: 'paragraph', content: [text('first'), { type: 'hardBreak' }, text('second')] },
          { type: 'heading', attrs: { level: 1 }, content: [text('inside')] },
        ],
      },
    ]);
  });

  it('gives an empty quote marker an empty paragraph', () => {
    expect(blocks('>')).toEqual([{ type: 'blockquote', content: [{ type: 'paragraph' }] }]);
  });

  it('reads bulleted lists with either marker and continuation lines', () => {
    expect(blocks('- one\n* two\n  more')).toEqual([
      {
        type: 'bulletList',
        content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [text('one')] }] },
          {
            type: 'listItem',
            content: [{ type: 'paragraph', content: [text('two'), { type: 'hardBreak' }, text('more')] }],
          },
        ],
      },
    ]);
  });

  it('reads numbered lists and keeps a start other than one', () => {
    expect(blocks('3. three\n4. four')).toEqual([
      {
        type: 'orderedList',
        attrs: { start: 3 },
        content: [
          { type: 'listItem', content: [{ type: 'paragraph', content: [text('three')] }] },
          { type: 'listItem', content: [{ type: 'paragraph', content: [text('four')] }] },
        ],
      },
    ]);
    expect(blocks('1. one')[0]).not.toHaveProperty('attrs');
  });

  it('ends a paragraph where a list or heading begins', () => {
    expect(blocks('intro\n- item\n# Title').map((block) => block.type)).toEqual(['paragraph', 'bulletList', 'heading']);
  });

  it('keeps markers without a following space as text', () => {
    expect(blocks('-dash\n1.5 apples\n---')).toEqual([
      {
        type: 'paragraph',
        content: [text('-dash'), { type: 'hardBreak' }, text('1.5 apples'), { type: 'hardBreak' }, text('---')],
      },
    ]);
  });
});

describe('markdownToDoc inline', () => {
  const inline = (markdown: string) => blocks(markdown)?.[0]?.content;

  it('reads bold and italic', () => {
    expect(inline('a **b** *c* d')).toEqual([
      text('a '),
      text('b', [{ type: 'bold' }]),
      text(' '),
      text('c', [{ type: 'italic' }]),
      text(' d'),
    ]);
  });

  it('nests italic inside bold and bold inside italic', () => {
    expect(inline('**a *b* c**')).toEqual([
      text('a ', [{ type: 'bold' }]),
      text('b', [{ type: 'bold' }, { type: 'italic' }]),
      text(' c', [{ type: 'bold' }]),
    ]);
    expect(inline('*a **b** c*')).toEqual([
      text('a ', [{ type: 'italic' }]),
      text('b', [{ type: 'italic' }, { type: 'bold' }]),
      text(' c', [{ type: 'italic' }]),
    ]);
  });

  it('leaves unmatched or spaced emphasis as text', () => {
    expect(inline('2 * 3 * 4')).toEqual([text('2 * 3 * 4')]);
    expect(inline('**open')).toEqual([text('**open')]);
    expect(inline('a*')).toEqual([text('a*')]);
    expect(inline('_under_')).toEqual([text('_under_')]);
  });

  it('reads links to http and https addresses', () => {
    expect(inline('see [the **site**](https://example.com/a?b=c) now')).toEqual([
      text('see '),
      text('the ', [{ type: 'link', attrs: { href: 'https://example.com/a?b=c' } }]),
      text('site', [{ type: 'link', attrs: { href: 'https://example.com/a?b=c' } }, { type: 'bold' }]),
      text(' now'),
    ]);
  });

  it('keeps links to other schemes, malformed links and nested links as text', () => {
    for (const source of [
      '[x](javascript:alert(1))',
      '[x](data:text/html,hi)',
      '[x](/relative)',
      '[x](https://exa mple.com)',
      '[x](https://example.com',
      '[](https://example.com)',
      '[a [b](https://example.com)](https://example.com)',
    ]) {
      const nodes = inline(source) ?? [];
      const linked = nodes.filter((node) => node.marks?.some((mark) => mark.type === 'link'));
      if (source.startsWith('[a [b]')) {
        // The outer brackets cannot form a link; only the well-formed inner one may.
        expect(linked.every((node) => node.text === 'b')).toBe(true);
      } else {
        expect(linked).toEqual([]);
        expect(nodes.map((node) => node.text).join('')).toBe(source);
      }
    }
  });

  it('never interprets raw HTML', () => {
    expect(inline('<img src=x onerror=alert(1)> <b>hi</b>')).toEqual([text('<img src=x onerror=alert(1)> <b>hi</b>')]);
  });

  it('does not let emphasis run across lines', () => {
    expect(inline('*one\ntwo*')).toEqual([text('*one'), { type: 'hardBreak' }, text('two*')]);
  });
});
