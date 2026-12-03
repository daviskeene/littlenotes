import { describe, expect, it } from 'vitest';
import { isUntouched } from '../home/notes';
import { REPLY_LIMITS, type LetterSnapshot } from './model';
import { buildReplyRef, letterAsReply, replyContextLabel, replyGalleryLabel } from './reply';

const REMOTE_ID = 'R'.repeat(22);

const baseSnapshot: LetterSnapshot = {
  version: 1,
  title: '  Postcard from Kyoto  ',
  from: '  Ana  ',
  body: { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Wish you were here.' }] }] },
  assets: [],
  sentAt: 1000,
  soundtrack: null,
  theme: 'blush',
  opening: 'bloom',
};

describe('buildReplyRef', () => {
  it('copies remoteId, trimmed sender, trimmed title, and theme for link notes', () => {
    expect(buildReplyRef(REMOTE_ID, baseSnapshot, { passcodeProtected: false })).toEqual({
      remoteId: REMOTE_ID,
      from: 'Ana',
      title: 'Postcard from Kyoto',
      theme: 'blush',
    });
  });

  it('omits the decrypted title for passcode-protected notes to preserve privacy', () => {
    expect(buildReplyRef(REMOTE_ID, baseSnapshot, { passcodeProtected: true })).toEqual({
      remoteId: REMOTE_ID,
      from: 'Ana',
      title: '',
      theme: 'blush',
    });
  });

  it('clamps oversized sender names and titles to REPLY_LIMITS', () => {
    const ref = buildReplyRef(
      REMOTE_ID,
      {
        ...baseSnapshot,
        from: 'f'.repeat(REPLY_LIMITS.from + 50),
        title: 't'.repeat(REPLY_LIMITS.title + 50),
      },
      { passcodeProtected: false },
    );
    expect(ref.from).toHaveLength(REPLY_LIMITS.from);
    expect(ref.title).toHaveLength(REPLY_LIMITS.title);
  });
});

describe('letterAsReply', () => {
  it('creates a blank local draft carrying a copy of replyTo', () => {
    const ref = buildReplyRef(REMOTE_ID, baseSnapshot, { passcodeProtected: false });
    const draft = letterAsReply(ref, 4242);
    expect(draft.createdAt).toBe(4242);
    expect(draft.updatedAt).toBe(4242);
    expect(draft.template).toBe('blank');
    expect(draft.theme).toBe('plain');
    expect(draft.sent).toBeNull();
    expect(draft.replyTo).toEqual(ref);
    expect(draft.replyTo).not.toBe(ref);
    // An abandoned reply with nothing written is still cleaned up by home, while any edit keeps it.
    expect(isUntouched(draft)).toBe(true);
    expect(isUntouched({ ...draft, title: 'Thank you!' })).toBe(false);
  });
});

describe('reply labels', () => {
  it('uses the sender name when present and falls back when empty or whitespace', () => {
    expect(replyContextLabel({ from: 'Ana' }, 'read')).toBe('In reply to Ana’s note');
    expect(replyContextLabel({ from: '  ' }, 'read')).toBe('In reply to a note');
    expect(replyContextLabel({ from: 'Ana' }, 'write')).toBe('Replying to Ana’s note');
    expect(replyContextLabel({ from: '' }, 'write')).toBe('Replying to a note');
    expect(replyGalleryLabel({ from: 'Ana' })).toBe('Reply to Ana');
    expect(replyGalleryLabel({ from: '   ' })).toBe('Reply');
  });
});
