import type { Theme } from './themes';

export interface ThemeBackdropProps {
  theme: Theme;
}

/**
 * A theme's full-bleed ground: its flat colour from the theme's custom
 * properties and, for a theme that has one, a static film grain. It fills the
 * nearest positioned ancestor (normally a `ThemeScope`), takes no part in
 * layout, ignores the pointer and is hidden from assistive technology. A card
 * sits on top of it, so the grain shows only on the ground around the card.
 */
export function ThemeBackdrop({ theme }: ThemeBackdropProps) {
  const { grain } = theme.ground;
  return (
    <div className="nb" aria-hidden="true">
      {grain !== null && <span className="nb-grain" style={{ opacity: grain }} />}
    </div>
  );
}
