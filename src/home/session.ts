import type { Letter } from '../core/model';

/**
 * State home keeps for the life of the page, outside React, because home is
 * unmounted whenever a note is open and should come back as it was left.
 */

/** The notes home last showed, so returning to it paints the gallery at once while the list reloads. */
let lastLetters: Letter[] | null = null;

export function cachedLetters(): Letter[] | null {
  return lastLetters;
}

export function cacheLetters(letters: Letter[]): void {
  lastLetters = letters;
}

/** Open counts home last fetched, keyed by remoteId, so returning to it paints them while fresh counts load. */
let lastOpens: Record<string, number> | null = null;

export function cachedOpens(): Record<string, number> | null {
  return lastOpens;
}

export function cacheOpens(opens: Record<string, number> | null): void {
  lastOpens = opens;
}

/** How far the gallery was scrolled when a note was opened from it. */
let savedScroll = 0;

export function saveHomeScroll(y: number): void {
  savedScroll = y;
}

export function homeScroll(): number {
  return savedScroll;
}

/** Ids known to be stored in this browser, so opening one needs no check that it exists. */
const known = new Set<string>();

export function rememberLetter(id: string): void {
  known.add(id);
}

export function forgetLetter(id: string): void {
  known.delete(id);
}

export function isKnownLetter(id: string): boolean {
  return known.has(id);
}

/** A message for home to show once when it next mounts, such as why the writer was sent back to it. */
let flash: string | null = null;

export function setHomeFlash(message: string): void {
  flash = message;
}

export function takeHomeFlash(): string | null {
  const message = flash;
  flash = null;
  return message;
}

/** The note last opened from home, whose card takes focus when the writer comes back. */
let lastOpened: string | null = null;

export function setLastOpened(id: string): void {
  lastOpened = id;
}

export function lastOpenedLetter(): string | null {
  return lastOpened;
}

export function clearLastOpened(): void {
  lastOpened = null;
}
