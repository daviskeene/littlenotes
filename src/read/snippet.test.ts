import { describe, expect, it } from 'vitest';
import type { JSONContent } from '@tiptap/core';
import type { LetterSnapshot } from '../core/model';
import { getTheme, THEMES } from '../theme/themes';
import { initialReaderState, readerReducer, type ReaderState } from './readerState';
import {
  canShareFromReaderState,
  canShareSnippet,
  chooseBodyFontSize,
  clampLines,
  clampStyledLines,
  combineSnippetBlocks,
  computeSnippetLayout,
  extractSnippetBlocks,
  hasShareableText,
  isShareableSelection,
  MAX_SNIPPET_CHARS,
  measureWrappedHeight,
  plainTextOfRuns,
  planSnippetActions,
  sanitizeSelectionRuns,
  sanitizeSelectionText,
  SNIPPET_FORMAT_ORDER,
  SNIPPET_FORMATS,
  wrapStyledRuns,
  wrapText,
  type SnippetMarks,
  type SnippetRun,
} from './snippet';

const sampleBody: JSONContent = {
  type: 'doc',
  content: [
    { type: 'paragraph', content: [{ type: 'text', text: 'You always know when to check in.' }] },
    { type: 'paragraph', content: [{ type: 'text', text: 'Thank you for yesterday.' }] },
  ],
};

const emptyBody: JSONContent = {
  type: 'doc',
  content: [{ type: 'paragraph' }],
};

const sampleSnapshot: LetterSnapshot = {
  version: 1,
  title: 'A proper thank-you',
  from: 'Maya',
  body: sampleBody,
  assets: [],
  sentAt: 1700000000000,
  soundtrack: null,
  theme: 'riso',
  opening: 'bloom',
};

/** Deterministic monospace-like measurer for Node tests (each character is ~0.58 * fontSize). */
function fakeMeasure(text: string, fontSize: number): number {
  return Array.from(text).length * fontSize * 0.58;
}

describe('snippet shareability (strict passcode exclusion)', () => {
  it('allows sharing only on open link notes with text', () => {
    const openLink: ReaderState = { status: 'open', visibility: 'link', snapshot: sampleSnapshot };
    expect(canShareFromReaderState(openLink)).toBe(true);
    expect(canShareFromReaderState(openLink, 'link')).toBe(true);
  });

  it('strictly disables sharing on passcode notes while sealed and after unlocking', () => {
    const sealed = readerReducer(initialReaderState, {
      type: 'loaded',
      letter: { locked: true, from: 'Maya', theme: 'riso', sentAt: 1700, encryption: null },
    });
    expect(canShareFromReaderState(sealed)).toBe(false);

    const checking = readerReducer(sealed, { type: 'passcodeSubmitted' });
    expect(canShareFromReaderState(checking)).toBe(false);

    const unlocked = readerReducer(checking, {
      type: 'passcodeAccepted',
      snapshot: sampleSnapshot,
      accessToken: 'secret-token',
    });
    expect(unlocked.status).toBe('open');
    expect(canShareFromReaderState(unlocked)).toBe(false);
  });

  it('disables sharing before a link note is opened and enables it once opened', () => {
    const closed = readerReducer(initialReaderState, {
      type: 'loaded',
      letter: { locked: false, snapshot: sampleSnapshot },
    });
    expect(canShareFromReaderState(closed)).toBe(false);

    const opened = readerReducer(closed, { type: 'opened' });
    expect(canShareFromReaderState(opened)).toBe(true);
  });

  it('disables sharing in loading, missing, failed, and writer preview states', () => {
    expect(canShareFromReaderState({ status: 'loading' })).toBe(false);
    expect(canShareFromReaderState({ status: 'notFound' })).toBe(false);
    expect(canShareFromReaderState({ status: 'failed' })).toBe(false);

    const openLink: ReaderState = { status: 'open', visibility: 'link', snapshot: sampleSnapshot };
    expect(canShareFromReaderState(openLink, 'still')).toBe(false);

    expect(
      canShareSnippet({
        allowSnippetShare: false,
        open: true,
        invitation: 'link',
        snapshot: sampleSnapshot,
      }),
    ).toBe(false);
    expect(
      canShareSnippet({
        allowSnippetShare: true,
        open: false,
        invitation: 'link',
        snapshot: sampleSnapshot,
      }),
    ).toBe(false);
    expect(
      canShareSnippet({
        allowSnippetShare: true,
        open: true,
        invitation: 'still',
        snapshot: sampleSnapshot,
      }),
    ).toBe(false);
    expect(
      canShareSnippet({
        allowSnippetShare: true,
        open: true,
        invitation: 'link',
        snapshot: null,
      }),
    ).toBe(false);
  });

  it('disables sharing when a note has no text or title (photo-only note), and allows title-only notes', () => {
    const photoOnly: LetterSnapshot = {
      ...sampleSnapshot,
      title: '   ',
      body: {
        type: 'doc',
        content: [{ type: 'letterImage', attrs: { hash: 'a'.repeat(64) } }],
      },
    };
    expect(hasShareableText(photoOnly)).toBe(false);
    expect(canShareFromReaderState({ status: 'open', visibility: 'link', snapshot: photoOnly })).toBe(false);

    const titleOnly: LetterSnapshot = {
      ...sampleSnapshot,
      title: 'Happy birthday!',
      body: emptyBody,
    };
    expect(hasShareableText(titleOnly)).toBe(true);
    expect(canShareFromReaderState({ status: 'open', visibility: 'link', snapshot: titleOnly })).toBe(true);
  });
});

describe('sanitizeSelectionText and isShareableSelection', () => {
  it('normalises whitespace, line endings, and paragraph breaks', () => {
    expect(sanitizeSelectionText('  Hello   world \r\n\r\n\r\n  Second\t\tline  \n ')).toBe(
      'Hello world\n\nSecond line',
    );
  });

  it('strips ASCII control characters while preserving newlines', () => {
    expect(sanitizeSelectionText('Hi\u0000\u0007 there\nfriend\u001F!')).toBe('Hi there\nfriend!');
  });

  it('requires at least two non-whitespace characters for a shareable selection', () => {
    expect(isShareableSelection('')).toBe(false);
    expect(isShareableSelection('   \n\t ')).toBe(false);
    expect(isShareableSelection('a')).toBe(false);
    expect(isShareableSelection('hi')).toBe(true);
    expect(isShareableSelection('  a b  ')).toBe(true);
  });

  it('caps overly long selections cleanly with an ellipsis', () => {
    const huge = Array.from({ length: 160 }, () => 'wonderful').join(' ');
    const cleaned = sanitizeSelectionText(huge);
    expect(cleaned.length).toBeLessThanOrEqual(MAX_SNIPPET_CHARS + 1);
    expect(cleaned.endsWith('…')).toBe(true);
  });
});

describe('extractSnippetBlocks', () => {
  it('extracts paragraphs, headings, quotes, lists, and hardBreaks while skipping media nodes', () => {
    const doc: JSONContent = {
      type: 'doc',
      content: [
        { type: 'heading', attrs: { level: 2 }, content: [{ type: 'text', text: 'Sunday morning' }] },
        { type: 'paragraph' },
        {
          type: 'paragraph',
          content: [
            { type: 'text', text: 'Line one', marks: [{ type: 'bold' }] },
            { type: 'hardBreak' },
            { type: 'text', text: 'Line two' },
          ],
        },
        { type: 'letterImage', attrs: { hash: '0'.repeat(64) } },
        { type: 'letterSticker', attrs: { sticker: 'heart' } },
        { type: 'letterEmbed', attrs: { provider: 'spotify', src: 'https://open.spotify.com/embed/track/1' } },
        { type: 'horizontalRule' },
        {
          type: 'blockquote',
          content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Keep the small moments close.' }] }],
        },
        {
          type: 'bulletList',
          content: [
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Coffee' }] }] },
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Toast' }] }] },
          ],
        },
        {
          type: 'orderedList',
          attrs: { start: 3 },
          content: [
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Third' }] }] },
            { type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Fourth' }] }] },
          ],
        },
      ],
    };

    const blocks = extractSnippetBlocks(doc);
    expect(blocks).toEqual([
      { id: 'block-0', kind: 'heading', text: 'Sunday morning' },
      { id: 'block-1', kind: 'paragraph', text: 'Line one\nLine two' },
      { id: 'block-2', kind: 'quote', text: 'Keep the small moments close.' },
      { id: 'block-3', kind: 'list', text: '• Coffee\n• Toast' },
      { id: 'block-4', kind: 'list', text: '3. Third\n4. Fourth' },
    ]);

    expect(combineSnippetBlocks(blocks.slice(0, 2))).toBe('Sunday morning\n\nLine one\nLine two');
  });

  it('returns an empty array for empty or malformed documents', () => {
    expect(extractSnippetBlocks(emptyBody)).toEqual([]);
    expect(extractSnippetBlocks({ type: 'doc' })).toEqual([]);
  });
});

describe('wrapText and clampLines', () => {
  it('wraps words within maxWidth and preserves paragraph breaks', () => {
    const measure = (s: string) => s.length * 10;
    const lines = wrapText('one two three four\n\nfive six', 90, measure);
    expect(lines).toEqual(['one two', 'three', 'four', '', 'five six']);
    for (const line of lines) {
      expect(measure(line)).toBeLessThanOrEqual(90);
    }
  });

  it('breaks overlong words and emoji safely without exceeding maxWidth', () => {
    const measure = (s: string) => Array.from(s).length * 10;
    const lines = wrapText('supercalifragilistic ✨✨✨✨✨✨', 60, measure);
    expect(lines.length).toBeGreaterThan(2);
    for (const line of lines) {
      expect(measure(line)).toBeLessThanOrEqual(60);
    }
    // Verify no surrogate halves were produced.
    expect(lines.join('')).not.toContain('\uFFFD');
  });

  it('clamps overflowing lines with an ellipsis that fits within maxWidth', () => {
    const measure = (s: string) => Array.from(s).length * 10;
    const lines = ['first line', 'second line', 'third line'];

    expect(clampLines(lines, 5, 120, measure)).toEqual({ lines, truncated: false });

    const clamped = clampLines(lines, 2, 100, measure);
    expect(clamped.truncated).toBe(true);
    expect(clamped.lines).toHaveLength(2);
    expect(clamped.lines[1].endsWith('…')).toBe(true);
    expect(measure(clamped.lines[1])).toBeLessThanOrEqual(100);
  });

  it('measures paragraph gaps as shorter than full text lines', () => {
    expect(measureWrappedHeight(['a', '', 'b'], 20)).toBe(49);
  });
});

describe('computeSnippetLayout', () => {
  it('produces crisp 2x dimensions and non-overlapping bounds for every theme and format', () => {
    for (const theme of THEMES) {
      for (const format of SNIPPET_FORMAT_ORDER) {
        const layout = computeSnippetLayout({
          theme,
          format,
          excerpt: 'Just wanted to say thank you for making the whole weekend feel so effortless and warm.',
          title: 'Thank you!',
          from: 'Maya',
          includeTitle: true,
          includeFrom: true,
          measureTitle: fakeMeasure,
          measureBody: fakeMeasure,
        });

        const spec = SNIPPET_FORMATS[format];
        expect(layout.width).toBe(spec.width);
        expect(layout.height).toBe(spec.height);
        expect(layout.scale).toBe(2);

        if (theme.surface.kind === 'bare') {
          expect(layout.surfaceRect).toBeNull();
        } else {
          expect(layout.surfaceRect).not.toBeNull();
          expect(layout.surfaceRect!.x).toBeGreaterThan(0);
          expect(layout.surfaceRect!.y).toBeGreaterThan(0);
        }

        expect(layout.title).not.toBeNull();
        expect(layout.from).not.toBeNull();
        expect(layout.from!.text).toBe('— Maya');

        // Nothing may intrude into the footer colophon area.
        const stackBottom = layout.from!.y + layout.from!.lineHeight;
        expect(stackBottom).toBeLessThanOrEqual(layout.footer.ruleY);
        expect(layout.accentBar.y).toBeGreaterThanOrEqual(layout.contentRect.y);
      }
    }
  });

  it('scales font size down for longer excerpts and truncates gracefully when still too long', () => {
    const theme = getTheme('plain');
    const shortSize = chooseBodyFontSize('Happy birthday!', 'card', theme.body.size);
    const longText = Array.from(
      { length: 40 },
      () => 'This is a lovely long memory from our summer road trip together.',
    ).join(' ');
    const longSize = chooseBodyFontSize(longText, 'card', theme.body.size);
    expect(shortSize).toBeGreaterThan(longSize);

    const layout = computeSnippetLayout({
      theme,
      format: 'wide',
      excerpt: longText,
      title: 'Road trip',
      from: 'Sam',
      includeTitle: true,
      includeFrom: true,
      measureTitle: fakeMeasure,
      measureBody: fakeMeasure,
    });

    expect(layout.body.truncated).toBe(true);
    expect(layout.body.lines.length).toBeLessThanOrEqual(SNIPPET_FORMATS.wide.maxLines);
    expect(layout.body.lines[layout.body.lines.length - 1].endsWith('…')).toBe(true);
    expect(layout.from!.y + layout.from!.lineHeight).toBeLessThanOrEqual(layout.footer.ruleY);
  });

  it('respects includeTitle/includeFrom toggles, avoids duplicating title-only notes, and adds quoteBar for quotes', () => {
    const theme = getTheme('blush');

    const hidden = computeSnippetLayout({
      theme,
      format: 'card',
      excerpt: 'Thinking of you today.',
      title: 'On my mind',
      from: 'Alex',
      includeTitle: false,
      includeFrom: false,
      isQuote: true,
      measureTitle: fakeMeasure,
      measureBody: fakeMeasure,
    });
    expect(hidden.title).toBeNull();
    expect(hidden.from).toBeNull();
    expect(hidden.quoteBar).not.toBeNull();
    expect(hidden.body.x).toBeGreaterThan(hidden.contentRect.x);

    const titleOnly = computeSnippetLayout({
      theme,
      format: 'card',
      excerpt: '',
      title: 'Happy birthday!',
      from: '',
      includeTitle: true,
      includeFrom: true,
      measureTitle: fakeMeasure,
      measureBody: fakeMeasure,
    });
    expect(titleOnly.title).toBeNull();
    expect(titleOnly.from).toBeNull();
    expect(titleOnly.body.lines).toEqual(['Happy birthday!']);
  });

  it('preserves inline bold, italic, underline, and strikethrough runs through layout', () => {
    const theme = getTheme('plain');
    const runs: SnippetRun[] = [
      { text: "That being said, " },
      { text: "I'm A-Okay.", marks: { bold: true } },
      { text: ' Businesses like ' },
      { text: 'ours', marks: { strike: true } },
      { text: ' ' },
      { text: 'these', marks: { italic: true, underline: true } },
      { text: '.' },
    ];
    const seenMarks: (SnippetMarks | undefined)[] = [];
    const layout = computeSnippetLayout({
      theme,
      format: 'card',
      excerpt: plainTextOfRuns(runs),
      excerptRuns: runs,
      title: 'To my colleagues',
      from: 'Davis Keene',
      includeTitle: true,
      includeFrom: true,
      measureTitle: fakeMeasure,
      measureBody: (text, fontSize, marks) => {
        seenMarks.push(marks);
        return fakeMeasure(text, fontSize) * (marks?.bold ? 1.06 : 1);
      },
    });

    const flatRuns = layout.body.styledLines.flat();
    expect(flatRuns.some((r) => r.marks?.bold && r.text.includes("I'm"))).toBe(true);
    expect(flatRuns.some((r) => r.marks?.strike && r.text === 'ours')).toBe(true);
    expect(flatRuns.some((r) => r.marks?.italic && r.marks?.underline && r.text === 'these')).toBe(true);
    expect(seenMarks.some((m) => m?.bold)).toBe(true);
    expect(seenMarks.some((m) => m?.strike)).toBe(true);
  });
});

describe('sanitizeSelectionRuns, wrapStyledRuns, and clampStyledLines', () => {
  it('normalises whitespace across run boundaries while keeping marks intact', () => {
    const cleaned = sanitizeSelectionRuns([
      { text: '  Hello   ' },
      { text: '  bold  world  ', marks: { bold: true } },
      { text: '\n\n\n' },
      { text: '  struck  ', marks: { strike: true } },
      { text: '  kept ' },
    ]);
    expect(cleaned).toEqual([
      { text: 'Hello ' },
      { text: 'bold world', marks: { bold: true } },
      { text: '\n\n' },
      { text: 'struck', marks: { strike: true } },
      { text: ' kept' },
    ]);
  });

  it('keeps mid-word mark changes together and wraps cleanly without losing marks', () => {
    const measure = (s: string) => Array.from(s).length * 10;
    const runs: SnippetRun[] = [
      { text: 'un' },
      { text: 'be', marks: { bold: true } },
      { text: 'lievable ' },
      { text: 'two words', marks: { underline: true } },
    ];
    const lines = wrapStyledRuns(runs, 130, measure);
    expect(lines).toEqual([
      [{ text: 'un' }, { text: 'be', marks: { bold: true } }, { text: 'lievable' }],
      [{ text: 'two words', marks: { underline: true } }],
    ]);
  });

  it('clamps styled lines with a plain ellipsis while keeping earlier marks', () => {
    const measure = (s: string) => Array.from(s).length * 10;
    const lines = [
      [{ text: 'first ', marks: { italic: true } }, { text: 'line' }],
      [{ text: 'second ', marks: { bold: true } }, { text: 'line' }],
      [{ text: 'third line' }],
    ];
    const clamped = clampStyledLines(lines, 2, 100, measure);
    expect(clamped.truncated).toBe(true);
    expect(clamped.lines).toHaveLength(2);
    const last = clamped.lines[1];
    expect(plainTextOfRuns(last).endsWith('…')).toBe(true);
    expect(last[last.length - 1].marks).toBeUndefined();
    expect(last[0].marks?.bold).toBe(true);
    expect(measure(plainTextOfRuns(last))).toBeLessThanOrEqual(100);
  });
});

describe('planSnippetActions', () => {
  it('makes Copy primary on desktop with Save and Share as secondary icons', () => {
    expect(planSnippetActions({ canCopy: true, canShare: true, prefersTouch: false })).toEqual({
      primary: 'copy',
      secondary: ['save', 'share'],
    });
    expect(planSnippetActions({ canCopy: true, canShare: false, prefersTouch: false })).toEqual({
      primary: 'copy',
      secondary: ['save'],
    });
    expect(planSnippetActions({ canCopy: false, canShare: false, prefersTouch: false })).toEqual({
      primary: 'save',
      secondary: [],
    });
  });

  it('makes Share primary on touch devices when supported, with Copy and Save beside it', () => {
    expect(planSnippetActions({ canCopy: true, canShare: true, prefersTouch: true })).toEqual({
      primary: 'share',
      secondary: ['copy', 'save'],
    });
    expect(planSnippetActions({ canCopy: false, canShare: true, prefersTouch: true })).toEqual({
      primary: 'share',
      secondary: ['save'],
    });
    expect(planSnippetActions({ canCopy: true, canShare: false, prefersTouch: true })).toEqual({
      primary: 'copy',
      secondary: ['save'],
    });
  });
});
