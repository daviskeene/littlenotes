import { getLetter, putLetter } from '../core/drafts';
import type { Letter } from '../core/model';
import { updatedAtAfterSend } from './sentState';

/** A draft's `updatedAt` once `sent`'s record is on it; recording a send is not an edit. */
function sentUpdatedAt(draftUpdatedAt: number, sent: Letter): number {
  return sent.sent ? updatedAtAfterSend(draftUpdatedAt, sent.sent.sentAt) : draftUpdatedAt;
}

/**
 * Every draft write goes through one queue, so writes land in the order they
 * were made and anything that reads drafts back (the list after switching
 * letters, a backup, a delete) can first wait for the writes still in flight.
 */

let tail: Promise<void> = Promise.resolve();

export function enqueueSave(letter: Letter): Promise<void> {
  const write = tail.then(() => putLetter(letter));
  // A failed write must not block the ones after it.
  tail = write.catch((error: unknown) => {
    console.error('Saving the draft failed.', error);
  });
  return write;
}

/**
 * Records where a letter was sent on its stored draft, keeping the draft's
 * own content. Used when a send finishes after the letter was closed, so the
 * draft written on closing is not replaced by the older copy that was sent.
 */
export function enqueueSentRecord(letter: Letter): Promise<void> {
  const write = tail.then(async () => {
    const stored = await getLetter(letter.id);
    await putLetter(
      stored
        ? { ...stored, sent: letter.sent, updatedAt: sentUpdatedAt(stored.updatedAt, letter) }
        : letter,
    );
  });
  tail = write.catch((error: unknown) => {
    console.error('Saving the sent letter failed.', error);
  });
  return write;
}

/** Resolves once every write queued so far has finished, successfully or not. */
export function whenSaved(): Promise<void> {
  return tail;
}
