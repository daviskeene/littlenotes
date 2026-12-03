/**
 * The ids of every note opening animation, with no DOM dependencies, so the
 * data model, the server's validator, the send sheet and the reader all share
 * one list. Ids are stored in drafts, backups and sent notes, so an id is
 * never renamed or reused for a different animation.
 */
export const OPENING_IDS = ['bloom', 'confetti', 'sparkles', 'hearts', 'unfold', 'petals'] as const;

export type OpeningId = (typeof OPENING_IDS)[number];

/** The opening animation of a new note, and of any stored note whose opening is missing or unknown. */
export const DEFAULT_OPENING_ID: OpeningId = 'bloom';

export function isOpeningId(value: unknown): value is OpeningId {
  return typeof value === 'string' && (OPENING_IDS as readonly string[]).includes(value);
}

/** Reads a stored opening animation id, treating anything missing or unrecognised as the default. */
export function parseOpeningId(value: unknown): OpeningId {
  return isOpeningId(value) ? value : DEFAULT_OPENING_ID;
}
