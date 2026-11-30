import { useEffect, useState } from 'react';
import { waitForThemeFonts } from './fonts';
import type { ThemeId } from './ids';

/**
 * How long a note's text is held back for its theme's typefaces, on the
 * friend's page and on home's cards. On a normal connection the faces arrive
 * well inside it, so the note is first seen in its own type; on a slow one
 * the text appears in the fallback face at this point rather than keeping
 * anyone waiting, and changes to the theme's face when it arrives.
 */
export const FONT_HOLD_MS = 700;

/** Themes whose faces have already been waited for in this page, so coming back to one never waits again. */
const settled = new Set<ThemeId>();

/**
 * False until theme `id`'s typefaces are ready or `FONT_HOLD_MS` has passed,
 * whichever comes first; always true for a theme already settled in this page.
 */
export function useFontsReady(id: ThemeId): boolean {
  const [readyFor, setReadyFor] = useState<ThemeId | null>(() => (settled.has(id) ? id : null));

  useEffect(() => {
    if (settled.has(id)) {
      setReadyFor(id);
      return;
    }
    let live = true;
    void waitForThemeFonts(id, FONT_HOLD_MS).then(() => {
      settled.add(id);
      if (live) setReadyFor(id);
    });
    return () => {
      live = false;
    };
  }, [id]);

  return readyFor === id || settled.has(id);
}
