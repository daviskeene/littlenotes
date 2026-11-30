import { describe, expect, it } from 'vitest';
import { backupStatus, letterVersion, needsBackup, parseBackupRecord, recordFor } from './backupStatus';
import { newLetter, type Letter, type SentRecord } from './model';

function letter(updatedAt: number, patch: Partial<Letter> = {}): Letter {
  return { ...newLetter(updatedAt), ...patch };
}

const sent: SentRecord = { remoteId: 'r1', editToken: 't1', visibility: 'link', sentAt: 500 };

describe('backupStatus', () => {
  it('has nothing to say with no notes, backed up or not', () => {
    expect(backupStatus([], null)).toEqual({ kind: 'empty' });
    expect(backupStatus([], recordFor([letter(1)], 10))).toEqual({ kind: 'empty' });
  });

  it('reports notes never backed up from this browser', () => {
    const status = backupStatus([letter(1)], null);
    expect(status).toEqual({ kind: 'never' });
    expect(needsBackup(status)).toBe(true);
  });

  it('is current when every note is in the backup as it is now', () => {
    const notes = [letter(1), letter(2)];
    const status = backupStatus(notes, recordFor(notes, 99));
    expect(status).toEqual({ kind: 'current', savedAt: 99 });
    expect(needsBackup(status)).toBe(false);
  });

  it('counts notes created or edited since the backup', () => {
    const a = letter(1);
    const b = letter(2);
    const record = recordFor([a, b], 99);
    const edited = { ...a, updatedAt: 150 };
    const created = letter(160);
    const status = backupStatus([edited, b, created], record);
    expect(status).toEqual({ kind: 'behind', savedAt: 99, changed: 2 });
    expect(needsBackup(status)).toBe(true);
  });

  it('does not count a note deleted since the backup, which the backup still holds', () => {
    const a = letter(1);
    const b = letter(2);
    expect(backupStatus([b], recordFor([a, b], 99))).toEqual({ kind: 'current', savedAt: 99 });
  });

  it('counts a send recorded since the backup even when it leaves updatedAt alone', () => {
    const a = letter(1000);
    const record = recordFor([a], 99);
    const afterSend = { ...a, sent };
    expect(afterSend.updatedAt).toBe(a.updatedAt);
    expect(letterVersion(afterSend)).not.toBe(letterVersion(a));
    expect(backupStatus([afterSend], record)).toMatchObject({ kind: 'behind', changed: 1 });
  });
});

describe('parseBackupRecord', () => {
  it('reads a stored record and drops malformed entries', () => {
    expect(parseBackupRecord({ savedAt: 5, covered: { a: '1:-', b: 2 } })).toEqual({ savedAt: 5, covered: { a: '1:-' } });
  });

  it('rejects anything that is not a record', () => {
    expect(parseBackupRecord(undefined)).toBeNull();
    expect(parseBackupRecord({ savedAt: 'x', covered: {} })).toBeNull();
    expect(parseBackupRecord({ savedAt: 1, covered: [] })).toBeNull();
  });
});
