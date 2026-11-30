import type { JSONContent } from '@tiptap/core';

/**
 * Converts the Markdown of an old `/?text=` note into a Tiptap document.
 *
 * Only a small, unambiguous subset is recognised: paragraphs, line breaks,
 * `#` headings, `>` quotes, `-`/`*` and `1.` lists, `**bold**`, `*italic*`
 * and `[text](url)` links to http or https addresses. Everything else,
 * including raw HTML, stays literal text, so the output can only ever contain
 * the node and mark types named here.
 */

type Mark = NonNullable<JSONContent['marks']>[number];

const HEADING = /^(#{1,6})[ \t]+(.*?)\s*$/;
const QUOTE = /^ {0,3}>[ \t]?(.*)$/;
const BULLET = /^ {0,3}[-*][ \t]+(.*)$/;
const ORDERED = /^ {0,3}(\d{1,9})\.[ \t]+(.*)$/;
const SAFE_URL = /^https?:\/\/[^\s<>"'`]+$/i;

/** The editor offers three heading levels, so deeper ones are shown as the smallest. */
const MAX_HEADING_LEVEL = 3;
/** Quotes nested deeper than this keep their remaining `>` markers as text. */
const MAX_QUOTE_DEPTH = 4;

export function markdownToDoc(markdown: string): JSONContent {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n');
  const content = parseBlocks(lines, 0);
  return { type: 'doc', content: content.length > 0 ? content : [{ type: 'paragraph' }] };
}

function isBlank(line: string): boolean {
  return line.trim() === '';
}

/** True when `line` begins a block other than a paragraph, which ends any paragraph before it. */
function startsBlock(line: string, depth: number): boolean {
  return HEADING.test(line) || BULLET.test(line) || ORDERED.test(line) || (depth < MAX_QUOTE_DEPTH && QUOTE.test(line));
}

function parseBlocks(lines: string[], depth: number): JSONContent[] {
  const blocks: JSONContent[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) {
      i += 1;
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      const level = Math.min(heading[1].length, MAX_HEADING_LEVEL);
      const node: JSONContent = { type: 'heading', attrs: { level } };
      const inline = parseInline(heading[2], []);
      if (inline.length > 0) node.content = inline;
      blocks.push(node);
      i += 1;
      continue;
    }

    if (depth < MAX_QUOTE_DEPTH && QUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length) {
        const match = QUOTE.exec(lines[i]);
        if (!match) break;
        inner.push(match[1]);
        i += 1;
      }
      const content = parseBlocks(inner, depth + 1);
      blocks.push({ type: 'blockquote', content: content.length > 0 ? content : [{ type: 'paragraph' }] });
      continue;
    }

    const ordered = ORDERED.test(line);
    if (ordered || BULLET.test(line)) {
      const pattern = ordered ? ORDERED : BULLET;
      const items: string[][] = [];
      const start = ordered ? Number(ORDERED.exec(line)?.[1] ?? 1) : 1;
      while (i < lines.length) {
        const current = lines[i];
        const match = pattern.exec(current);
        if (match) {
          items.push([ordered ? match[2] : match[1]]);
          i += 1;
          continue;
        }
        // A non-blank line that starts no block of its own continues the item above it.
        if (!isBlank(current) && !startsBlock(current, depth)) {
          items[items.length - 1].push(current.trim());
          i += 1;
          continue;
        }
        break;
      }
      const list: JSONContent = {
        type: ordered ? 'orderedList' : 'bulletList',
        content: items.map((itemLines) => ({ type: 'listItem', content: [paragraph(itemLines)] })),
      };
      if (ordered && start !== 1) list.attrs = { start };
      blocks.push(list);
      continue;
    }

    const paragraphLines: string[] = [];
    while (i < lines.length && !isBlank(lines[i]) && (paragraphLines.length === 0 || !startsBlock(lines[i], depth))) {
      paragraphLines.push(lines[i]);
      i += 1;
    }
    blocks.push(paragraph(paragraphLines));
  }
  return blocks;
}

/** A paragraph whose source lines are kept apart by hard breaks, as they were in the old note. */
function paragraph(lines: string[]): JSONContent {
  const content: JSONContent[] = [];
  lines.forEach((line, index) => {
    if (index > 0) content.push({ type: 'hardBreak' });
    content.push(...parseInline(line, []));
  });
  const node: JSONContent = { type: 'paragraph' };
  if (content.length > 0) node.content = content;
  return node;
}

function withMark(marks: Mark[], mark: Mark): Mark[] {
  return marks.some((existing) => existing.type === mark.type) ? marks : [...marks, mark];
}

function sameMarks(a: Mark[] | undefined, b: Mark[] | undefined): boolean {
  return JSON.stringify(a ?? []) === JSON.stringify(b ?? []);
}

/** Appends a text node, merging it into the previous one when their marks match. */
function pushText(out: JSONContent[], text: string, marks: Mark[]): void {
  if (text === '') return;
  const last = out[out.length - 1];
  if (last && last.type === 'text' && sameMarks(last.marks, marks)) {
    last.text = `${last.text ?? ''}${text}`;
    return;
  }
  const node: JSONContent = { type: 'text', text };
  if (marks.length > 0) node.marks = marks;
  out.push(node);
}

/** Emphasis must hug its text: `* not italic *` stays literal, as in Markdown. */
function hugs(inner: string): boolean {
  return inner !== '' && !/^\s/.test(inner) && !/\s$/.test(inner);
}

/** Index of the `*` that closes an italic span opened just before `from`, skipping any `**` pairs. */
function findItalicClose(text: string, from: number): number {
  let j = from;
  while (j < text.length) {
    if (text.startsWith('**', j)) {
      j += 2;
      continue;
    }
    if (text[j] === '*') return j;
    j += 1;
  }
  return -1;
}

/** Parses `[label](url)` at `start`, or returns null when it is not a link to an http or https address. */
function parseLink(text: string, start: number): { label: string; href: string; end: number } | null {
  const labelEnd = text.indexOf('](', start + 1);
  if (labelEnd === -1) return null;
  const label = text.slice(start + 1, labelEnd);
  if (label === '' || label.includes('[') || label.includes(']')) return null;
  const urlEnd = text.indexOf(')', labelEnd + 2);
  if (urlEnd === -1) return null;
  const href = text.slice(labelEnd + 2, urlEnd).trim();
  if (!SAFE_URL.test(href)) return null;
  try {
    const url = new URL(href);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  } catch {
    return null;
  }
  return { label, href, end: urlEnd + 1 };
}

function parseInline(text: string, marks: Mark[]): JSONContent[] {
  const out: JSONContent[] = [];
  let literal = '';
  const flush = () => {
    pushText(out, literal, marks);
    literal = '';
  };

  let i = 0;
  while (i < text.length) {
    if (text.startsWith('**', i)) {
      const close = text.indexOf('**', i + 2);
      const inner = close === -1 ? '' : text.slice(i + 2, close);
      if (hugs(inner)) {
        flush();
        for (const node of parseInline(inner, withMark(marks, { type: 'bold' }))) appendNode(out, node);
        i = close + 2;
        continue;
      }
      literal += '**';
      i += 2;
      continue;
    }

    if (text[i] === '*') {
      const close = findItalicClose(text, i + 1);
      const inner = close === -1 ? '' : text.slice(i + 1, close);
      if (hugs(inner)) {
        flush();
        for (const node of parseInline(inner, withMark(marks, { type: 'italic' }))) appendNode(out, node);
        i = close + 1;
        continue;
      }
      literal += '*';
      i += 1;
      continue;
    }

    if (text[i] === '[' && !marks.some((mark) => mark.type === 'link')) {
      const link = parseLink(text, i);
      if (link) {
        flush();
        const linkMarks = withMark(marks, { type: 'link', attrs: { href: link.href } });
        for (const node of parseInline(link.label, linkMarks)) appendNode(out, node);
        i = link.end;
        continue;
      }
    }

    literal += text[i];
    i += 1;
  }
  flush();
  return out;
}

function appendNode(out: JSONContent[], node: JSONContent): void {
  if (node.type === 'text') pushText(out, node.text ?? '', node.marks ?? []);
  else out.push(node);
}
