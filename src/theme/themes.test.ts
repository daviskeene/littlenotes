import { describe, expect, it } from 'vitest';
import { copy } from '../copy';
import { contrast, luminance } from './color';
import { DEFAULT_THEME, getTheme, textGround, THEME_ALIASES, THEME_IDS, THEMES } from './themes';
import { themeVars } from './vars';

/** WCAG AA for text of any size, which every pairing in a note meets, the title and the accent's label included. */
const TEXT_MIN = 4.5;
/** WCAG AA for parts of the interface that are not text: the caret, a selected outline, the play button's disc. */
const GRAPHIC_MIN = 3;

describe('theme registry', () => {
  it('has exactly one theme and copy name for every id, and plain is the default', () => {
    expect(THEMES.map((theme) => theme.id).sort()).toEqual([...THEME_IDS].sort());
    expect(Object.keys(copy.themes).sort()).toEqual([...THEME_IDS].sort());
    for (const id of THEME_IDS) {
      expect(copy.themes[id].trim().length, id).toBeGreaterThan(0);
    }
    expect(DEFAULT_THEME.id).toBe('plain');
  });

  it('falls back to plain for an unknown or missing id', () => {
    expect(getTheme('afterhours').id).toBe('afterhours');
    expect(getTheme('neon').id).toBe('plain');
    expect(getTheme(undefined).id).toBe('plain');
    expect(getTheme('constructor').id).toBe('plain');
  });

  it('draws every retired id in its successor', () => {
    expect(Object.fromEntries([...THEME_ALIASES].map(([old]) => [old, getTheme(old).id]))).toEqual({
      fizz: 'riso',
      goof: 'pop',
      petal: 'blush',
      sunfade: 'grove',
      marmalade: 'grove',
      night: 'afterhours',
    });
  });

  it('never lets a retired id shadow a current one, or point at a theme that does not exist', () => {
    for (const [old, successor] of THEME_ALIASES) {
      expect(THEME_IDS as readonly string[], old).not.toContain(old);
      expect(THEME_IDS, old).toContain(successor);
    }
  });
});

describe('theme set', () => {
  const families = THEMES.map((theme) => [theme.id, new Set([theme.fonts.display.family, theme.fonts.body.family])] as const);

  it('never shares a typeface between two themes', () => {
    const owner = new Map<string, string>();
    for (const [id, set] of families) {
      for (const family of set) {
        expect(owner.get(family), `${family} in ${id}`).toBeUndefined();
        owner.set(family, id);
      }
    }
  });

  it('puts the words on a card in at most two themes', () => {
    expect(THEMES.filter((theme) => theme.surface.kind === 'card').length).toBeLessThanOrEqual(2);
  });

  it('sets no title in italic, and requests no italic display face', () => {
    for (const theme of THEMES) {
      const { display, body } = theme.fonts;
      // A theme whose title and body share a family may request italics for the body.
      if (display.query !== null && display.family !== body.family) {
        expect(display.query, theme.id).not.toMatch(/ital/);
      }
      expect(theme.title.variation, theme.id).not.toMatch(/slnt|ital/);
    }
  });

  it('gives the dark chrome to a theme whose words sit on a dark colour, and the light chrome to every other', () => {
    for (const theme of THEMES) {
      expect(theme.chrome, theme.id).toBe(luminance(textGround(theme)) < 0.18 ? 'dark' : 'light');
    }
  });
});

describe.each(THEMES.map((theme) => [theme.id, theme] as const))('%s contrast', (_id, theme) => {
  const ground = textGround(theme);
  const vars = themeVars(theme);

  it.each([
    ['body text', theme.colors.ink],
    ['the title', theme.colors.title],
    ['links', theme.colors.link],
  ])(`keeps %s at ${TEXT_MIN}:1 or more on the ground it sits on`, (_name, color) => {
    expect(contrast(color, ground), `${color} on ${ground}`).toBeGreaterThanOrEqual(TEXT_MIN);
  });

  it(`keeps text on the accent, such as the closed note's button, at ${TEXT_MIN}:1 or more`, () => {
    expect(contrast(theme.colors.onAccent, theme.colors.accent)).toBeGreaterThanOrEqual(TEXT_MIN);
  });

  it(`keeps the accent itself at ${GRAPHIC_MIN}:1 or more on the ground, for the caret and the play button`, () => {
    expect(contrast(theme.colors.accent, ground)).toBeGreaterThanOrEqual(GRAPHIC_MIN);
  });

  it(`keeps the reader's colophon on the page's own colour at ${TEXT_MIN}:1 or more`, () => {
    for (const name of ['--note-on-backdrop', '--note-on-backdrop-soft'] as const) {
      expect(contrast(vars[name], theme.ground.color), name).toBeGreaterThanOrEqual(TEXT_MIN);
    }
  });
});
