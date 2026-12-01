import type { JSONContent } from '@tiptap/core';
import { copy } from '../copy';
import { EMBED_NODE, IMAGE_NODE } from '../core/model';
import { RemoteError } from '../core/remote';

/** What the dialog shows after a send, update or take-down fails. */
export interface SendFailure {
  message: string;
  /**
   * True when this browser's edit token was refused, so loading a backup that
   * holds a valid one is the way forward.
   */
  offerBackup: boolean;
  /** True when the remote letter no longer exists, so the local `sent` record should be forgotten. */
  forgetSent: boolean;
}

/**
 * Maps any error thrown while sending to the copy the writer sees. Being
 * offline is checked first because a request made offline fails in ways that
 * look like a server outage.
 */
export function sendFailure(error: unknown, context: { online: boolean }): SendFailure {
  const result = (message: string, extra: Partial<SendFailure> = {}): SendFailure => ({
    message,
    offerBackup: false,
    forgetSent: false,
    ...extra,
  });
  if (!context.online) return result(copy.send.errors.offline);
  if (!(error instanceof RemoteError)) return result(copy.send.errors.invalid);
  switch (error.code) {
    case 'too_large':
      return result(copy.send.errors.tooLarge);
    case 'not_found':
      return result(copy.send.errors.alreadyTakenDown, { forgetSent: true });
    case 'forbidden':
      return result(copy.send.errors.unauthorized, { offerBackup: true });
    case 'challenge_failed':
      return result(copy.send.errors.challengeFailed);
    case 'rate_limited':
      return result(copy.send.errors.rateLimited);
    case 'invalid':
      return result(copy.send.errors.invalid);
    case 'wrong_passcode':
    case 'locked_out':
    case 'unavailable':
      return result(copy.send.errors.serverUnavailable);
  }
}

/**
 * True when a letter body has nothing to send: no non-whitespace text and no
 * photo or embed anywhere in it.
 */
export function isBodyEmpty(node: JSONContent): boolean {
  if (node.type === IMAGE_NODE || node.type === EMBED_NODE) return false;
  if (typeof node.text === 'string' && node.text.trim() !== '') return false;
  return (node.content ?? []).every(isBodyEmpty);
}

/** The localStorage key recording that this browser has been shown the backup hint. */
export const BACKUP_HINT_KEY = 'notes.backupHintShown';

let shownThisPage = false;

/**
 * Returns true exactly once per browser, the first time a letter is sent, and
 * records that it has. When storage is unavailable (private windows, some
 * in-app browsers) it falls back to once per page load, since showing the
 * hint again later is better than never showing it.
 */
export function claimBackupHint(storage: Pick<Storage, 'getItem' | 'setItem'> | null): boolean {
  if (shownThisPage) return false;
  shownThisPage = true;
  if (!storage) return true;
  try {
    if (storage.getItem(BACKUP_HINT_KEY) !== null) return false;
    storage.setItem(BACKUP_HINT_KEY, '1');
    return true;
  } catch {
    return true;
  }
}

/** Resets the once-per-page memory of `claimBackupHint`, for tests. */
export function resetBackupHintForTests(): void {
  shownThisPage = false;
}

/** `window.localStorage`, or null where merely touching it throws. */
export function safeLocalStorage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}
