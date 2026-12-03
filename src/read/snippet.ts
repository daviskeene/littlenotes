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
  body: TextBlockLayout;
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
  title: string;
  from: string;
  includeTitle: boolean;
  includeFrom: boolean;
  isQuote?: boolean;
  measureTitle: (text: string, fontSize: number) => number;
  measureBody: (text: string, fontSize: number) => number;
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

  const cleanExcerpt = sanitizeSelectionText(input.excerpt);
  const cleanTitle = sanitizeSelectionText(input.title);
  const cleanFrom = sanitizeSelectionText(input.from);

  // If the excerpt is empty (title-only note), promote the title into the main excerpt so nothing duplicates.
  const mainText = cleanExcerpt || cleanTitle;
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
  let chosenLines: string[] = [];
  let chosenLineHeight = Math.round(chosenFontSize * theme.body.leading);
  let chosenTruncated = false;

  for (let size = startFontSize; size >= minFontSize; size -= 1) {
    const leading = Math.min(1.58, Math.max(1.36, theme.body.leading * (size >= 24 ? 0.88 : 0.94)));
    const lineHeight = Math.round(size * leading);
    const wrapped = wrapText(mainText, bodyMaxWidth, (s) => measureBody(s, size));
    const wrappedHeight = measureWrappedHeight(wrapped, lineHeight);
    if (wrapped.length <= spec.maxLines && wrappedHeight <= maxBodyHeight) {
      chosenFontSize = size;
      chosenLineHeight = lineHeight;
      chosenLines = wrapped;
      chosenTruncated = false;
      break;
    }
    if (size === minFontSize) {
      chosenFontSize = size;
      chosenLineHeight = lineHeight;
      // Fit as many lines as both maxLines and maxBodyHeight allow.
      let lineLimit = Math.min(spec.maxLines, Math.max(1, Math.floor(maxBodyHeight / lineHeight)));
      let clamped = clampLines(wrapped, lineLimit, bodyMaxWidth, (s) => measureBody(s, size));
      while (lineLimit > 1 && measureWrappedHeight(clamped.lines, lineHeight) > maxBodyHeight) {
        lineLimit -= 1;
        clamped = clampLines(wrapped, lineLimit, bodyMaxWidth, (s) => measureBody(s, size));
      }
      chosenLines = clamped.lines;
      chosenTruncated = clamped.truncated;
    }
  }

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

  const bodyLayout: TextBlockLayout = {
    lines: chosenLines,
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
