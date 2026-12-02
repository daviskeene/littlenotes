import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { copy } from '../../src/copy.js';
import { fitHeadline, headline, imageName, previewInk, type NotePreview } from './preview.js';
import { IMAGE_HEIGHT, IMAGE_WIDTH } from './tags.js';

/**
 * Draws a note's link-preview image: a 1200×630 PNG in the note's own ground
 * colour, with the Little Notes mark and wordmark at the top left and the closed
 * note's heading, "Maya sent you a note", set large in Allo at the bottom
 * left. Everything is drawn in one ink on one flat colour, as the themes are.
 *
 * Rendering is satori (layout and text to SVG paths) and resvg (SVG to PNG),
 * both loaded on first use so a process that never draws an image, such as
 * the Vite dev server until one is asked for, does not load them.
 */

/** Space kept clear on every side. Generous, so nothing is lost when a client crops or shows the image small. */
const MARGIN_X = 80;
const MARGIN_Y = 72;

/** The lockup at 2.25 times its size in the app's top bar (`.desk__ident` in `src/shell/shell.css`). */
const MARK_SIZE = 72;
const MARK_GAP = 22;
const WORDMARK_SIZE = 50;

/** Where the font files sit next to this module, in the repository and inside the deployed function alike. */
const FONT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fonts');

/**
 * The two-sheet mark from `public/favicon.svg` and `src/shell/Shell.tsx`, in
 * one colour and without the favicon's tile: the back sheet is cut where the
 * front one overlaps it, and an N is cut from the front sheet.
 */
function markSvg(ink: string): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="${MARK_SIZE}" height="${MARK_SIZE}">` +
    '<defs>' +
    '<mask id="b"><rect width="64" height="64" fill="#fff"/><rect x="18.5" y="14.5" width="41" height="45" rx="11.5" fill="#000"/></mask>' +
    '<mask id="f"><rect width="64" height="64" fill="#fff"/>' +
    '<path d="M32 46V28.5L46 45.5V28" fill="none" stroke="#000" stroke-width="4.6" stroke-linecap="round" stroke-linejoin="round"/></mask>' +
    '</defs>' +
    `<g fill="${ink}">` +
    '<rect x="7" y="6" width="34" height="38" rx="9" mask="url(#b)"/>' +
    '<rect x="22" y="18" width="34" height="38" rx="9" mask="url(#f)"/>' +
    '</g></svg>'
  );
}

/** The minimal element shape satori lays out, so this file needs no JSX. */
interface Node {
  type: string;
  props: { style?: Record<string, string | number>; children?: Node | Node[] | string; src?: string; width?: number; height?: number };
}

const h = (type: string, props: Node['props']): Node => ({ type, props });

function lockup(ink: string): Node {
  return h('div', {
    style: { display: 'flex', alignItems: 'center', gap: MARK_GAP },
    children: [
      h('img', {
        src: `data:image/svg+xml;base64,${Buffer.from(markSvg(ink)).toString('base64')}`,
        width: MARK_SIZE,
        height: MARK_SIZE,
      }),
      h('div', {
        style: {
          fontFamily: 'Allo Round',
          fontSize: WORDMARK_SIZE,
          fontWeight: 700,
          letterSpacing: '-0.02em',
          lineHeight: 1,
          color: ink,
          // Allo's capitals sit a little high in the line box, as in the app's top bar; this centres the word on the mark.
          marginTop: 2,
        },
        children: copy.meta.appTitle,
      }),
    ],
  });
}

/** The layout shared by note and generic images: lockup at the top, one block of text at the bottom. */
function frame(ground: string, ink: string, text: string, size: number, leading: number, tracking: string): Node {
  return h('div', {
    style: {
      width: IMAGE_WIDTH,
      height: IMAGE_HEIGHT,
      display: 'flex',
      flexDirection: 'column',
      justifyContent: 'space-between',
      padding: `${MARGIN_Y}px ${MARGIN_X}px`,
      backgroundColor: ground,
    },
    children: [
      lockup(ink),
      h('div', {
        style: {
          display: 'flex',
          width: IMAGE_WIDTH - 2 * MARGIN_X,
          fontFamily: 'Allo',
          fontWeight: 700,
          fontSize: size,
          lineHeight: leading,
          letterSpacing: tracking,
          color: ink,
          textWrap: 'balance',
          wordBreak: 'break-word',
        },
        children: text,
      }),
    ],
  });
}

/** The element tree for a note's image; exported for tests. */
export function noteElement(preview: NotePreview): Node {
  const text = headline(imageName(preview.name));
  const fit = fitHeadline(text);
  return frame(preview.theme.ground.color, previewInk(preview.theme), text, fit.size, fit.leading, '-0.025em');
}

/** The element tree for the site's own image: the app's description on the Plain theme's white, sized like a note's headline. */
export function siteElement(): Node {
  const fit = fitHeadline(copy.meta.description);
  return frame('#FFFFFF', '#111114', copy.meta.description, fit.size, fit.leading, '-0.025em');
}

interface Fonts {
  bold: Buffer;
  round: Buffer;
}

let fonts: Promise<Fonts> | null = null;

function loadFonts(): Promise<Fonts> {
  fonts ??= Promise.all([
    readFile(path.join(FONT_DIR, 'Allo-Bold.ttf')),
    readFile(path.join(FONT_DIR, 'Allo-BoldRound.ttf')),
  ]).then(
    ([bold, round]) => ({ bold, round }),
    (error: unknown) => {
      fonts = null;
      throw error;
    },
  );
  return fonts;
}

/** Renders an element tree to a PNG of `width` by `height`. */
export async function renderPng(
  element: Node,
  width = IMAGE_WIDTH,
  height = IMAGE_HEIGHT,
): Promise<Uint8Array<ArrayBuffer>> {
  const [{ default: satori }, { Resvg }, { bold, round }] = await Promise.all([
    import('satori'),
    import('@resvg/resvg-js'),
    loadFonts(),
  ]);
  const svg = await satori(element as unknown as Parameters<typeof satori>[0], {
    width,
    height,
    fonts: [
      { name: 'Allo', data: bold, weight: 700, style: 'normal' },
      { name: 'Allo Round', data: round, weight: 700, style: 'normal' },
    ],
  });
  // Satori has already turned every glyph into a path, so resvg needs no fonts of its own.
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: width }, font: { loadSystemFonts: false } }).render().asPng();
  return new Uint8Array(png);
}
