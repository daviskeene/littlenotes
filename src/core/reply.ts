import { copy } from '../copy';
import {
  REPLY_LIMITS,
  newLetter,
  type Letter,
  type LetterSnapshot,
  type ReplyRef,
} from './model';

/**
 * Builds the `ReplyRef` saved on a reply draft from the note being read.
 *
 * For a passcode-protected note, the decrypted title is intentionally omitted
 * so an unencrypted reply can never leak a sealed note's private title; only
 * the public envelope metadata (`remoteId`, `from`, `theme`) is carried over.
 */
export function buildReplyRef(
  remoteId: string,
  snapshot: Pick<LetterSnapshot, 'from' | 'title' | 'theme'>,
  options: { passcodeProtected: boolean },
): ReplyRef {
  return {
    remoteId,
    from: snapshot.from.trim().slice(0, REPLY_LIMITS.from),
    title: options.passcodeProtected ? '' : snapshot.title.trim().slice(0, REPLY_LIMITS.title),
    theme: snapshot.theme,
  };
}

/** A new, blank draft linked as a reply to `replyTo`. */
export function letterAsReply(replyTo: ReplyRef, now: number = Date.now()): Letter {
  return {
    ...newLetter(now),
    template: 'blank',
    replyTo: { ...replyTo },
  };
}

/** Human-readable context phrase for a reply slip in the reader or editor. */
export function replyContextLabel(replyTo: Pick<ReplyRef, 'from'>, mode: 'read' | 'write'): string {
  const sender = replyTo.from.trim();
  if (mode === 'write') {
    return sender ? copy.reply.replyingToFrom(sender) : copy.reply.replyingToAnonymous;
  }
  return sender ? copy.reply.inReplyToFrom(sender) : copy.reply.inReplyToAnonymous;
}

/** Quiet short label for a reply note on a home gallery card. */
export function replyGalleryLabel(replyTo: Pick<ReplyRef, 'from'>): string {
  const sender = replyTo.from.trim();
  return sender ? copy.reply.galleryToFrom(sender) : copy.reply.galleryAnonymous;
}
