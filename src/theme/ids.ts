/**
 * The ids of every note theme, with no other dependencies, so the data model,
 * the server's validator and the theme registry all share one list. Ids are
 * stored in drafts, backups and sent notes, so an id is never renamed or
 * reused for a different look.
 */
export const THEME_IDS = [
  'plain',
  'riso',
  'pop',
  'blush',
  'grove',
  'liner',
  'sunroom',
  'cobalt',
  'matcha',
  'afterhours',
  'velvet',
  'tide',
] as const;

export type ThemeId = (typeof THEME_IDS)[number];

/** The theme of a new note, and of any stored note whose theme is missing or unknown. */
export const DEFAULT_THEME_ID: ThemeId = 'plain';

/**
 * Ids of retired themes, each mapped to the theme that took its place. Drafts,
 * backup files and notes already on the server can name any of these, so
 * they stay readable for good: every stored id is read through
 * `resolveThemeId`, which turns an alias into its successor, so an old note
 * opens in the successor everywhere and is written back with the current id.
 * An alias is never offered as a theme and never written.
 */
export const THEME_ALIASES: ReadonlyMap<string, ThemeId> = new Map([
  ['fizz', 'riso'],
  ['goof', 'pop'],
  ['petal', 'blush'],
  ['sunfade', 'grove'],
  ['marmalade', 'grove'],
  ['night', 'afterhours'],
]);

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === 'string' && (THEME_IDS as readonly string[]).includes(value);
}

/** The theme a stored id names, following an alias to its successor, or null for anything else. */
export function resolveThemeId(value: unknown): ThemeId | null {
  if (isThemeId(value)) return value;
  return typeof value === 'string' ? (THEME_ALIASES.get(value) ?? null) : null;
}

/** Reads a stored theme id, following aliases and treating anything missing or unrecognised as the default. */
export function parseThemeId(value: unknown): ThemeId {
  return resolveThemeId(value) ?? DEFAULT_THEME_ID;
}
