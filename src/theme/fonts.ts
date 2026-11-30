import { getTheme, type Theme, type ThemeId } from './themes';

/**
 * Loads a theme's typefaces, only when a theme is shown.
 *
 * Most themes' families come from Google Fonts, in one stylesheet per theme,
 * requested with `display=swap`: text is drawn in the fallback until the
 * theme's face arrives, then in the face, however long it takes. Where a note
 * is first seen, the view holds its text back for a moment (`useFontsReady`,
 * through `waitForThemeFonts`) so that on a normal connection it is first
 * seen in its own type and nothing visibly changes.
 *
 * `swap` rather than `fallback` because a face's display period belongs to
 * the page, not to one view: with `fallback`, a face that takes longer than
 * about three seconds, as on a slow connection with a gallery of themes
 * loading at once, stays in the fallback in every view of that theme until
 * the page is reloaded, even after it has arrived.
 *
 * The app's own typeface, Allo, is bundled instead: `main.tsx` imports its
 * `@font-face` rules and `preloadAllo` in vite.config.ts preloads the file, because the chrome
 * draws with it on every page. A theme that uses it (Plain) has nothing to
 * request, but `waitForThemeFonts` still waits for it like any other face.
 */

const GOOGLE_FONTS_CSS = 'https://fonts.googleapis.com/css2';

/** Families declared by the app's own stylesheets; a theme font with a null `query` must be one of these. */
export const BUNDLED_FAMILIES: readonly string[] = ['Allo'];

/**
 * The Google Fonts stylesheet URL for every family `theme` uses, or null when
 * all of them are bundled with the app.
 */
export function themeFontsHref(theme: Theme): string | null {
  const queries = [...new Set([theme.fonts.display.query, theme.fonts.body.query])].filter(
    (query): query is string => query !== null,
  );
  if (queries.length === 0) return null;
  return `${GOOGLE_FONTS_CSS}?${queries.map((query) => `family=${query}`).join('&')}&display=swap`;
}

/** The stylesheet load for each URL requested in this page, settled once its `@font-face` rules exist. */
const stylesheets = new Map<string, Promise<void>>();

function requestStylesheet(href: string | null): Promise<void> {
  if (href === null) return Promise.resolve();
  const existing = stylesheets.get(href);
  if (existing) return existing;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  // A stylesheet that fails to load leaves the fallback faces, which is acceptable, so both outcomes settle it.
  const loaded = new Promise<void>((resolve) => {
    link.addEventListener('load', () => resolve(), { once: true });
    link.addEventListener('error', () => resolve(), { once: true });
  });
  document.head.append(link);
  stylesheets.set(href, loaded);
  return loaded;
}

/**
 * Starts loading the typefaces of theme `id`, once per page however often it
 * is called. Rendering never waits on it; text falls back as described above.
 */
export function loadThemeFonts(id: ThemeId): void {
  if (typeof document === 'undefined') return;
  void requestStylesheet(themeFontsHref(getTheme(id)));
}

/** How long `waitForThemeFonts` waits by default before giving up, in ms. */
export const FONT_WAIT_MS = 1200;

/**
 * Resolves once the title and body faces of theme `id` are ready to draw, or
 * after `timeoutMs`, whichever is first; true means the faces arrived. It
 * starts the load itself, so the reader can call it the moment it knows the
 * theme and reveal the note when it resolves. It never rejects.
 */
export async function waitForThemeFonts(id: ThemeId, timeoutMs: number = FONT_WAIT_MS): Promise<boolean> {
  if (typeof document === 'undefined' || !document.fonts) return false;
  const theme = getTheme(id);
  const ready = (async () => {
    await requestStylesheet(themeFontsHref(theme));
    const { display, body } = theme.fonts;
    const title = `${theme.title.weight} ${theme.title.size}px "${display.family}"`;
    const text = `${theme.body.size}px "${body.family}"`;
    const faces = await Promise.all([document.fonts.load(title), document.fonts.load(text)]);
    return faces.every((list) => list.length > 0);
  })().catch(() => false);
  let timer = 0;
  const timeout = new Promise<boolean>((resolve) => {
    timer = window.setTimeout(() => resolve(false), timeoutMs);
  });
  const result = await Promise.race([ready, timeout]);
  window.clearTimeout(timer);
  return result;
}
