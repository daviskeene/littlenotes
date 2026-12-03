import type { EncryptionParams } from '../core/e2ee';
import type { LetterSnapshot, Visibility } from '../core/model';
import type { ErrorCode, FetchedLetter } from '../core/remote';
import type { ThemeId } from '../theme/ids';

/**
 * What the reader at `/n/:id` is looking at. A link letter arrives already
 * fetched and waits `closed` until the reader opens it; a passcode letter
 * waits `sealed` until the server accepts a passcode. Only `open` carries
 * something to read.
 */
export type ReaderState =
  | { status: 'loading' }
  | { status: 'closed'; from: string; snapshot: LetterSnapshot }
  | {
      status: 'sealed';
      from: string;
      theme: ThemeId;
      sentAt: number | null;
      encryption: EncryptionParams | null;
      attempt: SealAttempt;
    }
  | {
      status: 'open';
      /** Whether this note was opened directly by its link or unlocked with a passcode. */
      visibility: Visibility;
      snapshot: LetterSnapshot;
      accessToken?: string;
      encKey?: CryptoKey;
      assetMap?: Record<string, string>;
    }
  | { status: 'notFound' }
  | { status: 'failed' };

/** Progress of passcode entry on a sealed letter. */
export type SealAttempt =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'wrong' }
  | { kind: 'lockedOut'; minutes: number; until: number }
  | { kind: 'failed' };

export type ReaderEvent =
  | { type: 'loaded'; letter: FetchedLetter }
  | { type: 'loadFailed'; code: ErrorCode }
  | { type: 'retry' }
  | { type: 'opened' }
  | { type: 'passcodeSubmitted' }
  | {
      type: 'passcodeAccepted';
      snapshot: LetterSnapshot;
      accessToken: string;
      encKey?: CryptoKey;
      assetMap?: Record<string, string>;
    }
  | { type: 'passcodeRejected'; code: ErrorCode; retryAfterSeconds?: number; now: number }
  | { type: 'lockExpired'; now: number };

export const initialReaderState: ReaderState = { status: 'loading' };

/** Lockout length assumed when the server gives none, so the reader still sees how long to wait. */
const DEFAULT_LOCKOUT_SECONDS = 60;

/** Whole minutes to show for a lockout, rounded up so the reader never retries too early, and never fewer than one. */
export function lockoutMinutes(retryAfterSeconds: number | undefined): number {
  const seconds =
    retryAfterSeconds !== undefined && Number.isFinite(retryAfterSeconds) && retryAfterSeconds > 0
      ? retryAfterSeconds
      : DEFAULT_LOCKOUT_SECONDS;
  return Math.max(1, Math.ceil(seconds / 60));
}

export function readerReducer(state: ReaderState, event: ReaderEvent): ReaderState {
  switch (event.type) {
    case 'loaded':
      if (state.status !== 'loading') return state;
      return event.letter.locked
        ? {
            status: 'sealed',
            from: event.letter.from,
            theme: event.letter.theme,
            sentAt: event.letter.sentAt,
            encryption: event.letter.encryption,
            attempt: { kind: 'idle' },
          }
        : { status: 'closed', from: event.letter.snapshot.from, snapshot: event.letter.snapshot };

    case 'loadFailed':
      if (state.status !== 'loading') return state;
      return event.code === 'not_found' ? { status: 'notFound' } : { status: 'failed' };

    case 'retry':
      return state.status === 'failed' ? { status: 'loading' } : state;

    case 'opened':
      return state.status === 'closed' ? { status: 'open', visibility: 'link', snapshot: state.snapshot } : state;

    case 'passcodeSubmitted':
      if (state.status !== 'sealed' || state.attempt.kind === 'checking') return state;
      if (state.attempt.kind === 'lockedOut') return state;
      return { ...state, attempt: { kind: 'checking' } };

    case 'passcodeAccepted':
      if (state.status !== 'sealed') return state;
      return {
        status: 'open',
        visibility: 'passcode',
        snapshot: event.snapshot,
        accessToken: event.accessToken,
        ...(event.encKey ? { encKey: event.encKey } : {}),
        ...(event.assetMap ? { assetMap: event.assetMap } : {}),
      };

    case 'passcodeRejected': {
      if (state.status !== 'sealed') return state;
      switch (event.code) {
        case 'not_found':
          return { status: 'notFound' };
        case 'locked_out': {
          const seconds =
            event.retryAfterSeconds !== undefined && event.retryAfterSeconds > 0
              ? event.retryAfterSeconds
              : DEFAULT_LOCKOUT_SECONDS;
          return {
            ...state,
            attempt: {
              kind: 'lockedOut',
              minutes: lockoutMinutes(event.retryAfterSeconds),
              until: event.now + seconds * 1000,
            },
          };
        }
        case 'wrong_passcode':
        // A passcode the server refuses to consider (too short, say) is still the wrong passcode to the reader.
        case 'invalid':
        case 'forbidden':
          return { ...state, attempt: { kind: 'wrong' } };
        default:
          return { ...state, attempt: { kind: 'failed' } };
      }
    }

    case 'lockExpired':
      if (state.status !== 'sealed' || state.attempt.kind !== 'lockedOut') return state;
      return event.now >= state.attempt.until ? { ...state, attempt: { kind: 'idle' } } : state;
  }
}
