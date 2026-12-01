import type { CSSProperties } from 'react';
import { contrast, mix, over, withAlpha } from './color.js';
import type { Theme } from './themes';

/**
 * The CSS custom properties a theme provides, which are the whole contract
 * between themes and the components that draw a note. `ThemeScope` sets them
 * on its root element, so everything inside can style itself from them and no
 * component ever names a theme.
 *
 * Ground
 *   --note-backdrop           The flat colour behind the note, and the page's colour.
 *   --note-on-backdrop        Small text set straight on that colour: near white or near black, whichever reads better.
 *   --note-on-backdrop-soft   Quieter small text on it, such as the reader's colophon; still at least 4.5:1.
 *
 * Type
 *   --note-font-display       Title, headings and sender's name: the display family with its fallbacks.
 *   --note-font-body          Body text: the body family with its fallbacks.
 *   --note-title-size         Title size on a wide screen, in px; scale it down on narrow ones.
 *   --note-title-weight       Title `font-weight`.
 *   --note-title-leading      Title `line-height`, unitless.
 *   --note-title-tracking     Title `letter-spacing`, in em.
 *   --note-title-variation    Title `font-variation-settings`, or 'normal'.
 *   --note-body-size          Body size on a wide screen, in px.
 *   --note-body-size-n        The same size as a plain number, for sizes computed from it in CSS.
 *   --note-body-leading       Body `line-height`, unitless.
 *   --note-body-strong        Weight of bold body text.
 *
 * Colour (every text pairing below is checked by `themes.test.ts`)
 *   --note-ink                Body text, at least 4.5:1 on its ground.
 *   --note-ink-soft           Placeholders, list markers and other text that may sit below reading contrast.
 *   --note-title-ink          Title and sender's name, at least 4.5:1.
 *   --note-link               Links, at least 4.5:1.
 *   --note-link-line          A link's underline.
 *   --note-accent             The note's one bright colour: play button, caret, selected outline, the closed note's button.
 *   --note-on-accent          Icons and text drawn on the accent, at least 4.5:1.
 *   --note-selection          Background of selected text.
 *   --note-chip               Quiet fill for things set into the text: a player, inline code.
 *   --note-rule               Rules and quote bars.
 *
 * Surface (what the words sit on; see `data-surface` below)
 *   --note-surface            Fill of the card or sheet, or transparent when the text is bare on the ground.
 *   --note-surface-radius     Corner radius of a card; 0 for a sheet or bare text.
 *   --note-surface-shadow     A card's shadow or a sheet's hairline, as `box-shadow`; 'none' when bare.
 *   --note-pad-block          Space above and below the text inside the sheet (set by theme.css per surface and screen width).
 *   --note-pad-inline         Space beside the text inside the sheet (likewise).
 *   --note-measure            Width of the text column.
 *
 * Photos
 *   --note-photo-radius       Corner radius of a photo in the text.
 *   --note-photo-outline      The 1px edge drawn inside every photo, black on light themes and white on dark.
 *   --note-print              Border colour of a photo placed freely, or transparent for none.
 *   --note-print-pad          Width of that border; the bottom edge is drawn deeper, like a print.
 *   --note-print-radius       Outer corner radius of a free photo.
 *   --note-print-shadow       Shadow under a free photo.
 *
 * Alongside the properties, the scope's root element carries `data-theme`
 * (the id), `data-surface` (`card`, `sheet` or `bare`) and `data-chrome` (`light` or
 * `dark`, which switches the `--ui-*` chrome tokens in `styles/tokens.css` to
 * the material that reads over this ground).
 */
export type NoteVar = `--note-${string}`;

/** The two inks small text may take over a ground's own colour. */
const NEAR_WHITE = '#FFFFFF';
const NEAR_BLACK = '#1A1816';

/**
 * Strength of `--note-on-backdrop-soft` over the ground. 0.9 keeps 12px text
 * at 4.5:1 on the darkest mid-tone ground in the set (Grove's olive).
 */
export const ON_BACKDROP_SOFT_ALPHA = 0.9;

function family(name: string, fallback: string): string {
  return `"${name}", ${fallback}`;
}

/** Near white or near black, whichever reads better as small text on `ground`. */
export function onBackdrop(ground: string): string {
  return contrast(ground, NEAR_WHITE) >= contrast(ground, NEAR_BLACK) ? NEAR_WHITE : NEAR_BLACK;
}

/** The ground's own colour darkened, so a shadow cast on it reads as that colour in shade rather than grey. */
function shade(theme: Theme): string {
  return mix(theme.ground.color, '#000000', theme.chrome === 'dark' ? 1 : 0.6);
}

/**
 * A card's shadow, tight and close to the ground like paper lying flat on a
 * table; a sheet's 1px hairline in its own ink, drawn as a ring so it takes
 * no space.
 */
function surfaceShadow(theme: Theme): string {
  if (theme.surface.kind === 'bare') return 'none';
  if (theme.surface.kind === 'sheet') return `0 0 0 1px ${withAlpha(theme.colors.ink, 0.16)}`;
  const tone = shade(theme);
  return `0 0.5px 1px ${withAlpha(tone, 0.22)}, 0 2px 4px -1px ${withAlpha(tone, 0.18)}, 0 10px 22px -12px ${withAlpha(tone, 0.55)}`;
}

/** Every `--note-*` property for `theme`, ready for a `style` attribute. */
export function themeVars(theme: Theme): CSSProperties & Record<NoteVar, string> {
  const { colors, surface, title, body, photo, fonts, ground } = theme;
  const dark = theme.chrome === 'dark';
  const on = onBackdrop(ground.color);
  return {
    '--note-backdrop': ground.color,
    '--note-on-backdrop': on,
    '--note-on-backdrop-soft': over(on, ON_BACKDROP_SOFT_ALPHA, ground.color),

    '--note-font-display': family(fonts.display.family, fonts.display.fallback),
    '--note-font-body': family(fonts.body.family, fonts.body.fallback),
    '--note-title-size': `${title.size}px`,
    '--note-title-weight': String(title.weight),
    '--note-title-leading': String(title.leading),
    '--note-title-tracking': `${title.tracking}em`,
    '--note-title-variation': title.variation,
    '--note-body-size': `${body.size}px`,
    '--note-body-size-n': String(body.size),
    '--note-body-leading': String(body.leading),
    '--note-body-strong': String(body.strong),

    '--note-ink': colors.ink,
    '--note-ink-soft': withAlpha(colors.ink, 0.45),
    '--note-title-ink': colors.title,
    '--note-link': colors.link,
    '--note-link-line': withAlpha(colors.link, 0.4),
    '--note-accent': colors.accent,
    '--note-on-accent': colors.onAccent,
    '--note-selection': withAlpha(colors.accent, dark ? 0.38 : 0.24),
    '--note-chip': withAlpha(colors.ink, dark ? 0.1 : 0.06),
    '--note-rule': withAlpha(colors.ink, 0.2),

    '--note-surface': surface.kind === 'bare' ? 'transparent' : surface.color,
    '--note-surface-radius': `${surface.kind === 'card' ? surface.radius : 0}px`,
    '--note-surface-shadow': surfaceShadow(theme),

    '--note-photo-radius': `${photo.radius}px`,
    '--note-photo-outline': dark ? 'rgb(255 255 255 / 0.1)' : 'rgb(0 0 0 / 0.1)',
    '--note-print': photo.print?.color ?? 'transparent',
    '--note-print-pad': photo.print ? '9px' : '0px',
    '--note-print-radius': `${photo.print?.radius ?? photo.radius}px`,
    '--note-print-shadow': `0 0.5px 1px rgb(0 0 0 / 0.12), 0 12px 26px -14px ${withAlpha(shade(theme), dark ? 0.9 : 0.6)}`,
  };
}
