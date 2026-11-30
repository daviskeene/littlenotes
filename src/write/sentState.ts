import type { Letter } from '../core/model';

/*
 * Whether a sent note has changed since. A send stamps `sent.sentAt` when the
 * snapshot is taken, and recording the send must not itself count as a
 * change, so the editor never lets recording a send move `updatedAt` past
 * `sentAt` (see `updatedAtAfterSend`). After that only a real edit, which
 * stamps `updatedAt` with the time of the edit, can make it later.
 */

/** True when `letter` was sent and has been edited since the snapshot was taken. */
export function editedSinceSending(letter: Pick<Letter, 'sent' | 'updatedAt'>): boolean {
  return letter.sent !== null && letter.updatedAt > letter.sent.sentAt;
}

/**
 * The `updatedAt` a draft keeps when a send is recorded on it: its own last
 * edit, or the send's time when that is later, so drafts still sort by their
 * latest activity without the send reading as an edit.
 */
export function updatedAtAfterSend(draftUpdatedAt: number, sentAt: number): number {
  return Math.max(draftUpdatedAt, sentAt);
}
