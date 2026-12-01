import { beforeEach, describe, expect, it } from 'vitest';
import { copy } from '../copy';
import { EMBED_NODE, IMAGE_NODE } from '../core/model';
import { RemoteError, type ErrorCode } from '../core/remote';
import { BACKUP_HINT_KEY, claimBackupHint, isBodyEmpty, resetBackupHintForTests, sendFailure } from './sendLogic';

const online = { online: true };

describe('sendFailure', () => {
  const expected: Record<ErrorCode, string> = {
    too_large: copy.send.errors.tooLarge,
    not_found: copy.send.errors.alreadyTakenDown,
    forbidden: copy.send.errors.unauthorized,
    challenge_failed: copy.send.errors.challengeFailed,
    rate_limited: copy.send.errors.rateLimited,
    invalid: copy.send.errors.invalid,
    unavailable: copy.send.errors.serverUnavailable,
    wrong_passcode: copy.send.errors.serverUnavailable,
    locked_out: copy.send.errors.serverUnavailable,
  };

  it('maps every error code to its copy', () => {
    for (const [code, message] of Object.entries(expected) as [ErrorCode, string][]) {
      expect(sendFailure(new RemoteError(code, 'x'), online).message).toBe(message);
    }
  });

  it('offers a backup only when the edit token is refused', () => {
    expect(sendFailure(new RemoteError('forbidden', 'x'), online)).toMatchObject({ offerBackup: true });
    expect(sendFailure(new RemoteError('unavailable', 'x'), online)).toMatchObject({ offerBackup: false });
  });

  it('forgets the sent record only when the remote letter is gone', () => {
    expect(sendFailure(new RemoteError('not_found', 'x'), online)).toMatchObject({ forgetSent: true });
    expect(sendFailure(new RemoteError('forbidden', 'x'), online)).toMatchObject({ forgetSent: false });
  });

  it('reports being offline whatever the request failed with', () => {
    expect(sendFailure(new RemoteError('unavailable', 'x'), { online: false }).message).toBe(copy.send.errors.offline);
    expect(sendFailure(new TypeError('Failed to fetch'), { online: false }).message).toBe(copy.send.errors.offline);
  });

  it('treats errors from outside the API as a letter that cannot be sent as it is', () => {
    expect(sendFailure(new DOMException('quota'), online).message).toBe(copy.send.errors.invalid);
  });
});

describe('isBodyEmpty', () => {
  it('is empty for blank paragraphs and whitespace', () => {
    expect(isBodyEmpty({ type: 'doc', content: [{ type: 'paragraph' }] })).toBe(true);
    expect(
      isBodyEmpty({
        type: 'doc',
        content: [{ type: 'paragraph', content: [{ type: 'text', text: ' \n ' }, { type: 'hardBreak' }] }],
      }),
    ).toBe(true);
  });

  it('is not empty with text, a photo or an embed', () => {
    expect(
      isBodyEmpty({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'hi' }] }] }),
    ).toBe(false);
    expect(isBodyEmpty({ type: 'doc', content: [{ type: IMAGE_NODE, attrs: { hash: 'a' } }] })).toBe(false);
    expect(isBodyEmpty({ type: 'doc', content: [{ type: 'blockquote', content: [{ type: EMBED_NODE }] }] })).toBe(
      false,
    );
  });
});

describe('claimBackupHint', () => {
  beforeEach(resetBackupHintForTests);

  function memoryStorage() {
    const map = new Map<string, string>();
    return {
      map,
      getItem: (key: string) => map.get(key) ?? null,
      setItem: (key: string, value: string) => void map.set(key, value),
    };
  }

  it('shows the hint once and remembers it', () => {
    const storage = memoryStorage();
    expect(claimBackupHint(storage)).toBe(true);
    expect(storage.map.has(BACKUP_HINT_KEY)).toBe(true);
    expect(claimBackupHint(storage)).toBe(false);
    resetBackupHintForTests();
    expect(claimBackupHint(storage)).toBe(false);
  });

  it('falls back to once per page when storage is missing or throws', () => {
    expect(claimBackupHint(null)).toBe(true);
    expect(claimBackupHint(null)).toBe(false);

    resetBackupHintForTests();
    const throwing = {
      getItem: () => {
        throw new DOMException('denied');
      },
      setItem: () => undefined,
    };
    expect(claimBackupHint(throwing)).toBe(true);
    expect(claimBackupHint(throwing)).toBe(false);
  });
});
