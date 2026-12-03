import { DEFAULT_THEME_ID, parseThemeId, type ThemeId } from './ids.js';

export {
  DEFAULT_THEME_ID,
  THEME_ALIASES,
  THEME_IDS,
  isThemeId,
  parseThemeId,
  resolveThemeId,
  type ThemeId,
} from './ids.js';

/**
 * Every note theme, as data. A theme is the whole look a friend sees when
 * they open a note: the flat ground behind it, the typefaces of its title and
 * body, its ink and accent colours, the surface the words sit on, and how its
 * photos are framed. Nothing outside this file knows what any one theme looks
 * like; `ThemeScope` turns a theme into the CSS custom properties listed in
 * `vars.ts`, and every note component styles itself from those.
 *
 * The set is held to a few rules, checked by `themes.test.ts`: every ground
 * is one flat colour, no two themes share a typeface, no title is italic, at
 * most two themes put the words on a card, and every pairing of text and the
 * colour under it reaches 4.5:1. Colours are hex so the test can check them
 * from the data alone.
 */

/** What a theme is for, as a writer would choose it. */
export type ThemeMood =
  | 'plain'
  | 'celebratory'
  | 'funny'
  | 'tender'
  | 'grateful'
  | 'sharing'
  | 'warm'
  | 'fresh'
  | 'calm'
  | 'late'
  | 'intimate'
  | 'coastal';

/**
 * Whether the app's chrome (bars, dock, trays) over this theme is the light or
 * the dark material. It follows the ground's luminance, so controls stay
 * legible and never glare against a dark note.
 */
export type ChromeTone = 'light' | 'dark';

/** A typeface as one theme uses it. */
export interface ThemeFont {
  /** The family name used in `font-family`. */
  family: string;
  /**
   * The `family=` value for the Google Fonts CSS2 API, naming only the axes,
   * weights and styles this theme draws, such as
   * `Karla:ital,wght@0,400;0,600;1,400;1,600`; or null for a family the app
   * bundles itself (see `BUNDLED_FAMILIES` in `fonts.ts`), which every page
   * already declares.
   */
  query: string | null;
  /** Local faces used while the font loads and if it never does, chosen to hold the same width. */
  fallback: string;
}

/**
 * What the words sit on. `card` is an opaque piece of paper laid on the
 * ground, with its own colour, corners and a shadow; `sheet` is a flat,
 * square-cornered insert edged with a hairline and casting no shadow; `bare`
 * sets the text straight on the ground.
 */
export type Surface =
  | { kind: 'card'; color: string; radius: number }
  | { kind: 'sheet'; color: string }
  | { kind: 'bare' };

export type SurfaceKind = Surface['kind'];

export interface Theme {
  id: ThemeId;
  mood: ThemeMood;
  chrome: ChromeTone;
  ground: {
    /** The one flat colour behind the note, which is also the page's colour. */
    color: string;
    /** Opacity of a static film grain over the ground, or null for none. */
    grain: number | null;
  };
  surface: Surface;
  fonts: {
    display: ThemeFont;
    body: ThemeFont;
  };
  /** The title, headings and the sender's name, set upright in the display face. */
  title: {
    /** Size in px on a wide screen; narrower screens scale it down. */
    size: number;
    weight: number;
    /** Line height as a multiple of the size. */
    leading: number;
    /** Letter spacing in em; negative for large display type. */
    tracking: number;
    /** `font-variation-settings` for axes `font-weight` does not reach, such as width, or 'normal'. */
    variation: string;
  };
  body: {
    /** Size in px on a wide screen. */
    size: number;
    /** Line height as a multiple of the size. */
    leading: number;
    /** Weight of bold text, since some faces are heavy at 700. */
    strong: number;
  };
  colors: {
    /** Body text. */
    ink: string;
    /** The title and the sender's name. */
    title: string;
    /** Links in the body. */
    link: string;
    /** The note's one bright colour: the song's play button, selection, the editor's caret, the closed note's button. */
    accent: string;
    /** Icons and text drawn on `accent`. */
    onAccent: string;
  };
  photo: {
    /** Corner radius in px of a photo in the text. */
    radius: number;
    /**
     * The border of a photo placed freely on the page, like a print: its
     * colour and outer corner radius, or null to show the photo unframed
     * with `radius` corners.
     */
    print: { color: string; radius: number } | null;
  };
}

/** System faces close to Allo's width, for while it loads and if it never does. */
const ALLO_FALLBACK = '-apple-system, system-ui, "Segoe UI", Roboto, sans-serif';
const SANS_FALLBACK = '-apple-system, "Helvetica Neue", Arial, sans-serif';
const SERIF_FALLBACK = 'Georgia, "Times New Roman", serif';

/**
 * The themes, in the order a writer is offered them. Each is described by
 * what it is for and the one thing that makes it itself.
 */
export const THEMES: readonly Theme[] = [
  /*
   * Plain: white, Allo in two weights, one cobalt for links and the accent.
   * The note as a clean sheet, for when the words should carry everything.
   * Allo is also the app's own typeface, so a Plain note reads as part of the
   * app, and its friendly roundness keeps a sheet with no decoration from
   * feeling cold.
   */
  {
    id: 'plain',
    mood: 'plain',
    chrome: 'light',
    ground: { color: '#FFFFFF', grain: null },
    surface: { kind: 'bare' },
    fonts: {
      display: { family: 'Allo', query: null, fallback: ALLO_FALLBACK },
      body: { family: 'Allo', query: null, fallback: ALLO_FALLBACK },
    },
    title: { size: 52, weight: 700, leading: 1.06, tracking: -0.014, variation: 'normal' },
    body: { size: 18, leading: 1.6, strong: 600 },
    colors: { ink: '#1E1E22', title: '#111114', link: '#2447C2', accent: '#2447C2', onAccent: '#FFFFFF' },
    photo: { radius: 10, print: null },
  },

  /*
   * Riso, for birthdays and big news: a sheet of warm white paper on matte
   * ultramarine with a fine grain, like a risograph print, and a fat,
   * friendly Caprasimo title in signal red. Free photos get white print
   * borders, so a page of them looks pinned up.
   */
  {
    id: 'riso',
    mood: 'celebratory',
    chrome: 'light',
    ground: { color: '#2044B8', grain: 0.1 },
    surface: { kind: 'card', color: '#FAF8F4', radius: 4 },
    fonts: {
      display: { family: 'Caprasimo', query: 'Caprasimo', fallback: `"Cooper Black", ${SERIF_FALLBACK}` },
      body: { family: 'Karla', query: 'Karla:ital,wght@0,400;0,600;1,400;1,600', fallback: SANS_FALLBACK },
    },
    title: { size: 54, weight: 400, leading: 1.02, tracking: -0.015, variation: 'normal' },
    body: { size: 18, leading: 1.62, strong: 600 },
    colors: { ink: '#182040', title: '#B9261C', link: '#1B3CA8', accent: '#B9261C', onAccent: '#FFFFFF' },
    photo: { radius: 4, print: { color: '#FFFFFF', radius: 3 } },
  },

  /*
   * Pop, for funny recaps and inside jokes: solid marigold with navy type set
   * straight on it, the title in Archivo squeezed to three quarters width and
   * heavy, so it lands like a punchline. The body is the same family at its
   * normal width.
   */
  {
    id: 'pop',
    mood: 'funny',
    chrome: 'light',
    ground: { color: '#F2C047', grain: null },
    surface: { kind: 'bare' },
    fonts: {
      display: {
        family: 'Archivo',
        query: 'Archivo:ital,wdth,wght@0,75..100,400..800;1,100,400..700',
        fallback: '"Arial Narrow", "Helvetica Neue", Arial, sans-serif',
      },
      body: {
        family: 'Archivo',
        query: 'Archivo:ital,wdth,wght@0,75..100,400..800;1,100,400..700',
        fallback: SANS_FALLBACK,
      },
    },
    title: { size: 64, weight: 800, leading: 0.98, tracking: -0.02, variation: '"wdth" 75' },
    body: { size: 18, leading: 1.58, strong: 700 },
    colors: { ink: '#161B3B', title: '#161B3B', link: '#6E180B', accent: '#161B3B', onAccent: '#F2C047' },
    photo: { radius: 6, print: { color: '#FFFFFF', radius: 4 } },
  },

  /*
   * Blush, for thinking of someone: dusty rose with the words set straight on
   * it, and Newsreader's upright title at its display optical size, quiet and
   * close, over Source Sans 3 for the letter itself.
   */
  {
    id: 'blush',
    mood: 'tender',
    chrome: 'light',
    ground: { color: '#EBD6DA', grain: null },
    surface: { kind: 'bare' },
    fonts: {
      display: { family: 'Newsreader', query: 'Newsreader:opsz,wght@6..72,400', fallback: SERIF_FALLBACK },
      body: {
        family: 'Source Sans 3',
        query: 'Source+Sans+3:ital,wght@0,400;0,600;1,400;1,600',
        fallback: SANS_FALLBACK,
      },
    },
    title: { size: 58, weight: 400, leading: 1.04, tracking: -0.015, variation: 'normal' },
    body: { size: 18, leading: 1.66, strong: 600 },
    colors: { ink: '#331422', title: '#42162A', link: '#861F47', accent: '#8F224C', onAccent: '#FFFFFF' },
    photo: { radius: 12, print: null },
  },

  /*
   * Grove, for thank-yous, trips and notes full of photos: a square-cornered
   * sheet of archival bone on muted olive-sage under a static grain, with a
   * rust Young Serif title over Literata, a serif made for long reading.
   * Free photos get warm-white print borders, like an album page.
   */
  {
    id: 'grove',
    mood: 'grateful',
    chrome: 'light',
    ground: { color: '#5C6F5B', grain: 0.14 },
    surface: { kind: 'card', color: '#F7F3EA', radius: 2 },
    fonts: {
      display: { family: 'Young Serif', query: 'Young+Serif', fallback: SERIF_FALLBACK },
      body: { family: 'Literata', query: 'Literata:ital,wght@0,400;0,600;1,400;1,600', fallback: SERIF_FALLBACK },
    },
    title: { size: 52, weight: 400, leading: 1.08, tracking: -0.012, variation: 'normal' },
    body: { size: 18.5, leading: 1.64, strong: 600 },
    colors: { ink: '#27221B', title: '#8B3814', link: '#8B3814', accent: '#983B14', onAccent: '#FFFFFF' },
    photo: { radius: 2, print: { color: '#FFFDF8', radius: 2 } },
  },

  /*
   * Liner, for sharing songs, recommendations and links: a flat, hairlined
   * insert of paler slate on cool slate, like the notes slipped into a record
   * sleeve, with a tight Schibsted Grotesk title and IBM Plex Mono for the
   * text. The insert is a shade off white, so embedded posts and players
   * still sit on it as white cards.
   */
  {
    id: 'liner',
    mood: 'sharing',
    chrome: 'light',
    ground: { color: '#DDE6EC', grain: null },
    surface: { kind: 'sheet', color: '#F1F5F8' },
    fonts: {
      display: {
        family: 'Schibsted Grotesk',
        query: 'Schibsted+Grotesk:wght@700',
        fallback: '"Helvetica Neue", Arial, sans-serif',
      },
      body: {
        family: 'IBM Plex Mono',
        query: 'IBM+Plex+Mono:ital,wght@0,400;0,600;1,400;1,600',
        fallback: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
      },
    },
    title: { size: 52, weight: 700, leading: 1.04, tracking: -0.02, variation: 'normal' },
    body: { size: 15.5, leading: 1.66, strong: 600 },
    colors: { ink: '#161E24', title: '#10171C', link: '#0D5C38', accent: '#0E633D', onAccent: '#FFFFFF' },
    photo: { radius: 4, print: null },
  },

  /*
   * Sunroom, for warm catch-ups and sunny afternoons: buttercream linen set
   * straight on the page, a soft Fraunces title in burnt sienna over Plus
   * Jakarta Sans in deep espresso. Free photos get warm-cream print borders.
   */
  {
    id: 'sunroom',
    mood: 'warm',
    chrome: 'light',
    ground: { color: '#FAF0D7', grain: null },
    surface: { kind: 'bare' },
    fonts: {
      display: { family: 'Fraunces', query: 'Fraunces:opsz,wght@9..144,600', fallback: SERIF_FALLBACK },
      body: {
        family: 'Plus Jakarta Sans',
        query: 'Plus+Jakarta+Sans:ital,wght@0,400;0,600;1,400;1,600',
        fallback: SANS_FALLBACK,
      },
    },
    title: { size: 56, weight: 600, leading: 1.03, tracking: -0.02, variation: 'normal' },
    body: { size: 17.5, leading: 1.64, strong: 600 },
    colors: { ink: '#2C1E14', title: '#7A2F11', link: '#8C3612', accent: '#A84014', onAccent: '#FFFFFF' },
    photo: { radius: 8, print: { color: '#FFFDF7', radius: 4 } },
  },

  /*
   * Cobalt, for crisp updates and fresh starts: powder-blue stationery with
   * an expressive Bricolage Grotesque title in deep navy, DM Sans for the
   * body, and a punchy vermilion accent.
   */
  {
    id: 'cobalt',
    mood: 'fresh',
    chrome: 'light',
    ground: { color: '#E4ECFA', grain: null },
    surface: { kind: 'bare' },
    fonts: {
      display: {
        family: 'Bricolage Grotesque',
        query: 'Bricolage+Grotesque:opsz,wght@12..96,700',
        fallback: SANS_FALLBACK,
      },
      body: {
        family: 'DM Sans',
        query: 'DM+Sans:ital,wght@0,400;0,600;1,400;1,600',
        fallback: SANS_FALLBACK,
      },
    },
    title: { size: 56, weight: 700, leading: 1.02, tracking: -0.024, variation: 'normal' },
    body: { size: 18, leading: 1.62, strong: 600 },
    colors: { ink: '#14203D', title: '#13275C', link: '#B8331B', accent: '#C6381D', onAccent: '#FFFFFF' },
    photo: { radius: 10, print: { color: '#FFFFFF', radius: 4 } },
  },

  /*
   * Matcha, for unhurried letters and quiet seasons: a hairlined sheet of
   * pale celadon on soft botanical sage, a tall Instrument Serif title in
   * deep pine over Work Sans, with fig-plum links and accent.
   */
  {
    id: 'matcha',
    mood: 'calm',
    chrome: 'light',
    ground: { color: '#CEDCC2', grain: null },
    surface: { kind: 'sheet', color: '#F4F7EE' },
    fonts: {
      display: { family: 'Instrument Serif', query: 'Instrument+Serif', fallback: SERIF_FALLBACK },
      body: {
        family: 'Work Sans',
        query: 'Work+Sans:ital,wght@0,400;0,600;1,400;1,600',
        fallback: SANS_FALLBACK,
      },
    },
    title: { size: 62, weight: 400, leading: 1.0, tracking: -0.01, variation: 'normal' },
    body: { size: 17.5, leading: 1.64, strong: 600 },
    colors: { ink: '#1B2A1E', title: '#1E3A24', link: '#732450', accent: '#7D2857', onAccent: '#FFFFFF' },
    photo: { radius: 6, print: null },
  },

  /*
   * Afterhours, for late notes and the night after a concert: warm
   * ink-charcoal with the words set straight on it, a Piazzolla title in warm
   * white and Atkinson Hyperlegible Next for easy reading on a dark screen,
   * with amber links.
   */
  {
    id: 'afterhours',
    mood: 'late',
    chrome: 'dark',
    ground: { color: '#151413', grain: null },
    surface: { kind: 'bare' },
    fonts: {
      display: { family: 'Piazzolla', query: 'Piazzolla:opsz,wght@8..30,500', fallback: SERIF_FALLBACK },
      body: {
        family: 'Atkinson Hyperlegible Next',
        query: 'Atkinson+Hyperlegible+Next:ital,wght@0,400;0,600;1,400;1,600',
        fallback: SANS_FALLBACK,
      },
    },
    title: { size: 58, weight: 500, leading: 1.04, tracking: -0.015, variation: 'normal' },
    body: { size: 18, leading: 1.68, strong: 600 },
    colors: { ink: '#E7E1D7', title: '#F7F3EB', link: '#F0A45C', accent: '#E8944A', onAccent: '#151413' },
    photo: { radius: 6, print: null },
  },

  /*
   * Velvet, for heartfelt and dramatic notes after dark: deep aubergine under
   * a fine static grain, Cormorant Garamond in warm ivory over clean Figtree
   * body text, accented in soft rose-peach.
   */
  {
    id: 'velvet',
    mood: 'intimate',
    chrome: 'dark',
    ground: { color: '#1D1322', grain: 0.12 },
    surface: { kind: 'bare' },
    fonts: {
      display: {
        family: 'Cormorant Garamond',
        query: 'Cormorant+Garamond:wght@600',
        fallback: SERIF_FALLBACK,
      },
      body: {
        family: 'Figtree',
        query: 'Figtree:ital,wght@0,400;0,600;1,400;1,600',
        fallback: SANS_FALLBACK,
      },
    },
    title: { size: 62, weight: 600, leading: 1.0, tracking: -0.014, variation: 'normal' },
    body: { size: 18, leading: 1.66, strong: 600 },
    colors: { ink: '#EDE3E9', title: '#FAF2F6', link: '#F3A89C', accent: '#EE9B8E', onAccent: '#1D1322' },
    photo: { radius: 8, print: null },
  },

  /*
   * Tide, for calm reflections and coastal evenings: deep midnight ocean teal
   * with a wide Syne display title in sea-foam white over literary Lora body
   * text and bright seafoam accents.
   */
  {
    id: 'tide',
    mood: 'coastal',
    chrome: 'dark',
    ground: { color: '#0F2027', grain: null },
    surface: { kind: 'bare' },
    fonts: {
      display: { family: 'Syne', query: 'Syne:wght@700', fallback: SANS_FALLBACK },
      body: {
        family: 'Lora',
        query: 'Lora:ital,wght@0,400;0,600;1,400;1,600',
        fallback: SERIF_FALLBACK,
      },
    },
    title: { size: 52, weight: 700, leading: 1.04, tracking: -0.025, variation: 'normal' },
    body: { size: 18, leading: 1.68, strong: 600 },
    colors: { ink: '#DCE9EC', title: '#F2F8FA', link: '#5ED6C6', accent: '#52CBB9', onAccent: '#0F2027' },
    photo: { radius: 8, print: null },
  },
];

const BY_ID = new Map<ThemeId, Theme>(THEMES.map((theme) => [theme.id, theme]));

/** The theme every note starts with. */
export const DEFAULT_THEME: Theme = BY_ID.get(DEFAULT_THEME_ID) as Theme;

/**
 * The theme with `id`, following a retired id to its successor, or the
 * default for an unknown id, so any stored value can be drawn.
 */
export function getTheme(id: string | null | undefined): Theme {
  return BY_ID.get(parseThemeId(id)) ?? DEFAULT_THEME;
}

/** The colour text sits on: the card or sheet when the theme has one, otherwise the ground itself. */
export function textGround(theme: Theme): string {
  return theme.surface.kind === 'bare' ? theme.ground.color : theme.surface.color;
}
