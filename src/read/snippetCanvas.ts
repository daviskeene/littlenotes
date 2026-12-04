import { copy } from '../copy';
import { mix, withAlpha } from '../theme/color';
import { waitForThemeFonts } from '../theme/fonts';
import type { Theme, ThemeFont } from '../theme/themes';
import {
  computeSnippetLayout,
  SNIPPET_FORMATS,
  type SnippetFormat,
  type SnippetLayout,
  type SnippetMarks,
  type SnippetRun,
} from './snippet';

/**
 * Pure client-side Canvas 2D renderer for Note Snippet Cards.
 * Draws directly with the browser's Canvas 2D API — no third-party screenshot
 * libraries, no SVG foreignObject, no external requests — so it stays crisp at
 * 2x pixel density and works under the strict CSP in `vercel.json`.
 */

const UI_FONT_FAMILY = '"Allo", -apple-system, system-ui, "Segoe UI", Roboto, sans-serif';
const FONT_READY_TIMEOUT_MS = 1400;

export interface RenderSnippetOptions {
  theme: Theme;
  format: SnippetFormat;
  excerpt: string;
  excerptRuns?: readonly SnippetRun[];
  title: string;
  from: string;
  includeTitle: boolean;
  includeFrom: boolean;
  isQuote?: boolean;
}

function buildFont(font: ThemeFont, weight: number, sizePx: number, italic = false): string {
  return `${italic ? 'italic ' : ''}${weight} ${sizePx}px "${font.family}", ${font.fallback}`;
}

function buildBodyFont(theme: Theme, sizePx: number, marks?: SnippetMarks): string {
  return buildFont(theme.fonts.body, marks?.bold ? theme.body.strong : 400, sizePx, Boolean(marks?.italic));
}

/** Sets `ctx.letterSpacing` when supported by the browser (Chrome 99+, Safari 17.2+, Firefox 116+). */
function setLetterSpacing(ctx: CanvasRenderingContext2D, value: string): void {
  const extended = ctx as CanvasRenderingContext2D & { letterSpacing?: string };
  if ('letterSpacing' in extended) {
    extended.letterSpacing = value;
  }
}

function roundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  if (r <= 0) {
    ctx.rect(x, y, width, height);
    ctx.closePath();
    return;
  }
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

/** Deterministic film-grain tile matching `.nb-grain`, cached across renders. */
let cachedGrainTile: HTMLCanvasElement | null = null;

function grainTile(): HTMLCanvasElement | null {
  if (cachedGrainTile) return cachedGrainTile;
  if (typeof document === 'undefined') return null;
  const size = 128;
  const tile = document.createElement('canvas');
  tile.width = size;
  tile.height = size;
  const ctx = tile.getContext('2d');
  if (!ctx) return null;

  const image = ctx.createImageData(size, size);
  const data = image.data;
  // Deterministic xorshift32 PRNG so the grain never flickers between re-renders.
  let seed = 0x51a7c3d9;
  for (let i = 0; i < data.length; i += 4) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const v = seed & 255;
    // Slight warm tint matching the SVG feColorMatrix in theme.css.
    data[i] = Math.min(255, Math.round(v * 1.0));
    data[i + 1] = Math.min(255, Math.round(v * 0.96));
    data[i + 2] = Math.min(255, Math.round(v * 0.91));
    data[i + 3] = 210;
  }
  ctx.putImageData(image, 0, 0);
  cachedGrainTile = tile;
  return tile;
}

/**
 * Draws the app's mark (the two sheets with an N cut from the front one, as in
 * `public/favicon.svg` and the shell's wordmark) at `size` layout units, in
 * `color`. The cut-outs need `destination-out`, so the mark is composed on its
 * own layer at the target's device-pixel size and copied onto whole device
 * pixels, which keeps its edges as sharp as the type beside it.
 */
function drawLittleNotesMark(ctx: CanvasRenderingContext2D, x: number, y: number, size: number, color: string): void {
  const t = ctx.getTransform();
  const scale = Math.hypot(t.a, t.b);
  const px = Math.max(1, Math.round(size * scale));
  const layer = document.createElement('canvas');
  layer.width = px;
  layer.height = px;
  const mark = layer.getContext('2d');
  if (!mark) return;

  // The mark is drawn in its 64-unit viewBox.
  mark.scale(px / 64, px / 64);
  mark.fillStyle = color;

  // The back sheet, with the front sheet and a gap around it cut away.
  roundedRectPath(mark, 7, 6, 34, 38, 9);
  mark.fill();
  mark.globalCompositeOperation = 'destination-out';
  roundedRectPath(mark, 18.5, 14.5, 41, 45, 11.5);
  mark.fill();

  // The front sheet, with the N cut from it.
  mark.globalCompositeOperation = 'source-over';
  roundedRectPath(mark, 22, 18, 34, 38, 9);
  mark.fill();
  mark.globalCompositeOperation = 'destination-out';
  mark.beginPath();
  mark.moveTo(32, 46);
  mark.lineTo(32, 28.5);
  mark.lineTo(46, 45.5);
  mark.lineTo(46, 28);
  mark.lineWidth = 4.6;
  mark.lineCap = 'round';
  mark.lineJoin = 'round';
  mark.stroke();

  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(layer, Math.round(t.a * x + t.c * y + t.e), Math.round(t.b * x + t.d * y + t.f));
  ctx.restore();
}

/**
 * Waits for the note's theme fonts and the bundled Allo wordmark font so
 * Canvas 2D measures and draws with the exact faces of the note, including
 * bold and italic variants when the selected runs use them.
 */
export async function ensureSnippetFonts(theme: Theme, runs?: readonly SnippetRun[]): Promise<void> {
  if (typeof document === 'undefined' || !document.fonts) return;
  const loads: Promise<unknown>[] = [
    document.fonts.load(`700 16px "Allo"`),
    document.fonts.load(`400 16px "Allo"`),
  ];

  const bodyFamily = theme.fonts.body.family;
  const hasBold = Boolean(runs?.some((r) => r.marks?.bold));
  const hasItalic = Boolean(runs?.some((r) => r.marks?.italic));
  const hasBoldItalic = Boolean(runs?.some((r) => r.marks?.bold && r.marks?.italic));

  if (hasBold) loads.push(document.fonts.load(`${theme.body.strong} 16px "${bodyFamily}"`));
  if (hasItalic) loads.push(document.fonts.load(`italic 400 16px "${bodyFamily}"`));
  if (hasBoldItalic) loads.push(document.fonts.load(`italic ${theme.body.strong} 16px "${bodyFamily}"`));

  const loadFaces = Promise.all(loads).catch(() => undefined);

  const ready = Promise.all([waitForThemeFonts(theme.id, FONT_READY_TIMEOUT_MS), loadFaces, document.fonts.ready]).then(
    () => undefined,
  );

  let timer = 0;
  const timeout = new Promise<void>((resolve) => {
    timer = window.setTimeout(resolve, FONT_READY_TIMEOUT_MS);
  });
  await Promise.race([ready, timeout]);
  window.clearTimeout(timer);
}

/**
 * Draws the snippet card onto `canvas` at 2x resolution and returns the
 * computed layout. Call `ensureSnippetFonts(options.theme)` first when the
 * theme's fonts may not have settled yet.
 */
export function drawSnippetToCanvas(canvas: HTMLCanvasElement, options: RenderSnippetOptions): SnippetLayout {
  const { theme, format } = options;
  const spec = SNIPPET_FORMATS[format];
  const pixelWidth = spec.width * spec.scale;
  const pixelHeight = spec.height * spec.scale;

  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context is unavailable.');
  }

  ctx.save();
  ctx.scale(spec.scale, spec.scale);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';

  const measureTitle = (text: string, fontSize: number): number => {
    ctx.font = buildFont(theme.fonts.display, theme.title.weight, fontSize);
    setLetterSpacing(ctx, `${(theme.title.tracking * 0.6).toFixed(4)}em`);
    return ctx.measureText(text).width;
  };

  const measureBody = (text: string, fontSize: number, marks?: SnippetMarks): number => {
    ctx.font = buildBodyFont(theme, fontSize, marks);
    setLetterSpacing(ctx, '0px');
    return ctx.measureText(text).width;
  };

  const layout = computeSnippetLayout({
    theme,
    format,
    excerpt: options.excerpt,
    excerptRuns: options.excerptRuns,
    title: options.title,
    from: options.from,
    includeTitle: options.includeTitle,
    includeFrom: options.includeFrom,
    isQuote: options.isQuote,
    measureTitle,
    measureBody,
  });

  // 1. Flat ground colour.
  ctx.fillStyle = theme.ground.color;
  ctx.fillRect(0, 0, layout.width, layout.height);

  // 2. Subtle film grain when the theme uses grain (Riso, Grove).
  if (theme.ground.grain !== null && theme.ground.grain > 0) {
    const tile = grainTile();
    if (tile) {
      const pattern = ctx.createPattern(tile, 'repeat');
      if (pattern) {
        ctx.save();
        ctx.globalAlpha = theme.ground.grain;
        ctx.globalCompositeOperation = 'overlay';
        ctx.fillStyle = pattern;
        ctx.fillRect(0, 0, layout.width, layout.height);
        ctx.restore();
      }
    }
  }

  // 3. Surface: card (with subtle ground-tinted shadow), sheet (hairlined insert), or bare.
  if (layout.surfaceRect && theme.surface.kind !== 'bare') {
    const { x, y, width, height } = layout.surfaceRect;
    const tone = mix(theme.ground.color, '#000000', theme.chrome === 'dark' ? 1 : 0.6);

    if (theme.surface.kind === 'card') {
      ctx.save();
      ctx.shadowColor = withAlpha(tone, 0.34);
      ctx.shadowBlur = 24;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 10;
      roundedRectPath(ctx, x, y, width, height, layout.surfaceRadius);
      ctx.fillStyle = theme.surface.color;
      ctx.fill();
      ctx.restore();

      // Tight contact edge so the paper lifts crisply off the ground.
      ctx.save();
      roundedRectPath(ctx, x + 0.5, y + 0.5, width - 1, height - 1, Math.max(0, layout.surfaceRadius - 0.5));
      ctx.strokeStyle = withAlpha(tone, 0.14);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.fillStyle = theme.surface.color;
      ctx.fillRect(x, y, width, height);
      ctx.strokeStyle = withAlpha(theme.colors.ink, 0.16);
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 0.5, y + 0.5, width - 1, height - 1);
    }
  } else if (theme.ground.color.toUpperCase() === '#FFFFFF') {
    // Keep a pure-white card subtly defined against light feeds without looking boxed in.
    ctx.strokeStyle = withAlpha(theme.colors.ink, 0.08);
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, layout.width - 1, layout.height - 1);
  }

  // 4. Editorial accent rule above the snippet.
  ctx.fillStyle = theme.colors.accent;
  roundedRectPath(
    ctx,
    layout.accentBar.x,
    layout.accentBar.y,
    layout.accentBar.width,
    layout.accentBar.height,
    layout.accentBar.height / 2,
  );
  ctx.fill();

  // 5. Optional note title.
  if (layout.title) {
    ctx.fillStyle = theme.colors.title;
    ctx.font = buildFont(theme.fonts.display, theme.title.weight, layout.title.fontSize);
    setLetterSpacing(ctx, `${(theme.title.tracking * 0.6).toFixed(4)}em`);
    let y = layout.title.y + Math.round(layout.title.fontSize * 0.86);
    for (const line of layout.title.lines) {
      if (line) ctx.fillText(line, layout.title.x, y);
      y += layout.title.lineHeight;
    }
  }

  // 6. Optional left quote bar when the excerpt comes from a blockquote.
  if (layout.quoteBar) {
    ctx.fillStyle = withAlpha(theme.colors.accent, 0.45);
    roundedRectPath(
      ctx,
      layout.quoteBar.x,
      layout.quoteBar.y,
      layout.quoteBar.width,
      layout.quoteBar.height,
      layout.quoteBar.width / 2,
    );
    ctx.fill();
  }

  // 7. Snippet body text (preserving inline bold, italic, underline, and strikethrough).
  setLetterSpacing(ctx, '0px');
  const paragraphGap = Math.round(layout.body.lineHeight * 0.45);
  const lineThickness = Math.max(1, layout.body.fontSize * 0.062);
  const underlineOffset = Math.round(layout.body.fontSize * 0.14);
  const strikeOffset = -Math.round(layout.body.fontSize * 0.29);
  const underlineColor = withAlpha(theme.colors.ink, 0.72);
  const strikeColor = withAlpha(theme.colors.ink, 0.85);
  let bodyBaseline = layout.body.y + Math.round(layout.body.fontSize * 0.86);

  for (const styledLine of layout.body.styledLines) {
    if (styledLine.length === 0) {
      bodyBaseline += paragraphGap;
      continue;
    }
    let cursorX = layout.body.x;
    for (const run of styledLine) {
      ctx.font = buildBodyFont(theme, layout.body.fontSize, run.marks);
      ctx.fillStyle = theme.colors.ink;
      ctx.fillText(run.text, cursorX, bodyBaseline);
      const runWidth = ctx.measureText(run.text).width;

      if (run.marks?.underline) {
        ctx.fillStyle = underlineColor;
        ctx.fillRect(cursorX, bodyBaseline + underlineOffset, runWidth, lineThickness);
      }
      if (run.marks?.strike) {
        ctx.fillStyle = strikeColor;
        ctx.fillRect(cursorX, bodyBaseline + strikeOffset, runWidth, lineThickness);
      }

      cursorX += runWidth;
    }
    bodyBaseline += layout.body.lineHeight;
  }

  // 8. Optional sender attribution.
  if (layout.from) {
    ctx.fillStyle = theme.colors.title;
    ctx.font = buildFont(theme.fonts.display, theme.title.weight, layout.from.fontSize);
    setLetterSpacing(ctx, `${(theme.title.tracking * 0.5).toFixed(4)}em`);
    const fromBaseline = layout.from.y + Math.round(layout.from.fontSize * 0.85);
    ctx.fillText(layout.from.text, layout.from.x, fromBaseline);
  }

  // 9. Tasteful Little Notes colophon / watermark.
  const { footer } = layout;
  ctx.fillStyle = footer.ruleColor;
  ctx.fillRect(footer.x, footer.ruleY, footer.width, 1);

  // Same proportions as the shell's wordmark: the mark is about 1.45 times the type size, sits
  // 0.45em from it, and shares a centre line with the word's capitals.
  const markSize = Math.round(footer.wordmarkSize * 1.45);
  const markGap = Math.round(footer.wordmarkSize * 0.45);
  const markCentreY = footer.baselineY - footer.wordmarkSize * 0.35;
  drawLittleNotesMark(ctx, footer.x, markCentreY - markSize / 2, markSize, footer.wordmarkColor);

  ctx.fillStyle = footer.wordmarkColor;
  ctx.font = `700 ${footer.wordmarkSize}px ${UI_FONT_FAMILY}`;
  setLetterSpacing(ctx, '-0.015em');
  ctx.textAlign = 'left';
  ctx.fillText(copy.meta.appTitle, footer.x + markSize + markGap, footer.baselineY);

  ctx.fillStyle = footer.hostColor;
  ctx.font = `400 ${footer.hostSize}px ${UI_FONT_FAMILY}`;
  setLetterSpacing(ctx, '0px');
  ctx.textAlign = 'right';
  ctx.fillText(copy.snippet.watermarkHost, footer.x + footer.width, footer.baselineY);

  ctx.restore();
  return layout;
}

/** Encodes a canvas into a PNG Blob. */
export function canvasToPngBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Could not encode PNG image.'));
      },
      'image/png',
    );
  });
}

/** True when this browser supports writing a PNG image to the clipboard. */
export function canCopyPngImage(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    typeof navigator.clipboard?.write === 'function' &&
    typeof ClipboardItem !== 'undefined'
  );
}

/** True when this browser supports sharing a PNG file via the native Web Share API. */
export function canNativeSharePngImage(): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return false;
  }
  if (typeof File === 'undefined') return false;
  try {
    const probe = new File([new Uint8Array([0])], copy.snippet.fileName, { type: 'image/png' });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

/** Copies the rendered canvas PNG to the clipboard while preserving Safari user-activation timing. */
export async function copyCanvasToClipboard(canvas: HTMLCanvasElement): Promise<void> {
  if (!canCopyPngImage()) throw new Error('Clipboard image copy is unavailable.');
  const blobPromise = canvasToPngBlob(canvas);
  try {
    const item = new ClipboardItem({ 'image/png': blobPromise });
    await navigator.clipboard.write([item]);
  } catch (error) {
    // Older Chromium versions reject Promise values inside ClipboardItem synchronously with TypeError.
    if (error instanceof TypeError) {
      const blob = await blobPromise;
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      return;
    }
    throw error;
  }
}

/** Downloads the rendered canvas as a high-DPI PNG file. */
export async function downloadCanvasAsPng(canvas: HTMLCanvasElement, filename: string = copy.snippet.fileName): Promise<void> {
  const blob = await canvasToPngBlob(canvas);
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener';
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Shares the rendered canvas PNG via the OS share sheet when supported. */
export async function shareCanvasAsPng(
  canvas: HTMLCanvasElement,
  filename: string = copy.snippet.fileName,
  title: string = copy.meta.appTitle,
): Promise<'shared' | 'cancelled'> {
  const blob = await canvasToPngBlob(canvas);
  const file = new File([blob], filename, { type: 'image/png' });
  try {
    await navigator.share({ files: [file], title });
    return 'shared';
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return 'cancelled';
    throw error;
  }
}
