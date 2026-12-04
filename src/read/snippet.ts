import type { JSONContent } from '@tiptap/core';
import type { LetterSnapshot } from '../core/model';
import { withAlpha } from '../theme/color';
import type { Theme } from '../theme/themes';
import type { ReaderState } from './readerState';

/**
 * Pure snippet-sharing logic: deciding whether a note can have snippets shared,
 * extracting selectable blocks from a Tiptap document, sanitizing text
 * selections, wrapping and clamping lines, and laying out the snippet card for
 * every theme and aspect ratio. Nothing here touches the DOM, so every rule is
 * tested directly in Node.
 */

export type SnippetFormat = 'card' | 'story' | 'wide';

export const SNIPPET_FORMAT_ORDER: readonly SnippetFormat[] = ['card', 'story', 'wide'];

export interface SnippetFormatSpec {
  id: SnippetFormat;
  /** Logical canvas width in CSS-like pixels (multiplied by `scale` on export). */
  width: number;
  /** Logical canvas height in CSS-like pixels. */
  height: number;
  /** Pixel ratio for crisp retina PNG exports. */
  scale: number;
  /** Outer margin around a card/sheet surface. */
  marginX: number;
  marginY: number;
  /** Inner padding inside a card/sheet surface. */
  padX: number;
  padY: number;
  /** Content margin when the theme sets text directly on the ground (`bare`). */
  bareMarginX: number;
  bareMarginY: number;
  /** Upper bound on excerpt lines before ellipsis clamping. */
  maxLines: number;
  /** Dynamic body font size range before theme scaling. */
  minBodySize: number;
  maxBodySize: number;
  /** Base title font size before theme scaling. */
  titleSize: number;
  /** Maximum lines allowed for the optional note title. */
  maxTitleLines: number;
  /** Height reserved for the Little Notes colophon at the bottom of the frame. */
  footerHeight: number;
  /** Minimum breathing room between the excerpt block and the colophon rule. */
  footerGap: number;
}

export const SNIPPET_FORMATS: Record<SnippetFormat, SnippetFormatSpec> = {
  card: {
    id: 'card',
    width: 540,
    height: 675,
    scale: 2,
    marginX: 36,
    marginY: 36,
    padX: 38,
    padY: 38,
    bareMarginX: 48,
    bareMarginY: 48,
    maxLines: 10,
    minBodySize: 17,
    maxBodySize: 30,
    titleSize: 28,
    maxTitleLines: 2,
    footerHeight: 36,
    footerGap: 24,
  },
  story: {
    id: 'story',
    width: 540,
    height: 960,
    scale: 2,
    marginX: 36,
    marginY: 76,
    padX: 38,
    padY: 48,
    bareMarginX: 48,
    bareMarginY: 88,
    maxLines: 13,
    minBodySize: 18,
    maxBodySize: 32,
    titleSize: 30,
    maxTitleLines: 2,
    footerHeight: 38,
    footerGap: 28,
  },
  wide: {
    id: 'wide',
    width: 640,
    height: 360,
    scale: 2,
    marginX: 28,
    marginY: 24,
    padX: 36,
    padY: 26,
    bareMarginX: 46,
    bareMarginY: 36,
    maxLines: 5,
    minBodySize: 15,
    maxBodySize: 25,
    titleSize: 22,
    maxTitleLines: 1,
    footerHeight: 28,
    footerGap: 16,
  },
};

/** Minimum non-whitespace characters required before the selection popover appears. */
export const MIN_SELECTION_CHARS = 2;

/** Maximum characters retained from a raw text selection before capping. */
export const MAX_SNIPPET_CHARS = 800;

/** Maximum combined characters for offering the "Full note" excerpt option. */
export const FULL_NOTE_MAX_CHARS = 520;

export type SnippetBlockKind = 'paragraph' | 'heading' | 'quote' | 'list';

export interface SnippetMarks {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
}

export interface SnippetRun {
  text: string;
  marks?: SnippetMarks;
}

export type SnippetStyledLine = SnippetRun[];

export interface SnippetSelection {
  text: string;
  runs: SnippetRun[];
  isQuote?: boolean;
}

export type SnippetActionKind = 'copy' | 'save' | 'share';

export interface SnippetActionPlan {
  primary: SnippetActionKind;
  secondary: readonly SnippetActionKind[];
}

/**
 * Chooses the primary export action and secondary icon buttons for the current
 * device and browser capabilities:
 * - Touch / mobile devices with Web Share: Share is primary, with Copy and Save beside it.
 * - Desktop (or browsers without Web Share): Copy is primary when clipboard image
 *   copy is supported, with Save (and Share when available) beside it; otherwise Save is primary.
 */
export function planSnippetActions(capabilities: {
  canCopy: boolean;
  canShare: boolean;
  prefersTouch: boolean;
}): SnippetActionPlan {
  const { canCopy, canShare, prefersTouch } = capabilities;
  if (prefersTouch && canShare) {
    return {
      primary: 'share',
      secondary: canCopy ? ['copy', 'save'] : ['save'],
    };
  }
  if (canCopy) {
    return {
      primary: 'copy',
      secondary: canShare ? ['save', 'share'] : ['save'],
    };
  }
  return {
    primary: 'save',
    secondary: canShare ? ['share'] : [],
  };
}

export interface SnippetBlock {
  id: string;
  kind: SnippetBlockKind;
  text: string;
}

export interface ShareabilityInput {
  allowSnippetShare: boolean;
  open: boolean;
  invitation: 'link' | 'still';
  snapshot: Pick<LetterSnapshot, 'title' | 'body'> | null;
}

function normalizeMarks(marks?: SnippetMarks): SnippetMarks | undefined {
  if (!marks) return undefined;
  const out: SnippetMarks = {};
  if (marks.bold) out.bold = true;
  if (marks.italic) out.italic = true;
  if (marks.underline) out.underline = true;
  if (marks.strike) out.strike = true;
  return out.bold || out.italic || out.underline || out.strike ? out : undefined;
}

export function sameMarks(a?: SnippetMarks, b?: SnippetMarks): boolean {
  return Boolean(a?.bold) === Boolean(b?.bold) &&
    Boolean(a?.italic) === Boolean(b?.italic) &&
    Boolean(a?.underline) === Boolean(b?.underline) &&
    Boolean(a?.strike) === Boolean(b?.strike);
}

/** Merges adjacent runs that share identical inline marks and drops empty runs. */
function compactRuns(runs: readonly SnippetRun[]): SnippetRun[] {
  const out: SnippetRun[] = [];
  for (const run of runs) {
    if (!run.text) continue;
    const marks = normalizeMarks(run.marks);
    const prev = out[out.length - 1];
    if (prev && sameMarks(prev.marks, marks)) {
      prev.text += run.text;
    } else {
      out.push(marks ? { text: run.text, marks } : { text: run.text });
    }
  }
  return out;
}

/** Joins styled runs into their plain string value. */
export function plainTextOfRuns(runs: readonly SnippetRun[]): string {
  let text = '';
  for (const run of runs) text += run.text;
  return text;
}

/**
 * Cleans up styled inline runs highlighted by a reader: normalises line
 * endings, strips control characters, collapses repeated spaces across run
 * boundaries, keeps at most one blank line between paragraphs, and caps
 * excessive length cleanly at a word boundary while preserving inline marks.
 */
export function sanitizeSelectionRuns(runs: readonly SnippetRun[]): SnippetRun[] {
  const rawLines: SnippetRun[][] = [[]];
  for (const run of runs) {
    if (!run.text) continue;
    const marks = normalizeMarks(run.marks);
    const cleaned = run.text
      .replace(/\r\n?/g, '\n')
      .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
    const parts = cleaned.split('\n');
    for (let i = 0; i < parts.length; i += 1) {
      if (i > 0) rawLines.push([]);
      const part = parts[i];
      if (part) {
        rawLines[rawLines.length - 1].push(marks ? { text: part, marks } : { text: part });
      }
    }
  }

  const normalizedLines: SnippetRun[][] = [];
  let blankRun = 0;

  for (const lineRuns of rawLines) {
    const collapsed: SnippetRun[] = [];
    let prevSpace = true; // Trim leading whitespace automatically.
    for (const run of lineRuns) {
      let text = run.text.replace(/[ \t]+/g, ' ');
      if (prevSpace && text.startsWith(' ')) text = text.slice(1);
      if (!text) continue;
      prevSpace = text.endsWith(' ');
      collapsed.push(run.marks ? { text, marks: run.marks } : { text });
    }
    // Trim trailing whitespace across the end of the line.
    while (collapsed.length > 0) {
      const last = collapsed[collapsed.length - 1];
      const trimmed = last.text.replace(/ +$/, '');
      if (trimmed) {
        last.text = trimmed;
        break;
      }
      collapsed.pop();
    }

    // Keep boundary spaces between runs unmarked unless both adjacent runs share the same mark.
    const unpadded: SnippetRun[] = [];
    for (let i = 0; i < collapsed.length; i += 1) {
      const run = collapsed[i];
      if (!run.marks || i === collapsed.length - 1 || !run.text.endsWith(' ')) {
        unpadded.push(run);
        continue;
      }
      const next = collapsed[i + 1];
      if (sameMarks(run.marks, next.marks)) {
        unpadded.push(run);
        continue;
      }
      const trimmed = run.text.slice(0, -1);
      if (trimmed) unpadded.push({ text: trimmed, marks: run.marks });
      unpadded.push({ text: ' ' });
    }

    const compacted = compactRuns(unpadded);
    if (compacted.length === 0) {
      if (normalizedLines.length === 0) continue;
      blankRun += 1;
      if (blankRun === 1) normalizedLines.push([]);
    } else {
      blankRun = 0;
      normalizedLines.push(compacted);
    }
  }

  while (normalizedLines.length > 0 && normalizedLines[normalizedLines.length - 1].length === 0) {
    normalizedLines.pop();
  }

  const flat: SnippetRun[] = [];
  for (let i = 0; i < normalizedLines.length; i += 1) {
    if (i > 0) flat.push({ text: '\n' });
    flat.push(...normalizedLines[i]);
  }
  const joined = plainTextOfRuns(flat);
  if (joined.length <= MAX_SNIPPET_CHARS) return compactRuns(flat);

  const slice = joined.slice(0, MAX_SNIPPET_CHARS);
  const lastSpace = Math.max(slice.lastIndexOf(' '), slice.lastIndexOf('\n'));
  const rawCut = lastSpace > MAX_SNIPPET_CHARS * 0.6 ? slice.slice(0, lastSpace) : slice;
  const targetLen = rawCut.replace(/[\s,;:]+$/, '').length;

  const capped: SnippetRun[] = [];
  let remaining = targetLen;
  for (const run of flat) {
    if (remaining <= 0) break;
    if (run.text.length <= remaining) {
      capped.push(run.marks ? { text: run.text, marks: run.marks } : { text: run.text });
      remaining -= run.text.length;
    } else {
      const part = run.text.slice(0, remaining);
      capped.push(run.marks ? { text: part, marks: run.marks } : { text: part });
      remaining = 0;
    }
  }
  capped.push({ text: '…' });
  return compactRuns(capped);
}

/**
 * Cleans up text highlighted by a reader or extracted from a note: normalises
 * line endings, strips control characters, collapses repeated spaces on each
 * line, keeps at most one blank line between paragraphs, and caps excessive
 * length cleanly at a word boundary.
 */
export function sanitizeSelectionText(raw: string): string {
  const cleaned = raw
    .replace(/\r\n?/g, '\n')
    // Strip ASCII control chars except newline and tab.
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');

  const lines = cleaned.split('\n').map((line) => line.replace(/[ \t]+/g, ' ').trim());

  const out: string[] = [];
  let blankRun = 0;
  for (const line of lines) {
    if (line === '') {
      if (out.length === 0) continue;
      blankRun += 1;
      if (blankRun === 1) out.push('');
    } else {
      blankRun = 0;
      out.push(line);
    }
  }
  while (out.length > 0 && out[out.length - 1] === '') out.pop();

  const joined = out.join('\n');
  if (joined.length <= MAX_SNIPPET_CHARS) return joined;

  const slice = joined.slice(0, MAX_SNIPPET_CHARS);
  const lastSpace = Math.max(slice.lastIndexOf(' '), slice.lastIndexOf('\n'));
  const cut = lastSpace > MAX_SNIPPET_CHARS * 0.6 ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[\s,;:]+$/, '')}…`;
}

/** True when a highlighted selection has enough visible text to offer sharing. */
export function isShareableSelection(raw: string): boolean {
  const sanitized = sanitizeSelectionText(raw);
  return sanitized.replace(/\s+/g, '').length >= MIN_SELECTION_CHARS;
}

/** Collects inline text from a Tiptap block node, turning hardBreaks into newlines. */
function collectInlineText(node: JSONContent): string {
  if (node.type === 'text') return typeof node.text === 'string' ? node.text : '';
  if (node.type === 'hardBreak') return '\n';
  if (!Array.isArray(node.content)) return '';
  return node.content.map(collectInlineText).join('');
}

/** Collects text from a container of block nodes (such as a blockquote or listItem). */
function collectBlockChildren(node: JSONContent, separator: string): string {
  if (!Array.isArray(node.content)) return '';
  const parts: string[] = [];
  for (const child of node.content) {
    if (child.type === 'paragraph' || child.type === 'heading') {
      const text = sanitizeSelectionText(collectInlineText(child));
      if (text) parts.push(text);
    } else if (child.type === 'blockquote') {
      const text = collectBlockChildren(child, '\n\n');
      if (text) parts.push(text);
    } else if (child.type === 'bulletList' || child.type === 'orderedList') {
      const text = collectListText(child);
      if (text) parts.push(text);
    }
  }
  return parts.join(separator);
}

function collectListText(node: JSONContent): string {
  if (!Array.isArray(node.content)) return '';
  const ordered = node.type === 'orderedList';
  const startAttr = typeof node.attrs?.start === 'number' && Number.isFinite(node.attrs.start) ? node.attrs.start : 1;
  const items: string[] = [];
  let index = 0;
  for (const child of node.content) {
    if (child.type !== 'listItem') continue;
    const text = collectBlockChildren(child, ' ');
    if (!text) continue;
    const prefix = ordered ? `${startAttr + index}. ` : '• ';
    items.push(`${prefix}${text}`);
    index += 1;
  }
  return items.join('\n');
}

/**
 * Extracts readable text blocks from a note's Tiptap document so a reader who
 * opens the snippet dialog without highlighting text can choose any paragraph,
 * heading, quote, or list as their excerpt. Non-text blocks (photos, stickers,
 * embeds, rules) and empty paragraphs are skipped.
 */
export function extractSnippetBlocks(body: JSONContent): SnippetBlock[] {
  if (!body || !Array.isArray(body.content)) return [];
  const blocks: SnippetBlock[] = [];

  for (const node of body.content) {
    let kind: SnippetBlockKind | null = null;
    let raw = '';

    if (node.type === 'paragraph') {
      kind = 'paragraph';
      raw = collectInlineText(node);
    } else if (node.type === 'heading') {
      kind = 'heading';
      raw = collectInlineText(node);
    } else if (node.type === 'blockquote') {
      kind = 'quote';
      raw = collectBlockChildren(node, '\n\n');
    } else if (node.type === 'bulletList' || node.type === 'orderedList') {
      kind = 'list';
      raw = collectListText(node);
    }

    if (!kind) continue;
    const text = sanitizeSelectionText(raw);
    if (!text) continue;

    blocks.push({ id: `block-${blocks.length}`, kind, text });
  }

  return blocks;
}

/** Combines every extracted block into one multi-paragraph excerpt. */
export function combineSnippetBlocks(blocks: readonly SnippetBlock[]): string {
  return sanitizeSelectionText(blocks.map((block) => block.text).join('\n\n'));
}

/** True when a note contains at least one text block or a non-empty title to turn into a snippet. */
export function hasShareableText(snapshot: Pick<LetterSnapshot, 'title' | 'body'>): boolean {
  return extractSnippetBlocks(snapshot.body).length > 0 || sanitizeSelectionText(snapshot.title).length > 0;
}

/**
 * Strict gate for snippet sharing in `NoteStage`. Passcode notes, closed or
 * sealed notes, writer previews (`invitation: 'still'`), and notes with no
 * text are never shareable.
 */
export function canShareSnippet(input: ShareabilityInput): boolean {
  if (!input.allowSnippetShare || !input.open || input.invitation !== 'link' || !input.snapshot) {
    return false;
  }
  return hasShareableText(input.snapshot);
}

/**
 * Reader-state gate used by `ReadView`: strictly requires an open `link` note.
 * Passcode-protected notes (`visibility: 'passcode'`, whether sealed or
 * unlocked) always return false.
 */
export function canShareFromReaderState(state: ReaderState, invitation: 'link' | 'still' = 'link'): boolean {
  if (state.status !== 'open' || state.visibility !== 'link') return false;
  return canShareSnippet({
    allowSnippetShare: true,
    open: true,
    invitation,
    snapshot: state.snapshot,
  });
}

/** Breaks a single word wider than `maxWidth` along Unicode code points so text never overflows. */
function breakLongWord(word: string, maxWidth: number, measure: (text: string) => number): string[] {
  const chars = Array.from(word);
  if (chars.length <= 1) return [word];
  const parts: string[] = [];
  let current = '';
  for (const ch of chars) {
    const next = current + ch;
    if (current && measure(next) > maxWidth) {
      parts.push(current);
      current = ch;
    } else {
      current = next;
    }
  }
  if (current) parts.push(current);
  return parts;
}

/**
 * Wraps `text` into lines that each fit within `maxWidth` according to
 * `measure`. Preserves explicit line breaks and emits `""` for paragraph gaps.
 */
export function wrapText(text: string, maxWidth: number, measure: (text: string) => number): string[] {
  if (!text) return [];
  const safeMax = Math.max(1, maxWidth);
  const paragraphs = text.split('\n');
  const lines: string[] = [];

  for (const paragraph of paragraphs) {
    if (paragraph.trim() === '') {
      if (lines.length > 0 && lines[lines.length - 1] !== '') lines.push('');
      continue;
    }

    const words = paragraph.split(' ').filter(Boolean);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (measure(candidate) <= safeMax) {
        current = candidate;
      } else if (!current) {
        const broken = breakLongWord(word, safeMax, measure);
        lines.push(...broken.slice(0, -1));
        current = broken[broken.length - 1] ?? '';
      } else {
        lines.push(current);
        if (measure(word) <= safeMax) {
          current = word;
        } else {
          const broken = breakLongWord(word, safeMax, measure);
          lines.push(...broken.slice(0, -1));
          current = broken[broken.length - 1] ?? '';
        }
      }
    }
    if (current) lines.push(current);
  }

  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines;
}

/** Appends `…` to `line`, trimming trailing punctuation/characters until it fits within `maxWidth`. */
function fitWithEllipsis(line: string, maxWidth: number, measure: (text: string) => number): string {
  const base = line.replace(/[\s,;:…]+$/, '');
  const chars = Array.from(base);
  while (chars.length > 0) {
    const candidate = `${chars.join('').replace(/[\s,;:]+$/, '')}…`;
    if (measure(candidate) <= maxWidth) return candidate;
    chars.pop();
  }
  return '…';
}

/**
 * Clamps wrapped `lines` to at most `maxLines` visible lines, adding a graceful
 * ellipsis to the last surviving line when text was cut.
 */
export function clampLines(
  lines: readonly string[],
  maxLines: number,
  maxWidth: number,
  measure: (text: string) => number,
): { lines: string[]; truncated: boolean } {
  const trimmed = [...lines];
  while (trimmed.length > 0 && trimmed[trimmed.length - 1] === '') trimmed.pop();
  const limit = Math.max(1, maxLines);

  if (trimmed.length <= limit) {
    return { lines: trimmed, truncated: false };
  }

  const kept = trimmed.slice(0, limit);
  while (kept.length > 1 && kept[kept.length - 1] === '') kept.pop();

  const lastIndex = kept.length - 1;
  kept[lastIndex] = fitWithEllipsis(kept[lastIndex] ?? '', maxWidth, measure);
  return { lines: kept, truncated: true };
}

type StyledMeasure = (text: string, marks?: SnippetMarks) => number;

function measureStyledRuns(runs: readonly SnippetRun[], measure: StyledMeasure): number {
  let width = 0;
  for (const run of runs) {
    if (run.text) width += measure(run.text, run.marks);
  }
  return width;
}

/** Breaks a single styled word wider than `maxWidth` along Unicode code points without losing marks. */
function breakLongStyledWord(word: readonly SnippetRun[], maxWidth: number, measure: StyledMeasure): SnippetStyledLine[] {
  const atoms: { ch: string; marks?: SnippetMarks }[] = [];
  for (const run of word) {
    for (const ch of Array.from(run.text)) {
      atoms.push({ ch, marks: run.marks });
    }
  }
  if (atoms.length <= 1) return [compactRuns(word)];

  const parts: SnippetStyledLine[] = [];
  let current: SnippetRun[] = [];
  let currentWidth = 0;

  for (const atom of atoms) {
    const chWidth = measure(atom.ch, atom.marks);
    if (current.length > 0 && currentWidth + chWidth > maxWidth) {
      parts.push(compactRuns(current));
      current = [atom.marks ? { text: atom.ch, marks: atom.marks } : { text: atom.ch }];
      currentWidth = chWidth;
    } else {
      current.push(atom.marks ? { text: atom.ch, marks: atom.marks } : { text: atom.ch });
      currentWidth += chWidth;
    }
  }
  if (current.length > 0) parts.push(compactRuns(current));
  return parts;
}

/**
 * Wraps styled `runs` into lines that each fit within `maxWidth` according to
 * `measure`. Preserves explicit line breaks, emits `[]` for paragraph gaps,
 * and keeps inline marks intact across word and mid-word boundaries.
 */
export function wrapStyledRuns(
  runs: readonly SnippetRun[],
  maxWidth: number,
  measure: StyledMeasure,
): SnippetStyledLine[] {
  if (runs.length === 0) return [];
  const safeMax = Math.max(1, maxWidth);

  const paragraphs: SnippetRun[][] = [[]];
  for (const run of runs) {
    if (!run.text) continue;
    const parts = run.text.split('\n');
    for (let i = 0; i < parts.length; i += 1) {
      if (i > 0) paragraphs.push([]);
      if (parts[i]) {
        paragraphs[paragraphs.length - 1].push(run.marks ? { text: parts[i], marks: run.marks } : { text: parts[i] });
      }
    }
  }

  const lines: SnippetStyledLine[] = [];

  for (const paraRuns of paragraphs) {
    if (plainTextOfRuns(paraRuns).trim() === '') {
      if (lines.length > 0 && lines[lines.length - 1].length > 0) lines.push([]);
      continue;
    }

    type Token = { kind: 'space'; marks?: SnippetMarks } | { kind: 'word'; runs: SnippetRun[] };
    const tokens: Token[] = [];
    let activeWord: SnippetRun[] = [];

    const flushWord = () => {
      if (activeWord.length > 0) {
        tokens.push({ kind: 'word', runs: compactRuns(activeWord) });
        activeWord = [];
      }
    };

    for (const run of paraRuns) {
      const pieces = run.text.split(/( +)/);
      for (const piece of pieces) {
        if (!piece) continue;
        if (/^ +$/.test(piece)) {
          flushWord();
          const prev = tokens[tokens.length - 1];
          if (!prev || prev.kind !== 'space') {
            tokens.push({ kind: 'space', marks: run.marks });
          }
        } else {
          activeWord.push(run.marks ? { text: piece, marks: run.marks } : { text: piece });
        }
      }
    }
    flushWord();

    let currentRuns: SnippetRun[] = [];
    let currentWidth = 0;
    let pendingSpace: SnippetRun | null = null;

    for (const token of tokens) {
      if (token.kind === 'space') {
        if (currentRuns.length > 0) {
          pendingSpace = token.marks ? { text: ' ', marks: token.marks } : { text: ' ' };
        }
        continue;
      }

      const wordWidth = measureStyledRuns(token.runs, measure);
      const spaceWidth = pendingSpace ? measure(pendingSpace.text, pendingSpace.marks) : 0;

      if (currentRuns.length > 0 && currentWidth + spaceWidth + wordWidth <= safeMax) {
        if (pendingSpace) currentRuns.push(pendingSpace);
        currentRuns.push(...token.runs);
        currentWidth += spaceWidth + wordWidth;
        pendingSpace = null;
      } else if (currentRuns.length === 0) {
        if (wordWidth <= safeMax) {
          currentRuns = [...token.runs];
          currentWidth = wordWidth;
        } else {
          const broken = breakLongStyledWord(token.runs, safeMax, measure);
          lines.push(...broken.slice(0, -1));
          const tail = broken[broken.length - 1] ?? [];
          currentRuns = [...tail];
          currentWidth = measureStyledRuns(tail, measure);
        }
        pendingSpace = null;
      } else {
        lines.push(compactRuns(currentRuns));
        pendingSpace = null;
        if (wordWidth <= safeMax) {
          currentRuns = [...token.runs];
          currentWidth = wordWidth;
        } else {
          const broken = breakLongStyledWord(token.runs, safeMax, measure);
          lines.push(...broken.slice(0, -1));
          const tail = broken[broken.length - 1] ?? [];
          currentRuns = [...tail];
          currentWidth = measureStyledRuns(tail, measure);
        }
      }
    }
    if (currentRuns.length > 0) lines.push(compactRuns(currentRuns));
  }

  while (lines.length > 0 && lines[lines.length - 1].length === 0) lines.pop();
  return lines;
}

/** Appends a plain `…` to a styled line, trimming trailing punctuation/characters until it fits within `maxWidth`. */
function fitStyledWithEllipsis(
  line: SnippetStyledLine,
  maxWidth: number,
  measure: StyledMeasure,
): SnippetStyledLine {
  const atoms: { ch: string; marks?: SnippetMarks }[] = [];
  for (const run of line) {
    for (const ch of Array.from(run.text)) {
      atoms.push({ ch, marks: run.marks });
    }
  }
  const trimTrailing = () => {
    while (atoms.length > 0 && /[\s,;:…]/.test(atoms[atoms.length - 1].ch)) {
      atoms.pop();
    }
  };
  trimTrailing();

  const ellipsisWidth = measure('…');
  while (atoms.length > 0) {
    trimTrailing();
    const candidateRuns = compactRuns(atoms.map((a) => (a.marks ? { text: a.ch, marks: a.marks } : { text: a.ch })));
    if (measureStyledRuns(candidateRuns, measure) + ellipsisWidth <= maxWidth) {
      return compactRuns([...candidateRuns, { text: '…' }]);
    }
    atoms.pop();
  }
  return [{ text: '…' }];
}

/**
 * Clamps wrapped styled `lines` to at most `maxLines` visible lines, adding a
 * graceful ellipsis to the last surviving line when text was cut.
 */
export function clampStyledLines(
  lines: readonly SnippetStyledLine[],
  maxLines: number,
  maxWidth: number,
  measure: StyledMeasure,
): { lines: SnippetStyledLine[]; truncated: boolean } {
  const trimmed = lines.map((line) => [...line]);
  while (trimmed.length > 0 && trimmed[trimmed.length - 1].length === 0) trimmed.pop();
  const limit = Math.max(1, maxLines);

  if (trimmed.length <= limit) {
    return { lines: trimmed, truncated: false };
  }

  const kept = trimmed.slice(0, limit);
  while (kept.length > 1 && kept[kept.length - 1].length === 0) kept.pop();

  const lastIndex = kept.length - 1;
  kept[lastIndex] = fitStyledWithEllipsis(kept[lastIndex] ?? [], maxWidth, measure);
  return { lines: kept, truncated: true };
}

/** Computes the vertical height of wrapped lines, giving empty paragraph-break entries a half-line gap. */
export function measureWrappedHeight(lines: readonly string[], lineHeight: number): number {
  if (lines.length === 0) return 0;
  const gap = Math.round(lineHeight * 0.45);
  let total = 0;
  for (const line of lines) {
    total += line === '' ? gap : lineHeight;
  }
  return total;
}

/**
 * Picks a starting body font size based on excerpt length, card format, and
 * the theme's own body scale (so a compact monospace face like Liner's IBM
 * Plex Mono stays proportionate to the theme).
 */
export function chooseBodyFontSize(text: string, format: SnippetFormat, themeBodySize: number): number {
  const spec = SNIPPET_FORMATS[format];
  const length = text.trim().length;
  // Short punchy quotes scale up toward maxBodySize; longer passages ease down to minBodySize.
  const t = Math.min(1, Math.max(0, (length - 50) / 280));
  const raw = spec.maxBodySize - t * (spec.maxBodySize - spec.minBodySize);
  const themeRatio = Math.min(1.06, Math.max(0.84, themeBodySize / 18));
  return Math.round(Math.max(spec.minBodySize * themeRatio, raw * themeRatio));
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface TextBlockLayout {
  lines: string[];
  fontSize: number;
  lineHeight: number;
  x: number;
  y: number;
  height: number;
  truncated: boolean;
}

export interface BodyTextBlockLayout extends TextBlockLayout {
  /** Styled inline runs per wrapped line (empty array for a paragraph gap). */
  styledLines: SnippetStyledLine[];
}

export interface SnippetLayout {
  format: SnippetFormat;
  width: number;
  height: number;
  scale: number;
  surfaceRect: Rect | null;
  surfaceRadius: number;
  contentRect: Rect;
  accentBar: Rect;
  title: TextBlockLayout | null;
  body: BodyTextBlockLayout;
  quoteBar: Rect | null;
  from: { text: string; fontSize: number; lineHeight: number; x: number; y: number } | null;
  footer: {
    ruleY: number;
    baselineY: number;
    x: number;
    width: number;
    wordmarkSize: number;
    hostSize: number;
    ruleColor: string;
    wordmarkColor: string;
    hostColor: string;
  };
}

export interface SnippetLayoutInput {
  theme: Theme;
  format: SnippetFormat;
  excerpt: string;
  /** Optional styled runs for the excerpt (preserves bold, italic, underline, and strikethrough). */
  excerptRuns?: readonly SnippetRun[];
  title: string;
  from: string;
  includeTitle: boolean;
  includeFrom: boolean;
  isQuote?: boolean;
  measureTitle: (text: string, fontSize: number) => number;
  measureBody: (text: string, fontSize: number, marks?: SnippetMarks) => number;
}

/**
 * Computes exact, non-overlapping geometry for a snippet card across all
 * themes and aspect ratios. Scales the body size down before truncating so as
 * much of the reader's chosen excerpt fits cleanly as possible.
 */
export function computeSnippetLayout(input: SnippetLayoutInput): SnippetLayout {
  const { theme, format, measureTitle, measureBody } = input;
  const spec = SNIPPET_FORMATS[format];
  const isBare = theme.surface.kind === 'bare';

  const surfaceRect: Rect | null = isBare
    ? null
    : {
        x: spec.marginX,
        y: spec.marginY,
        width: spec.width - 2 * spec.marginX,
        height: spec.height - 2 * spec.marginY,
      };
  const surfaceRadius = theme.surface.kind === 'card' ? Math.max(3, Math.round(theme.surface.radius * 1.5)) : 0;

  const contentX = surfaceRect ? surfaceRect.x + spec.padX : spec.bareMarginX;
  const contentY = surfaceRect ? surfaceRect.y + spec.padY : spec.bareMarginY;
  const contentWidth = surfaceRect ? surfaceRect.width - 2 * spec.padX : spec.width - 2 * spec.bareMarginX;
  const contentHeight = surfaceRect ? surfaceRect.height - 2 * spec.padY : spec.height - 2 * spec.bareMarginY;
  const contentRect: Rect = { x: contentX, y: contentY, width: contentWidth, height: contentHeight };

  const footerRuleY = contentY + contentHeight - spec.footerHeight;
  const availableHeight = Math.max(60, footerRuleY - spec.footerGap - contentY);

  const cleanRuns = input.excerptRuns ? sanitizeSelectionRuns(input.excerptRuns) : [];
  const cleanExcerpt = cleanRuns.length > 0 ? plainTextOfRuns(cleanRuns) : sanitizeSelectionText(input.excerpt);
  const cleanTitle = sanitizeSelectionText(input.title);
  const cleanFrom = sanitizeSelectionText(input.from);

  // If the excerpt is empty (title-only note), promote the title into the main excerpt so nothing duplicates.
  const mainRuns: SnippetRun[] =
    cleanRuns.length > 0 ? cleanRuns : cleanExcerpt ? [{ text: cleanExcerpt }] : cleanTitle ? [{ text: cleanTitle }] : [];
  const mainText = plainTextOfRuns(mainRuns);
  const showTitle = Boolean(input.includeTitle && cleanTitle && cleanTitle !== mainText);
  const showFrom = Boolean(input.includeFrom && cleanFrom);

  const accentBarHeight = format === 'wide' ? 3 : 3.5;
  const accentBarWidth = format === 'wide' ? 28 : 34;
  const accentGap = format === 'wide' ? 14 : 18;

  // Optional title block.
  let titleBlock: Omit<TextBlockLayout, 'y'> | null = null;
  let titleGap = 0;
  if (showTitle) {
    const titleScale = Math.min(1.12, Math.max(0.88, theme.title.size / 54));
    const titleFontSize = Math.round(spec.titleSize * titleScale);
    const titleLineHeight = Math.round(titleFontSize * Math.max(1.06, theme.title.leading));
    const wrappedTitle = wrapText(cleanTitle, contentWidth, (s) => measureTitle(s, titleFontSize));
    const clampedTitle = clampLines(wrappedTitle, spec.maxTitleLines, contentWidth, (s) => measureTitle(s, titleFontSize));
    titleBlock = {
      lines: clampedTitle.lines,
      fontSize: titleFontSize,
      lineHeight: titleLineHeight,
      x: contentX,
      height: measureWrappedHeight(clampedTitle.lines, titleLineHeight),
      truncated: clampedTitle.truncated,
    };
    titleGap = format === 'wide' ? 10 : 14;
  }

  // Optional sender attribution block (`— Name`).
  let fromBlock: { text: string; fontSize: number; lineHeight: number } | null = null;
  let fromGap = 0;
  if (showFrom) {
    const fromFontSize = format === 'wide' ? 16 : 19;
    const fromLineHeight = Math.round(fromFontSize * 1.25);
    const rawFrom = `— ${cleanFrom}`;
    const fitted =
      measureTitle(rawFrom, fromFontSize) <= contentWidth
        ? rawFrom
        : fitWithEllipsis(rawFrom, contentWidth, (s) => measureTitle(s, fromFontSize));
    fromBlock = { text: fitted, fontSize: fromFontSize, lineHeight: fromLineHeight };
    fromGap = format === 'wide' ? 14 : 20;
  }

  const fixedHeight =
    accentBarHeight +
    accentGap +
    (titleBlock ? titleBlock.height + titleGap : 0) +
    (fromBlock ? fromGap + fromBlock.lineHeight : 0);
  const maxBodyHeight = Math.max(24, availableHeight - fixedHeight);

  const quoteInset = input.isQuote ? (format === 'wide' ? 16 : 20) : 0;
  const bodyX = contentX + quoteInset;
  const bodyMaxWidth = Math.max(60, contentWidth - quoteInset);

  const themeRatio = Math.min(1.06, Math.max(0.84, theme.body.size / 18));
  const minFontSize = Math.max(13, Math.round(spec.minBodySize * themeRatio));
  const startFontSize = Math.max(minFontSize, chooseBodyFontSize(mainText, format, theme.body.size));

  // Step the body font size down until the full excerpt fits both maxLines and vertical space,
  // stopping at `minFontSize` where we clamp gracefully with an ellipsis.
  let chosenFontSize = startFontSize;
  let chosenStyledLines: SnippetStyledLine[] = [];
  let chosenLineHeight = Math.round(chosenFontSize * theme.body.leading);
  let chosenTruncated = false;

  for (let size = startFontSize; size >= minFontSize; size -= 1) {
    const leading = Math.min(1.58, Math.max(1.36, theme.body.leading * (size >= 24 ? 0.88 : 0.94)));
    const lineHeight = Math.round(size * leading);
    const measureAtSize: StyledMeasure = (s, marks) => measureBody(s, size, marks);
    const wrapped = wrapStyledRuns(mainRuns, bodyMaxWidth, measureAtSize);
    const wrappedPlain = wrapped.map(plainTextOfRuns);
    const wrappedHeight = measureWrappedHeight(wrappedPlain, lineHeight);
    if (wrapped.length <= spec.maxLines && wrappedHeight <= maxBodyHeight) {
      chosenFontSize = size;
      chosenLineHeight = lineHeight;
      chosenStyledLines = wrapped;
      chosenTruncated = false;
      break;
    }
    if (size === minFontSize) {
      chosenFontSize = size;
      chosenLineHeight = lineHeight;
      // Fit as many lines as both maxLines and maxBodyHeight allow.
      let lineLimit = Math.min(spec.maxLines, Math.max(1, Math.floor(maxBodyHeight / lineHeight)));
      let clamped = clampStyledLines(wrapped, lineLimit, bodyMaxWidth, measureAtSize);
      while (lineLimit > 1 && measureWrappedHeight(clamped.lines.map(plainTextOfRuns), lineHeight) > maxBodyHeight) {
        lineLimit -= 1;
        clamped = clampStyledLines(wrapped, lineLimit, bodyMaxWidth, measureAtSize);
      }
      chosenStyledLines = clamped.lines;
      chosenTruncated = clamped.truncated;
    }
  }

  const chosenLines = chosenStyledLines.map(plainTextOfRuns);
  const bodyHeight = measureWrappedHeight(chosenLines, chosenLineHeight);
  const totalStackHeight = fixedHeight + bodyHeight;
  const extraSpace = Math.max(0, availableHeight - totalStackHeight);
  // Slight optical bias (46% top / 54% bottom) keeps centered cards looking poised rather than low.
  let cursorY = Math.round(contentY + extraSpace * 0.46);

  const accentBar: Rect = {
    x: contentX,
    y: cursorY,
    width: accentBarWidth,
    height: accentBarHeight,
  };
  cursorY += accentBarHeight + accentGap;

  let titleLayout: TextBlockLayout | null = null;
  if (titleBlock) {
    titleLayout = { ...titleBlock, y: cursorY };
    cursorY += titleBlock.height + titleGap;
  }

  const bodyLayout: BodyTextBlockLayout = {
    lines: chosenLines,
    styledLines: chosenStyledLines,
    fontSize: chosenFontSize,
    lineHeight: chosenLineHeight,
    x: bodyX,
    y: cursorY,
    height: bodyHeight,
    truncated: chosenTruncated,
  };
  const quoteBar: Rect | null =
    input.isQuote && bodyHeight > 0
      ? {
          x: contentX,
          y: cursorY + 3,
          width: 3,
          height: Math.max(12, bodyHeight - 6),
        }
      : null;
  cursorY += bodyHeight;

  const fromLayout = fromBlock
    ? {
        text: fromBlock.text,
        fontSize: fromBlock.fontSize,
        lineHeight: fromBlock.lineHeight,
        x: contentX,
        y: cursorY + fromGap,
      }
    : null;

  const wordmarkSize = format === 'wide' ? 12.5 : 13.5;
  const hostSize = format === 'wide' ? 11.5 : 12.5;
  const baselineY = Math.round(footerRuleY + spec.footerHeight * 0.68);

  return {
    format,
    width: spec.width,
    height: spec.height,
    scale: spec.scale,
    surfaceRect,
    surfaceRadius,
    contentRect,
    accentBar,
    title: titleLayout,
    body: bodyLayout,
    quoteBar,
    from: fromLayout,
    footer: {
      ruleY: footerRuleY,
      baselineY,
      x: contentX,
      width: contentWidth,
      wordmarkSize,
      hostSize,
      ruleColor: withAlpha(theme.colors.ink, 0.14),
      wordmarkColor: withAlpha(theme.colors.ink, 0.86),
      hostColor: withAlpha(theme.colors.ink, 0.64),
    },
  };
}
