import { describe, expect, it } from 'vitest';
import type { LetterSnapshot } from '../core/model';
import { initialReaderState, lockoutMinutes, readerReducer, type ReaderState } from './readerState';

const snapshot: LetterSnapshot = {
  version: 1,
  title: 'Hi',
  from: 'Ana',
  body: { type: 'doc', content: [{ type: 'paragraph' }] },
  assets: [],
  sentAt: 1,
  soundtrack: null,
  theme: 'plain',
  opening: 'bloom',
};

const sealed: ReaderState = {
  status: 'sealed',
  from: 'Ana',
  theme: 'afterhours',
  sentAt: 1700,
  encryption: null,
  attempt: { kind: 'idle' },
};

describe('lockoutMinutes', () => {
  it('rounds up to whole minutes and never shows fewer than one', () => {
    expect(lockoutMinutes(1)).toBe(1);
    expect(lockoutMinutes(59)).toBe(1);
    expect(lockoutMinutes(60)).toBe(1);
    expect(lockoutMinutes(61)).toBe(2);
    expect(lockoutMinutes(899)).toBe(15);
  });

  it('assumes one minute when the server gives no usable delay', () => {
    expect(lockoutMinutes(undefined)).toBe(1);
    expect(lockoutMinutes(0)).toBe(1);
    expect(lockoutMinutes(-5)).toBe(1);
    expect(lockoutMinutes(Number.NaN)).toBe(1);
  });
});

describe('readerReducer loading', () => {
  it('holds a link letter closed with its snapshot', () => {
    expect(readerReducer(initialReaderState, { type: 'loaded', letter: { locked: false, snapshot } })).toEqual({
      status: 'closed',
      from: 'Ana',
      snapshot,
    });
  });

  it('seals a passcode letter with only its sender and theme', () => {
    expect(
      readerReducer(initialReaderState, {
        type: 'loaded',
        letter: { locked: true, from: 'Ana', theme: 'afterhours', sentAt: 1700, encryption: null },
      }),
    ).toEqual(sealed);
  });

  it('separates a missing letter from one that failed to load, and retries only the latter', () => {
    const missing = readerReducer(initialReaderState, { type: 'loadFailed', code: 'not_found' });
    expect(missing).toEqual({ status: 'notFound' });
    expect(readerReducer(missing, { type: 'retry' })).toBe(missing);

    const failed = readerReducer(initialReaderState, { type: 'loadFailed', code: 'unavailable' });
    expect(failed).toEqual({ status: 'failed' });
    expect(readerReducer(failed, { type: 'retry' })).toEqual({ status: 'loading' });
  });

  it('ignores a late load result once the letter has moved on', () => {
    const open: ReaderState = { status: 'open', visibility: 'link', snapshot };
    expect(
      readerReducer(open, {
        type: 'loaded',
        letter: { locked: true, from: 'x', theme: 'plain', sentAt: null, encryption: null },
      }),
    ).toBe(open);
    expect(readerReducer(open, { type: 'loadFailed', code: 'unavailable' })).toBe(open);
  });
});

describe('readerReducer opening', () => {
  it('opens a closed link letter without an access token', () => {
    const closed = readerReducer(initialReaderState, { type: 'loaded', letter: { locked: false, snapshot } });
    expect(readerReducer(closed, { type: 'opened' })).toEqual({ status: 'open', visibility: 'link', snapshot });
  });

  it('does not open a sealed letter without a passcode', () => {
    expect(readerReducer(sealed, { type: 'opened' })).toBe(sealed);
  });

  it('opens a sealed letter once the passcode is accepted', () => {
    const checking = readerReducer(sealed, { type: 'passcodeSubmitted' });
    expect(checking).toEqual({ ...sealed, attempt: { kind: 'checking' } });
    expect(readerReducer(checking, { type: 'passcodeAccepted', snapshot, accessToken: 'acc' })).toEqual({
      status: 'open',
      visibility: 'passcode',
      snapshot,
      accessToken: 'acc',
    });
  });

  it('reports a wrong passcode and lets the reader try again', () => {
    const checking = readerReducer(sealed, { type: 'passcodeSubmitted' });
    const wrong = readerReducer(checking, { type: 'passcodeRejected', code: 'wrong_passcode', now: 0 });
    expect(wrong).toEqual({ ...sealed, attempt: { kind: 'wrong' } });
    expect(readerReducer(wrong, { type: 'passcodeSubmitted' })).toEqual({ ...sealed, attempt: { kind: 'checking' } });
  });

  it('locks out until the delay passes and refuses attempts meanwhile', () => {
    const locked = readerReducer(sealed, {
      type: 'passcodeRejected',
      code: 'locked_out',
      retryAfterSeconds: 90,
      now: 1000,
    });
    expect(locked).toEqual({ ...sealed, attempt: { kind: 'lockedOut', minutes: 2, until: 91_000 } });
    expect(readerReducer(locked, { type: 'passcodeSubmitted' })).toBe(locked);
    expect(readerReducer(locked, { type: 'lockExpired', now: 90_999 })).toBe(locked);
    expect(readerReducer(locked, { type: 'lockExpired', now: 91_000 })).toEqual(sealed);
  });

  it('treats a letter taken down while sealed as not found, and other failures as retryable', () => {
    expect(readerReducer(sealed, { type: 'passcodeRejected', code: 'not_found', now: 0 })).toEqual({
      status: 'notFound',
    });
    expect(readerReducer(sealed, { type: 'passcodeRejected', code: 'unavailable', now: 0 })).toEqual({
      ...sealed,
      attempt: { kind: 'failed' },
    });
  });

  it('ignores a second submission while one is being checked', () => {
    const checking = readerReducer(sealed, { type: 'passcodeSubmitted' });
    expect(readerReducer(checking, { type: 'passcodeSubmitted' })).toBe(checking);
  });
});
