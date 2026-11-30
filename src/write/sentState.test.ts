import { describe, expect, it } from 'vitest';
import { newLetter, type Letter } from '../core/model';
import { editedSinceSending, updatedAtAfterSend } from './sentState';

const sent = (updatedAt: number, sentAt: number): Letter => ({
  ...newLetter(0),
  updatedAt,
  sent: { remoteId: 'r', editToken: 't', visibility: 'link', sentAt },
});

describe('edited since sending', () => {
  it('is never true for a note that was not sent', () => {
    expect(editedSinceSending({ ...newLetter(0), updatedAt: 99 })).toBe(false);
  });

  it('is true only once an edit lands after the snapshot was taken', () => {
    expect(editedSinceSending(sent(1000, 1000))).toBe(false);
    expect(editedSinceSending(sent(900, 1000))).toBe(false);
    expect(editedSinceSending(sent(1001, 1000))).toBe(true);
  });

  it('is not set off by recording the send itself, which finishes after the snapshot', () => {
    // The draft was last edited at 800, the snapshot taken at 1000, and the send recorded at 4000.
    const recorded = sent(updatedAtAfterSend(800, 1000), 1000);
    expect(recorded.updatedAt).toBe(1000);
    expect(editedSinceSending(recorded)).toBe(false);
  });

  it('keeps an edit made while the send was uploading', () => {
    expect(editedSinceSending(sent(updatedAtAfterSend(1500, 1000), 1000))).toBe(true);
  });
});
