/**
 * The layout of home's notes on the canvas. On a desk, cards sit on the
 * canvas's 24px dot grid: their widths are whole multiples of it, a column
 * and its gutter add up to whole multiples of it, and the rows are as well,
 * so every gutter runs down a line of dots.
 *
 * A few notes are laid out large and centred as a group; from the fifth on
 * they step down to the smaller size and fill the width. The two sizes are
 * chosen so the step is gentle: four large cards span almost exactly the
 * width of five small ones (1224px against 1176px), so the arriving note
 * reads as the row making room for it rather than the page changing.
 */

/** The canvas's dot pitch, which every length on a desk is a multiple of. */
export const GRID_UNIT = 24;
/** Up to this many notes are laid out at the large size. */
export const FEW_NOTES = 4;
/** Card widths at each size: a 3:4 thumbnail is then 384px or 288px tall, also whole units. */
export const CARD_LARGE = 288;
export const CARD_SMALL = 216;
/** No more columns than this on the widest screens, so a long list stays calm. */
export const MAX_COLUMNS = 6;
const GAP = GRID_UNIT;
const COMPACT_GAP = 12;

export interface DeskGrid {
  columns: number;
  /** Card width in px. */
  card: number;
  /** Column gap in px. */
  gap: number;
  /** The grid's total width, which the canvas centres and aligns its dots to. */
  width: number;
  /** `large` for a few notes, `small` otherwise. */
  size: 'large' | 'small';
}

export interface DeskGridInput {
  /** The width the gallery can take, in px. */
  available: number;
  /** How many notes this browser holds; this, not the filter, sets the card size, so filtering never resizes cards. */
  total: number;
  /** How many the current filter shows. */
  visible: number;
  /** A phone-sized window, where two fluid columns fill the width instead. */
  compact: boolean;
}

export function deskGrid({ available, total, visible, compact }: DeskGridInput): DeskGrid {
  const size = total <= FEW_NOTES ? 'large' : 'small';
  const shown = Math.max(1, visible);

  if (compact) {
    const card = Math.max(0, Math.floor((available - COMPACT_GAP) / 2));
    // A few notes are centred as a group; a long list keeps two columns so its cards stay where they are.
    const columns = size === 'large' ? Math.min(shown, 2) : 2;
    return { columns, card, gap: COMPACT_GAP, width: columns * card + (columns - 1) * COMPACT_GAP, size };
  }

  const card = size === 'large' ? CARD_LARGE : CARD_SMALL;
  const fit = Math.max(1, Math.min(MAX_COLUMNS, Math.floor((available + GAP) / (card + GAP))));
  const columns = size === 'large' ? Math.min(shown, fit) : fit;
  return { columns, card, gap: GAP, width: columns * card + (columns - 1) * GAP, size };
}
