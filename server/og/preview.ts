import { createHash } from 'node:crypto';
import { copy } from '../../src/copy.js';
import { contrast } from '../../src/theme/color.js';
import { getTheme, type Theme } from '../../src/theme/themes.js';
import { onBackdrop } from '../../src/theme/vars.js';
import { ALLO_RANGES } from './coverage.js';

/**
 * What a link preview shows of a note, and the rules that turn a stored name
 * and theme into it. Only the sender's name and the theme are used: they are
 * all a passcode note shows before it is opened (see `getLetter` in
 * `server/handler.ts`), so a preview never reveals more than the closed note
 * does, for any note.
 */

/** A note as its link preview shows it. */
export interface NotePreview {
  /** The sender's name ready to print, or '' when they gave none. */
  name: string;
  theme: Theme;
}

/** Names longer than this many characters are cut short with an ellipsis. */
export const NAME_MAX_GRAPHEMES = 60;

const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' });

/**
 * The sender's name as a preview prints it: normalised, with control and
 * direction-override characters removed and runs of white space collapsed, and
 * cut to NAME_MAX_GRAPHEMES characters. A name is free text of any length, so
 * this is what keeps a title or an image from being stretched or garbled by it.
 */
export function displayName(from: string): string {
  const clean = from
    .normalize('NFC')
    // C0 and C1 controls, and the bidi embedding, override and isolate controls.
    .replace(/[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩‎‏؜]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const parts = Array.from(graphemes.segment(clean), (part) => part.segment);
  if (parts.length <= NAME_MAX_GRAPHEMES) return clean;
  return `${parts.slice(0, NAME_MAX_GRAPHEMES - 1).join('').trimEnd()}…`;
}

/** The headline of every preview: the closed note's own heading. */
export function headline(name: string): string {
  return name ? copy.reader.closedSentBy(name) : copy.reader.closedSentAnonymous;
}

/** The page title, which the reader also sets once the note loads (see `pageTitle` in `src/read/ReadView.tsx`). */
export function pageTitle(name: string): string {
  return name ? copy.meta.letterTitleFrom(name) : copy.meta.letterTitle;
}

function drawn(codePoint: number): boolean {
  let low = 0;
  let high = ALLO_RANGES.length - 1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const [start, end] = ALLO_RANGES[mid];
    if (codePoint < start) high = mid - 1;
    else if (codePoint > end) low = mid + 1;
    else return true;
  }
  return false;
}

/** Emoji, with the joiners, selectors, skin tones and tags that build sequences out of them. */
const EMOJI = /[\p{Extended_Pictographic}\p{Emoji_Modifier}\p{Regional_Indicator}‍︎️⃣\u{e0020}-\u{e007f}]/gu;

/** Letters of right-to-left scripts. The renderer lays every line out left to right, which would scramble them. */
const RIGHT_TO_LEFT = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u;

/**
 * The name as the image can draw it, or '' to draw the anonymous heading
 * instead. Emoji are left out (Allo has none, and the renderer would
 * otherwise fetch them from the network); a name in a right-to-left script,
 * or with any other character Allo does not draw, is not drawn at all, so the
 * image never shows a missing-glyph box or a half-drawn name. The page's
 * title still carries the whole name, set by the reader's own fonts.
 */
export function imageName(name: string): string {
  const bare = name.replace(EMOJI, '').replace(/\s+/g, ' ').trim();
  if (!bare || RIGHT_TO_LEFT.test(bare)) return '';
  for (const char of bare) {
    if (!drawn(char.codePointAt(0) as number)) return '';
  }
  return bare;
}

/** Size and wrapping of the headline on the image. */
export interface HeadlineFit {
  /** Font size in px. */
  size: number;
  /** Line height as a multiple of the size. */
  leading: number;
}

/**
 * The headline's size, chosen by its length so that it stays within three
 * lines of the 1040px measure: as large as a short name allows, smaller step
 * by step for longer ones, and never below a size that still reads in a
 * 300px-wide thumbnail. The renderer balances the lines.
 */
export function fitHeadline(text: string): HeadlineFit {
  const length = Array.from(graphemes.segment(text)).length;
  if (length <= 26) return { size: 128, leading: 1 };
  if (length <= 36) return { size: 108, leading: 1.02 };
  if (length <= 48) return { size: 92, leading: 1.04 };
  if (length <= 64) return { size: 80, leading: 1.05 };
  return { size: 68, leading: 1.07 };
}

/**
 * The colour the image draws in: the theme's title colour where it reads on
 * the ground (themes whose words sit straight on the ground), and otherwise
 * the near white or near black the reader uses for small text on that ground
 * (themes whose title colour belongs to a card or sheet).
 */
export function previewInk(theme: Theme): string {
  const ground = theme.ground.color;
  return contrast(theme.colors.title, ground) >= 4.5 ? theme.colors.title : onBackdrop(ground);
}

/** Bumped whenever the image's design changes, so every cached image is replaced. */
export const DESIGN_VERSION = 1;

/**
 * A short fingerprint of everything the image depends on. It goes in the
 * image's URL, so an image a cache holds is never shown for a name or theme
 * the note no longer has.
 */
export function previewVersion(preview: NotePreview): string {
  return createHash('sha256')
    .update(`${DESIGN_VERSION}\u0000${preview.theme.id}\u0000${preview.name}`)
    .digest('base64url')
    .slice(0, 12);
}

/** The preview of a stored name and theme id, following retired ids and defaulting unknown ones. */
export function notePreview(from: string, themeId: string | null | undefined): NotePreview {
  return { name: displayName(from), theme: getTheme(themeId) };
}
