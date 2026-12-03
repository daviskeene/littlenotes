import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  BackupFormatError,
  createBackup,
  getBackupRecord,
  onBackupRecorded,
  recordBackup,
  deleteLetter,
  exportBackup,
  getAsset,
  getLetter,
  importBackup,
  listLetters,
  pruneAssets,
  putAsset,
  putLetter,
} from './drafts';
import { newLetter, type AssetRef, type Letter, type SentRecord } from './model';

function png(...bytes: number[]): Blob {
  return new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47, ...bytes])], { type: 'image/png' });
}

async function storedRef(blob: Blob): Promise<AssetRef> {
  return { ...(await putAsset(blob)), width: 10, height: 10 };
}

function sentRecord(patch: Partial<SentRecord> = {}): SentRecord {
  return { remoteId: 'remote-a', editToken: 'token-a', visibility: 'link', sentAt: 1000, ...patch };
}

/** A stored letter as `parseLetter` reads it back, with the template it fills in when none was saved. */
function letterAt(updatedAt: number, patch: Partial<Letter> = {}): Letter {
  return { ...newLetter(updatedAt), template: 'blank', ...patch };
}

beforeEach(async () => {
  for (const letter of await listLetters()) await deleteLetter(letter.id);
  await pruneAssets();
});

describe('letters', () => {
  it('puts, gets, lists newest first and deletes', async () => {
    const older = letterAt(1000, { title: 'older' });
    const newer = letterAt(2000, { title: 'newer' });
    await putLetter(older);
    await putLetter(newer);

    expect(await getLetter(older.id)).toEqual(older);
    expect((await listLetters()).map((l) => l.title)).toEqual(['newer', 'older']);

    await deleteLetter(older.id);
    expect(await getLetter(older.id)).toBeUndefined();
    expect((await listLetters()).map((l) => l.title)).toEqual(['newer']);
  });

  it('skips malformed records instead of throwing', async () => {
    const broken = { ...letterAt(1000), body: 'not a document' } as unknown as Letter;
    await putLetter(broken);
    expect(await getLetter(broken.id)).toBeUndefined();
    expect(await listLetters()).toEqual([]);
  });
});

describe('assets', () => {
  it('hashes with SHA-256 and stores identical bytes once', async () => {
    const first = await putAsset(png(1, 2, 3));
    const second = await putAsset(png(1, 2, 3));
    expect(first.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(second).toEqual(first);
    expect(first).toMatchObject({ mime: 'image/png', bytes: 7 });

    const blob = await getAsset(first.hash);
    expect(blob).toBeInstanceOf(Blob);
    expect(new Uint8Array(await blob!.arrayBuffer())).toEqual(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
  });

  it('rejects bytes that are not an image', async () => {
    await expect(putAsset(new Blob(['hi'], { type: 'text/plain' }))).rejects.toThrow();
  });

  it('prunes only images no letter references', async () => {
    const kept = await storedRef(png(1));
    const orphan = await putAsset(png(2));
    await putLetter(letterAt(1000, { assets: [kept] }));

    expect(await pruneAssets()).toBe(1);
    expect(await getAsset(kept.hash)).toBeDefined();
    expect(await getAsset(orphan.hash)).toBeUndefined();
  });
});

describe('backup', () => {
  it('round-trips letters and their images', async () => {
    const asset = await storedRef(png(9, 9));
    const letter = letterAt(1000, { title: 'with photo', assets: [asset], opening: 'confetti' });
    await putLetter(letter);
    const backup = await exportBackup();

    await deleteLetter(letter.id);
    await pruneAssets();
    expect(await getAsset(asset.hash)).toBeUndefined();

    expect(await importBackup(backup)).toBe(1);
    expect(await getLetter(letter.id)).toEqual(letter);
    expect(await getAsset(asset.hash)).toBeDefined();
  });

  it('preserves replyTo metadata across exportBackup and importBackup', async () => {
    const replyTo = {
      remoteId: 'R'.repeat(22),
      from: 'Ana',
      title: 'Hello from Rome',
      theme: 'riso' as const,
    };
    const reply = letterAt(2000, { title: 'My reply', replyTo });
    await putLetter(reply);
    const backup = await exportBackup();

    await deleteLetter(reply.id);
    expect(await importBackup(backup)).toBe(1);
    expect(await getLetter(reply.id)).toEqual(reply);
  });

  it('imports backups saved before opening animations existed and defaults opening to bloom', async () => {
    const { opening: _omit, ...legacy } = letterAt(1000, { title: 'older note' });
    const file = new Blob([
      JSON.stringify({
        kind: 'notes-backup',
        version: 1,
        exportedAt: 1000,
        letters: [legacy],
        assets: [],
      }),
    ]);
    expect(await importBackup(file)).toBe(1);
    expect((await getLetter(legacy.id))?.opening).toBe('bloom');
  });

  it('keeps whichever copy of a letter was edited last', async () => {
    const local = letterAt(5000, { title: 'local' });
    await putLetter({ ...local, title: 'stale', updatedAt: 1000 });
    const staleBackup = await exportBackup();

    await putLetter(local);
    expect(await importBackup(staleBackup)).toBe(0);
    expect((await getLetter(local.id))?.title).toBe('local');

    const newerBackup = await exportBackup();
    await putLetter({ ...local, title: 'older still', updatedAt: 100 });
    expect(await importBackup(newerBackup)).toBe(1);
    expect((await getLetter(local.id))?.title).toBe('local');
  });

  it('drops malformed entries inside a backup', async () => {
    const good = letterAt(1000, { title: 'good' });
    const file = new Blob([
      JSON.stringify({
        kind: 'notes-backup',
        version: 1,
        exportedAt: 0,
        letters: [good, { id: 'x' }, null],
        assets: [{ hash: 'a'.repeat(64), mime: 'image/png', data: 'AAAA' }, 'junk'],
      }),
    ]);
    expect(await importBackup(file)).toBe(1);
    expect(await getAsset('a'.repeat(64))).toBeUndefined();
  });

  it('reports an empty backup as zero letters', async () => {
    const empty = await exportBackup();
    expect(await importBackup(empty)).toBe(0);
  });

  it('throws BackupFormatError for files that are not backups, writing nothing', async () => {
    const bytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 4, 4]);
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    const hash = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
    const validAsset = { hash, mime: 'image/png', data: btoa(String.fromCharCode(...bytes)) };
    const notBackups = [
      new Blob(['not json']),
      new Blob([JSON.stringify(null)]),
      new Blob([JSON.stringify({ kind: 'other' })]),
      new Blob([JSON.stringify({ kind: 'notes-backup', version: 2, letters: [] })]),
      new Blob([JSON.stringify({ kind: 'notes-backup', version: 1, assets: [validAsset] })]),
    ];
    for (const file of notBackups) {
      await expect(importBackup(file)).rejects.toBeInstanceOf(BackupFormatError);
    }
    expect(await getAsset(hash)).toBeUndefined();
    expect(await listLetters()).toEqual([]);
  });
});

describe('backup recovery of a sent record', () => {
  async function backupOf(letter: Letter): Promise<Blob> {
    await putLetter(letter);
    const backup = await exportBackup();
    await deleteLetter(letter.id);
    return backup;
  }

  it('gives a newer local draft with no sent record the backup\'s record', async () => {
    const sent = sentRecord();
    const letter = letterAt(1000, { title: 'as sent', sent });
    const backup = await backupOf(letter);
    await putLetter({ ...letter, title: 'edited since', updatedAt: 5000, sent: null });

    expect(await importBackup(backup)).toBe(1);
    const stored = await getLetter(letter.id);
    expect(stored?.title).toBe('edited since');
    expect(stored?.updatedAt).toBe(5000);
    expect(stored?.sent).toEqual(sent);
  });

  it('replaces a different edit token from a send just as recent', async () => {
    const letter = letterAt(1000, { title: 'as sent', sent: sentRecord() });
    const backup = await backupOf(letter);
    await putLetter({ ...letter, title: 'edited since', updatedAt: 5000, sent: sentRecord({ editToken: 'corrupt' }) });

    expect(await importBackup(backup)).toBe(1);
    const stored = await getLetter(letter.id);
    expect(stored?.title).toBe('edited since');
    expect(stored?.sent?.editToken).toBe('token-a');
  });

  it('replaces an older local record for a different remote letter', async () => {
    const letter = letterAt(1000, { sent: sentRecord({ sentAt: 2000 }) });
    const backup = await backupOf(letter);
    await putLetter({ ...letter, title: 'edited since', updatedAt: 5000, sent: sentRecord({ remoteId: 'remote-b', sentAt: 1500 }) });

    expect(await importBackup(backup)).toBe(1);
    const stored = await getLetter(letter.id);
    expect(stored?.title).toBe('edited since');
    expect(stored?.sent).toEqual(sentRecord({ sentAt: 2000 }));
  });

  it('keeps a newer local send when the backup holds an older one', async () => {
    const letter = letterAt(1000, { sent: sentRecord({ sentAt: 1000 }) });
    const backup = await backupOf(letter);
    const local: Letter = { ...letter, title: 'sent again', updatedAt: 5000, sent: sentRecord({ remoteId: 'remote-b', editToken: 'token-b', sentAt: 4000 }) };
    await putLetter(local);

    expect(await importBackup(backup)).toBe(0);
    expect(await getLetter(letter.id)).toEqual(local);
  });

  it('takes an older backup record for the letter whose local record was refused', async () => {
    const letter = letterAt(1000, { sent: sentRecord({ sentAt: 1000 }) });
    const backup = await backupOf(letter);
    await putLetter({ ...letter, title: 'edited since', updatedAt: 5000, sent: sentRecord({ editToken: 'corrupt', sentAt: 4000 }) });

    expect(await importBackup(backup, { refusedSentId: letter.id })).toBe(1);
    const stored = await getLetter(letter.id);
    expect(stored?.title).toBe('edited since');
    expect(stored?.sent).toEqual(sentRecord({ sentAt: 1000 }));
  });

  it('applies the refused exception only to the letter it names', async () => {
    const letter = letterAt(1000, { sent: sentRecord({ sentAt: 1000 }) });
    const backup = await backupOf(letter);
    const local: Letter = { ...letter, updatedAt: 5000, sent: sentRecord({ editToken: 'token-b', sentAt: 4000 }) };
    await putLetter(local);

    expect(await importBackup(backup, { refusedSentId: 'some-other-letter' })).toBe(0);
    expect(await getLetter(letter.id)).toEqual(local);
  });

  it('leaves a matching record alone even for the letter named as refused', async () => {
    const letter = letterAt(1000, { sent: sentRecord() });
    const backup = await backupOf(letter);
    const local: Letter = { ...letter, updatedAt: 5000 };
    await putLetter(local);

    expect(await importBackup(backup, { refusedSentId: letter.id })).toBe(0);
    expect(await getLetter(letter.id)).toEqual(local);
  });

  it('leaves a newer local draft alone when its record already matches', async () => {
    const letter = letterAt(1000, { sent: sentRecord() });
    const backup = await backupOf(letter);
    const local: Letter = { ...letter, title: 'edited since', updatedAt: 5000, sent: sentRecord({ visibility: 'passcode', passcode: 'kept' }) };
    await putLetter(local);

    expect(await importBackup(backup)).toBe(0);
    expect(await getLetter(letter.id)).toEqual(local);
  });

  it('keeps a newer local record when the backup has none', async () => {
    const letter = letterAt(1000);
    const backup = await backupOf(letter);
    const local: Letter = { ...letter, updatedAt: 5000, sent: sentRecord() };
    await putLetter(local);

    expect(await importBackup(backup)).toBe(0);
    expect(await getLetter(letter.id)).toEqual(local);
  });
});

describe('backup record', () => {
  it('records what a saved backup holds, and loading a backup leaves the record alone', async () => {
    const a = letterAt(1000, { title: 'a' });
    const b = letterAt(2000, { title: 'b', sent: sentRecord() });
    await putLetter(a);
    await putLetter(b);
    let heard = 0;
    const stop = onBackupRecorded(() => {
      heard += 1;
    });

    const { blob, record } = await createBackup(4242);
    expect(record.savedAt).toBe(4242);
    expect(Object.keys(record.covered).sort()).toEqual([a.id, b.id].sort());
    await recordBackup(record);
    stop();
    expect(heard).toBe(1);
    expect(await getBackupRecord()).toEqual(record);

    await importBackup(blob);
    expect(await getBackupRecord()).toEqual(record);
  });
});
