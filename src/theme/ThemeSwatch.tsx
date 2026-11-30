import { useEffect, useRef, type CSSProperties } from 'react';
import { loadThemeFonts } from './fonts';
import { getTheme, type ThemeId } from './themes';
import { themeVars } from './vars';
import './swatch.css';

export interface ThemeSwatchProps {
  theme: ThemeId;
  /**
   * A few characters set in the theme's display face, such as the first
   * letters of the note's title; a type specimen when omitted.
   */
  sample?: string;
  className?: string;
  style?: CSSProperties;
}

/**
 * A theme in miniature for trays and gallery cards: its ground, its
 * surface, a sample in its display face over a few lines of its ink. It
 * mounts no note, runs no animation and is hidden from assistive technology,
 * so the control around it names the theme. It fills the width it is given
 * at a 3:4 ratio unless the caller sizes it otherwise. The display face loads
 * only once the swatch scrolls near the screen.
 */
export function ThemeSwatch({ theme: id, sample = 'Aa', className, style }: ThemeSwatchProps) {
  const theme = getTheme(id);
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') {
      loadThemeFonts(theme.id);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          loadThemeFonts(theme.id);
          observer.disconnect();
        }
      },
      { rootMargin: '200px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [theme.id]);

  return (
    <span
      ref={ref}
      className={`swatch${className ? ` ${className}` : ''}`}
      data-surface={theme.surface.kind}
      data-chrome={theme.chrome}
      style={{ ...themeVars(theme), ...style }}
      aria-hidden="true"
    >
      <span className="swatch__sheet">
        <span className="swatch__sample">{sample}</span>
        <span className="swatch__line" />
        <span className="swatch__line" />
        <span className="swatch__line swatch__line--short" />
      </span>
    </span>
  );
}
