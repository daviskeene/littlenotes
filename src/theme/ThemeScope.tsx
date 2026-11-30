import { useEffect, useLayoutEffect, type CSSProperties, type HTMLAttributes, type ReactNode } from 'react';
import { loadThemeFonts } from './fonts';
import { ThemeBackdrop } from './ThemeBackdrop';
import { getTheme, type ThemeId } from './themes';
import { themeVars } from './vars';
import './theme.css';

export interface ThemeScopeProps extends Omit<HTMLAttributes<HTMLDivElement>, 'children'> {
  /** The theme to draw; an unknown id draws the default. */
  theme: ThemeId;
  /**
   * `page` (the default) is a whole view: the backdrop is fixed to the
   * viewport behind everything, and the page's own colour and the browser's
   * theme colour follow the theme. `frame` is a preview inside another page:
   * the backdrop fills this element, which clips it, and fixed-position
   * descendants are held inside it too.
   */
  layout?: 'page' | 'frame';
  children?: ReactNode;
}

/** The colour the browser paints beyond the page, such as when iOS overscrolls, kept to the theme's. */
function usePageColour(colour: string, active: boolean): void {
  useLayoutEffect(() => {
    if (!active) return;
    const root = document.documentElement;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    const saved = { background: root.style.backgroundColor, meta: meta?.content };
    root.style.backgroundColor = colour;
    if (meta) meta.content = colour;
    return () => {
      root.style.backgroundColor = saved.background;
      if (meta && saved.meta !== undefined) meta.content = saved.meta;
    };
  }, [colour, active]);
}

/**
 * Draws `children` in a note theme: renders the theme's ground behind them
 * and sets every `--note-*` custom property (documented in `vars.ts`) on its
 * root element, along with `data-theme`, `data-surface` and `data-chrome`.
 * Chrome inside it switches to the material that reads over this theme.
 * It also starts loading the theme's typefaces.
 */
export function ThemeScope({
  theme: id,
  layout = 'page',
  className,
  style,
  children,
  ...rest
}: ThemeScopeProps) {
  const theme = getTheme(id);

  useEffect(() => {
    loadThemeFonts(theme.id);
  }, [theme.id]);

  usePageColour(theme.ground.color, layout === 'page');

  const vars: CSSProperties = { ...themeVars(theme), ...style };
  return (
    <div
      {...rest}
      className={`theme-scope theme-scope--${layout}${className ? ` ${className}` : ''}`}
      data-theme={theme.id}
      data-surface={theme.surface.kind}
      data-chrome={theme.chrome}
      style={vars}
    >
      <ThemeBackdrop theme={theme} />
      {children}
    </div>
  );
}
