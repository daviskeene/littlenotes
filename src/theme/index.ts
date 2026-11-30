/**
 * Note themes: the registry, the scope that draws a note in a theme, a
 * swatch for choosing one, and font loading. The CSS custom properties every
 * note component styles itself from are documented in `vars.ts`.
 */
export {
  DEFAULT_THEME,
  DEFAULT_THEME_ID,
  THEMES,
  THEME_ALIASES,
  THEME_IDS,
  getTheme,
  isThemeId,
  parseThemeId,
  resolveThemeId,
  textGround,
  type ChromeTone,
  type Surface,
  type SurfaceKind,
  type Theme,
  type ThemeFont,
  type ThemeId,
  type ThemeMood,
} from './themes';
export { ThemeScope, type ThemeScopeProps } from './ThemeScope';
export { ThemeBackdrop, type ThemeBackdropProps } from './ThemeBackdrop';
export { ThemeSwatch, type ThemeSwatchProps } from './ThemeSwatch';
export { FONT_WAIT_MS, loadThemeFonts, themeFontsHref, waitForThemeFonts } from './fonts';
export { ON_BACKDROP_SOFT_ALPHA, onBackdrop, themeVars, type NoteVar } from './vars';
