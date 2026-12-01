import type { JSONContent } from '@tiptap/core';
import { IMAGE_ATTRS, IMAGE_NODE, STICKER_NODE } from '../core/model';

/**
 * Which part of a note its gallery card draws. The card lays the note out
 * exactly as the note itself does and shows its top, so only the blocks that
 * can reach that top need to be drawn. How far down a block sits is estimated
 * from its length, generously, since drawing a few blocks too many costs
 * little and too few would leave a gap at the bottom of the card.
 *
 * Stickers are left off the card. A sticker is placed against the text around
 * it, and a card wraps that text at a phone's width whatever screen the note
 * was written on, so a mark drawn around one word would land on another.
 */

/** Most top-level blocks drawn on one card, however short they are. */
export const THUMB_BLOCK_LIMIT = 48;

/**
 * How far down the note, in widths of a 600px column, blocks are drawn
 * from. A card shows about two widths of a phone's column, where text is
 * nearly twice as large against the column as at 600px.
 */
export const THUMB_DEPTH = 5;

/*
 * Rough proportions of a note's text, in widths of a 600px column: a body
 * line is about 30px tall and holds about 65 characters, blocks are spaced
 * about 18px apart, and the title with the space under it takes about 80px.
 * A phone's column is narrower against its text, which `THUMB_DEPTH` allows for.
 */
const LINE = 0.05;
const CHARS_PER_LINE = 65;
const BLOCK_GAP = 0.03;
const TITLE = 0.13;
/** A photo's height over its width when its shape is not known from the document. */
const PHOTO_RATIO = 0.75;

function textLength(node: JSONContent): number {
  if (node.type === 'text') return node.text?.length ?? 0;
  return (node.content ?? []).reduce((sum, child) => sum + textLength(child), 0);
}

function num(value: unknown): number | null {
  const n = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(n) ? n : null;
}

/** An estimate of how tall a top-level block is, in column widths. */
function blockDepth(node: JSONContent): number {
  if (node.type === IMAGE_NODE) {
    // Counted as a phone lays out a free photo outside a collage, in the text at least 72% of the column wide; in a collage it takes less room, so the estimate stays generous.
    const stored = Math.min(1, Math.max(0, num(node.attrs?.[IMAGE_ATTRS.width]) ?? 1));
    const width = node.attrs?.[IMAGE_ATTRS.placement] === 'free' ? Math.max(stored, 0.72) : stored;
    return width * PHOTO_RATIO + BLOCK_GAP;
  }
  // Lists and quotes are counted line by line, like everything else, from the text they hold.
  const lines = Math.max(1, Math.ceil(textLength(node) / CHARS_PER_LINE));
  return lines * LINE + BLOCK_GAP;
}

export interface ThumbDoc {
  /** The top-level blocks to draw, in order. */
  blocks: JSONContent[];
  /** True when every block of the note is drawn, so whatever follows the body (the sender's name) belongs on the card too. */
  complete: boolean;
}

/**
 * The start of `body` that a card draws: top-level blocks down to
 * `THUMB_DEPTH`, at most `THUMB_BLOCK_LIMIT` of them, without stickers.
 */
export function thumbDoc(body: JSONContent): ThumbDoc {
  const all = (body.content ?? []).filter((node) => node.type !== STICKER_NODE);
  const blocks: JSONContent[] = [];
  let depth = TITLE;
  for (const node of all) {
    if (depth > THUMB_DEPTH || blocks.length >= THUMB_BLOCK_LIMIT) break;
    blocks.push(node);
    depth += blockDepth(node);
  }
  return { blocks, complete: blocks.length === all.length };
}
