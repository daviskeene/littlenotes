import type { ReactNode } from 'react';
import { IconContext } from '@phosphor-icons/react/dist/lib/context';
import { ICON_WEIGHT } from './iconWeight';

export { ICON_WEIGHT };

/*
 * The interface's icons are Phosphor, imported one file per icon (for
 * example `@phosphor-icons/react/dist/csr/Plus`) so only the icons in use
 * reach the bundle. Every icon draws at one weight, set once for the whole
 * app in iconWeight.ts. `fill` is used only where a filled glyph means
 * something: the selected item in the dock.
 */

/**
 * The icon sizes, in pixels, mirrored by `--ui-icon-*` in ui.css for icons
 * sized by their container: `sm` sits beside text in a button or a small
 * control, `md` fills an icon button, `lg` stands over a label in the dock.
 */
export const ICON_SIZE = { sm: 16, md: 20, lg: 22 } as const;

/*
 * Every icon is decoration beside a visible or accessible name, so each is
 * hidden from assistive technology by default; the context's extra props
 * are spread onto every icon's <svg>.
 */
const value = {
  weight: ICON_WEIGHT,
  size: '1em',
  mirrored: false,
  color: 'currentColor',
  'aria-hidden': true,
  focusable: false,
};

/** Gives every icon below it the interface weight. Rendered once, around the app. */
export function IconScope({ children }: { children: ReactNode }) {
  return <IconContext.Provider value={value}>{children}</IconContext.Provider>;
}
