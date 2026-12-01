import { IMAGE_ATTRS, IMAGE_NODE, STICKER_NODE } from '../core/model';
import { clampImageWidth } from './imageWidth';
import { clampFreeX, drawnExtent, fitFreeWidth, readPlacement } from './placement';
import { readSticker, STICKER_WIDTH_BOUNDS } from './stickerPlacement';
import { stickerAspect } from './stickers';

/**
 * How free photos are drawn on a phone, kept free of the DOM so the editor,
 * the reader and the gallery's miniatures follow one rule.
 *
 * On a wide screen a free photo is drawn over the page from its anchor and
 * takes no room, so a writer who lays photos out between two paragraphs makes
 * room for them with empty lines. Taken together, the free photos, the
 * stickers among them and those empty lines are a collage: a run of top-level
 * blocks with nothing else between them.
 *
 * On a phone a collage keeps its arrangement. The run is drawn as the wide
 * layout scaled as one piece: every photo and sticker keeps its place relative
 * to the others, and the empty lines are set in a size that scales with the
 * column too, so the room they make shrinks exactly as the photos do and the
 * paragraph after the collage follows at the same relative distance. The
 * scale is chosen so the collage's drawn boxes span the column's width
 * exactly: a collage that hung into the margins is pulled in, and a small one
 * is enlarged, so a lone photo a third of the column wide is not drawn a
 * hundred pixels wide.
 *
 * A run is a collage only when the writer gave it room of its own: it holds
 * at least one empty line, or it ends the note with every photo hanging below
 * the last line (the sheet grows to hold it there). Free photos laid over or
 * beside text, with no room of their own, would cover that text once it
 * wraps on a narrow column, so on a phone those sit in the text at their
 * anchor instead.
 *
 * The same goes for a run with a photo that starts outside the run's own
 * room: above its first block, or below its last empty line, where it is
 * drawn across the text that follows. That photo's offset crosses text whose
 * height does not scale with the column, so the arrangement cannot be kept,
 * and every photo of the run sits in the text at its anchor.
 */

/** One top-level block as the collage rule sees it. */
export type CollageBlock =
  | { kind: 'free'; photo: boolean; x: number; y: number; width: number; aspect: number; rotate: number }
  | { kind: 'empty' }
  | { kind: 'other' };

/** How a block in a collage is drawn on a phone: its x is measured from `left` and every length is multiplied by `scale`. */
export interface CollagePlace {
  scale: number;
  left: number;
}

/** How far above its anchor, in column widths, a photo ending the note may start and still count as below the text. */
const BELOW_SLACK = 0.02;

/**
 * The room one empty line makes on a wide sheet, in column widths: a line of
 * body text and the space before the next block, about 47px of the 600px
 * column in every theme.
 */
const EMPTY_LINE = 0.078;

/** How far outside its run's room, in column widths, a photo's top may be and still belong to the run. */
const ROOM_SLACK = 0.06;

/**
 * True when every photo of `run` starts within the run's own room. A run
 * that ends the note has no lower limit, because the sheet grows to hold
 * what hangs below it.
 */
function inRoom(run: readonly CollageBlock[], endsNote: boolean): boolean {
  const room = run.filter((block) => block.kind === 'empty').length * EMPTY_LINE;
  let offset = 0;
  for (const block of run) {
    if (block.kind === 'empty') offset += EMPTY_LINE;
    if (block.kind !== 'free' || !block.photo) continue;
    const top = offset + block.y;
    if (top < -ROOM_SLACK || (!endsNote && top > room + ROOM_SLACK)) return false;
  }
  return true;
}

/** Each block's place in a collage on a phone, or null for a block that is not in one. */
export function collageLayout(blocks: readonly CollageBlock[]): (CollagePlace | null)[] {
  const out: (CollagePlace | null)[] = blocks.map(() => null);
  let start = 0;
  while (start < blocks.length) {
    if (blocks[start].kind === 'other') {
      start += 1;
      continue;
    }
    let end = start;
    while (end < blocks.length && blocks[end].kind !== 'other') end += 1;
    const run = blocks.slice(start, end);
    const below = run.every((block) => block.kind !== 'free' || !block.photo || block.y >= -BELOW_SLACK);
    const roomy = run.some((block) => block.kind === 'empty') || (end === blocks.length && below);
    const photos = run.some((block) => block.kind === 'free' && block.photo);
    if (roomy && photos && inRoom(run, end === blocks.length)) {
      let left = Infinity;
      let right = -Infinity;
      for (const block of run) {
        if (block.kind !== 'free') continue;
        const [l, r] = drawnExtent(block.x, block.width, block.aspect, block.rotate);
        left = Math.min(left, l);
        right = Math.max(right, r);
      }
      const span = right - left;
      if (Number.isFinite(span) && span > 0) {
        const place = { scale: round4(1 / span), left: round4(left) };
        for (let i = start; i < end; i += 1) out[i] = place;
      }
    }
    start = end;
  }
  return out;
}

function round4(value: number): number {
  return Math.round(value * 10_000) / 10_000;
}

/**
 * A top-level block as the collage rule sees it, from its type, attributes
 * and whether it is an empty paragraph. `photoAspect` gives a photo's height
 * over its width from the note's record of the image.
 */
export function collageBlock(
  type: string,
  attrs: Record<string, unknown> | null | undefined,
  emptyParagraph: boolean,
  photoAspect: (hash: string) => number | undefined,
): CollageBlock {
  if (type === 'paragraph') return emptyParagraph ? { kind: 'empty' } : { kind: 'other' };
  if (type === STICKER_NODE) {
    const sticker = readSticker(attrs);
    if (!sticker) return { kind: 'empty' };
    const aspect = stickerAspect(sticker.sticker);
    const width = fitFreeWidth(sticker.width, aspect, sticker.rotate, STICKER_WIDTH_BOUNDS);
    const x = clampFreeX(sticker.x, width, aspect, sticker.rotate);
    return { kind: 'free', photo: false, x, y: sticker.y, width, rotate: sticker.rotate, aspect };
  }
  if (type === IMAGE_NODE) {
    const placement = readPlacement(attrs);
    if (placement.placement !== 'free') return { kind: 'other' };
    const aspect = photoAspect(String(attrs?.[IMAGE_ATTRS.hash] ?? '')) ?? 0.75;
    // Drawn as the node view draws it: narrowed to fit the paper when turned, and held on it.
    const width = fitFreeWidth(clampImageWidth(attrs?.[IMAGE_ATTRS.width]), aspect, placement.rotate);
    const x = clampFreeX(placement.x, width, aspect, placement.rotate);
    return { kind: 'free', photo: true, x, y: placement.y, rotate: placement.rotate, aspect, width };
  }
  return { kind: 'other' };
}
