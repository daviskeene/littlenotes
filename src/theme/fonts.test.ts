import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUNDLED_FAMILIES, themeFontsHref } from './fonts';
import { DEFAULT_THEME, getTheme, THEMES } from './themes';

describe('theme fonts', () => {
  it('sets Plain, the default theme, entirely in Allo, the app’s own typeface', () => {
    expect(DEFAULT_THEME.fonts.display.family).toBe('Allo');
    expect(DEFAULT_THEME.fonts.body.family).toBe('Allo');
    expect(DEFAULT_THEME.fonts.display.query).toBeNull();
    expect(DEFAULT_THEME.fonts.body.query).toBeNull();
  });

  it('names only bundled families for fonts with no Google Fonts query', () => {
    for (const theme of THEMES) {
      for (const font of [theme.fonts.display, theme.fonts.body]) {
        if (font.query === null) expect(BUNDLED_FAMILIES, `${theme.id}: ${font.family}`).toContain(font.family);
        else expect(font.query.startsWith(font.family.replace(/ /g, '+')), `${theme.id}: ${font.query}`).toBe(true);
      }
    }
  });

  it('requests no stylesheet for a theme whose fonts are all bundled', () => {
    expect(themeFontsHref(getTheme('plain'))).toBeNull();
  });

  it('requests one Google Fonts stylesheet per theme otherwise, without repeating a family', () => {
    for (const theme of THEMES.filter((t) => t.fonts.display.query !== null || t.fonts.body.query !== null)) {
      const href = themeFontsHref(theme);
      expect(href, theme.id).toMatch(/^https:\/\/fonts\.googleapis\.com\/css2\?family=.+&display=swap$/);
      const families = new URL(href as string).searchParams.getAll('family');
      expect(new Set(families).size, theme.id).toBe(families.length);
    }
    const pop = new URL(themeFontsHref(getTheme('pop')) as string);
    expect(pop.searchParams.getAll('family')).toHaveLength(1);
  });

  it('requests exactly the faces each theme draws: its title, and body text in roman, bold, italic and bold italic', () => {
    const families = (id: string) => new URL(themeFontsHref(getTheme(id)) as string).searchParams.getAll('family');
    expect(families('riso')).toEqual(['Caprasimo', 'Karla:ital,wght@0,400;0,600;1,400;1,600']);
    expect(families('pop')).toEqual(['Archivo:ital,wdth,wght@0,75..100,400..800;1,100,400..700']);
    expect(families('blush')).toEqual([
      'Newsreader:opsz,wght@6..72,400',
      'Source Sans 3:ital,wght@0,400;0,600;1,400;1,600',
    ]);
    expect(families('grove')).toEqual(['Young Serif', 'Literata:ital,wght@0,400;0,600;1,400;1,600']);
    expect(families('liner')).toEqual(['Schibsted Grotesk:wght@700', 'IBM Plex Mono:ital,wght@0,400;0,600;1,400;1,600']);
    expect(families('sunroom')).toEqual([
      'Fraunces:opsz,wght@9..144,600',
      'Plus Jakarta Sans:ital,wght@0,400;0,600;1,400;1,600',
    ]);
    expect(families('cobalt')).toEqual([
      'Bricolage Grotesque:opsz,wght@12..96,700',
      'DM Sans:ital,wght@0,400;0,600;1,400;1,600',
    ]);
    expect(families('matcha')).toEqual(['Instrument Serif', 'Work Sans:ital,wght@0,400;0,600;1,400;1,600']);
    expect(families('afterhours')).toEqual([
      'Piazzolla:opsz,wght@8..30,500',
      'Atkinson Hyperlegible Next:ital,wght@0,400;0,600;1,400;1,600',
    ]);
    expect(families('velvet')).toEqual([
      'Cormorant Garamond:wght@600',
      'Figtree:ital,wght@0,400;0,600;1,400;1,600',
    ]);
    expect(families('tide')).toEqual(['Syne:wght@700', 'Lora:ital,wght@0,400;0,600;1,400;1,600']);
  });

  it('asks a body face only for the weights the theme draws: regular and its bold', () => {
    for (const theme of THEMES) {
      const { body, display } = theme.fonts;
      if (body.query === null || body.family === display.family) continue;
      const weights = new Set(body.query.split('@')[1].split(';').map((tuple) => tuple.split(',').at(-1)));
      expect([...weights].sort(), theme.id).toEqual(['400', String(theme.body.strong)].sort());
    }
  });

  it('asks a display face for the title weight, or for nothing when the family has one style', () => {
    for (const theme of THEMES) {
      const { display, body } = theme.fonts;
      if (display.query === null || display.family === body.family) continue;
      if (!display.query.includes('@')) continue;
      const weights = display.query.split('@')[1].split(';').map((tuple) => tuple.split(',').at(-1));
      expect(weights, theme.id).toEqual([String(theme.title.weight)]);
    }
  });

  it('gives every theme font a fallback stack ending in a generic family', () => {
    for (const theme of THEMES) {
      for (const font of [theme.fonts.display, theme.fonts.body]) {
        expect(font.fallback, theme.id).toMatch(/(sans-serif|serif|monospace)$/);
      }
    }
  });

  it('bundles an Allo family that is declared by the subset stylesheet the app imports', () => {
    const css = readFileSync(new URL('../fonts/allo/allo.css', import.meta.url), 'utf8');
    for (const family of BUNDLED_FAMILIES) expect(css).toContain(`font-family: "${family}"`);
    // The variable font, since the chrome's roundness tokens need its ROND axis, split by unicode-range.
    expect(css).toContain('AlloVariable-latin.woff2');
    expect(css).toContain('AlloVariable-rest.woff2');
    expect(css.match(/unicode-range:/g)?.length).toBe(css.match(/@font-face/g)?.length);
    expect(css).toContain('font-display: swap');
  });

  it('keeps every character the interface writes in the Latin file Allo is preloaded from', () => {
    const css = readFileSync(new URL('../fonts/allo/allo.css', import.meta.url), 'utf8');
    const latin = css.split('@font-face').find((face) => face.includes('AlloVariable-latin.woff2'));
    const ranges = (latin?.match(/unicode-range: ([^;]+);/)?.[1] ?? '').split(', ').map((range) => {
      const [from, to = from] = range.replace('U+', '').split('-');
      return [parseInt(from, 16), parseInt(to, 16)] as const;
    });
    const copy = readFileSync(new URL('../copy.ts', import.meta.url), 'utf8');
    const used = new Set([...copy].map((char) => char.codePointAt(0) ?? 0).filter((cp) => cp >= 0x20 && cp !== 0x7f));
    const missing = [...used].filter((cp) => !ranges.some(([from, to]) => cp >= from && cp <= to));
    expect(missing.map((cp) => `U+${cp.toString(16).toUpperCase()}`)).toEqual([]);
  });
});
