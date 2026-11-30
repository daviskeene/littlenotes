import type { Letter } from './model';

/**
 * What this browser's latest saved backup holds, so home can say whether the
 * notes here are covered by it. A backup covers a note when it holds that
 * note exactly as it is now: the same edits and the same send record, since
 * a backup is also what carries permission to update or take down a sent
 * note. Loading a backup is not saving one and never changes this record.
 */
export interface BackupRecord {
  /** When the backup file was made, in ms since the epoch. */
  savedAt: number;
  /** Each note in the file, by id, at the version it was saved in (see `letterVersion`). */
  covered: Record<string, string>;
}

/**
 * A note's version for backup purposes. Any edit moves `updatedAt`; sending,
 * updating a send or taking a note down changes its send record, which does
 * not always move `updatedAt` (recording a send is not an edit), so the send
 * record is part of the version too.
 */
export function letterVersion(letter: Pick<Letter, 'updatedAt' | 'sent'>): string {
  const sent = letter.sent;
  return sent ? `${letter.updatedAt}:${sent.remoteId}:${sent.sentAt}:${sent.editToken}` : `${letter.updatedAt}:-`;
}

/** The record for a backup made at `savedAt` holding exactly `letters`. */
export function recordFor(letters: readonly Letter[], savedAt: number): BackupRecord {
  const covered: Record<string, string> = {};
  for (const letter of letters) covered[letter.id] = letterVersion(letter);
  return { savedAt, covered };
}

export type BackupStatus =
  /** No notes here, so there is nothing a backup could miss. */
  | { kind: 'empty' }
  /** Notes are here and no backup has been saved from this browser. */
  | { kind: 'never' }
  /** Every note here is in the latest backup as it is now. */
  | { kind: 'current'; savedAt: number }
  /** `changed` notes are new or have changed since the latest backup. */
  | { kind: 'behind'; savedAt: number; changed: number };

/**
 * Compares the notes in this browser with the latest backup. A note counts
 * as changed when the backup lacks it or holds an older version of it. A note
 * deleted since the backup is not counted: the backup still holds everything
 * it held, so nothing here is missing from it.
 */
export function backupStatus(letters: readonly Letter[], record: BackupRecord | null): BackupStatus {
  if (letters.length === 0) return { kind: 'empty' };
  if (!record) return { kind: 'never' };
  let changed = 0;
  for (const letter of letters) {
    if (record.covered[letter.id] !== letterVersion(letter)) changed += 1;
  }
  return changed === 0 ? { kind: 'current', savedAt: record.savedAt } : { kind: 'behind', savedAt: record.savedAt, changed };
}

/** True when some note here is not in the latest backup as it is now. */
export function needsBackup(status: BackupStatus): boolean {
  return status.kind === 'never' || status.kind === 'behind';
}

/** Reads a stored record back, or null when it is missing or malformed. */
export function parseBackupRecord(value: unknown): BackupRecord | null {
  if (typeof value !== 'object' || value === null) return null;
  const { savedAt, covered } = value as Record<string, unknown>;
  if (typeof savedAt !== 'number' || !Number.isFinite(savedAt)) return null;
  if (typeof covered !== 'object' || covered === null || Array.isArray(covered)) return null;
  const clean: Record<string, string> = {};
  for (const [id, version] of Object.entries(covered)) {
    if (typeof version === 'string') clean[id] = version;
  }
  return { savedAt, covered: clean };
}
