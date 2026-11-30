import { describe, expect, it, vi } from 'vitest';
import type { BackupRecord } from '../core/backupStatus';
import { saveBackupFile, type BackupSaveEnv } from './backupFile';

const NOW = new Date(2026, 10, 30, 9, 30).getTime();
const RECORD: BackupRecord = { savedAt: NOW, versions: {} } as unknown as BackupRecord;

function env(overrides: Partial<BackupSaveEnv> = {}) {
  const writes: Blob[] = [];
  const file = {
    write: vi.fn(async (blob: Blob) => {
      writes.push(blob);
    }),
    close: vi.fn(async () => undefined),
    abort: vi.fn(async () => undefined),
  };
  const base: BackupSaveEnv = {
    download: vi.fn(),
    createBackup: vi.fn(async () => ({ blob: new Blob(['{}']), record: RECORD })),
    recordBackup: vi.fn(async () => undefined),
    now: () => NOW,
    ...overrides,
  };
  return { base, file, writes };
}

function abortError(): Error {
  const error = new Error('The user aborted a request.');
  error.name = 'AbortError';
  return error;
}

describe('saveBackupFile', () => {
  it('writes through the save dialog and records the backup once the file is closed', async () => {
    const { base, file, writes } = env();
    const picker = vi.fn(async () => ({ createWritable: async () => file }));
    await expect(saveBackupFile(undefined, { ...base, showSaveFilePicker: picker })).resolves.toBe('saved');
    expect(picker).toHaveBeenCalledWith({ suggestedName: expect.stringContaining('2026-11-30') });
    expect(writes).toHaveLength(1);
    expect(file.close).toHaveBeenCalled();
    expect(base.recordBackup).toHaveBeenCalledWith(RECORD);
    expect(base.download).not.toHaveBeenCalled();
  });

  it('records nothing and makes no backup when the dialog is closed', async () => {
    const { base } = env();
    const picker = vi.fn(async () => {
      throw abortError();
    });
    await expect(saveBackupFile(undefined, { ...base, showSaveFilePicker: picker })).resolves.toBe('cancelled');
    expect(base.createBackup).not.toHaveBeenCalled();
    expect(base.recordBackup).not.toHaveBeenCalled();
    expect(base.download).not.toHaveBeenCalled();
  });

  it('opens the dialog before running `prepare`, so the press still allows it', async () => {
    const order: string[] = [];
    const { base, file } = env();
    const picker = vi.fn(async () => {
      order.push('dialog');
      return { createWritable: async () => file };
    });
    await saveBackupFile(async () => order.push('prepare'), { ...base, showSaveFilePicker: picker });
    expect(order).toEqual(['dialog', 'prepare']);
  });

  it('discards the file and records nothing when writing fails', async () => {
    const { base, file } = env();
    file.write.mockRejectedValueOnce(new Error('Disk full'));
    const picker = vi.fn(async () => ({ createWritable: async () => file }));
    await expect(saveBackupFile(undefined, { ...base, showSaveFilePicker: picker })).rejects.toThrow('Disk full');
    expect(file.abort).toHaveBeenCalled();
    expect(base.recordBackup).not.toHaveBeenCalled();
  });

  it('downloads the file and records the backup as the download starts where there is no save dialog', async () => {
    const { base } = env();
    await expect(saveBackupFile(undefined, base)).resolves.toBe('saved');
    expect(base.download).toHaveBeenCalledWith(expect.any(Blob), expect.stringContaining('2026-11-30'));
    expect(base.recordBackup).toHaveBeenCalledWith(RECORD);
  });

  it('falls back to a download when the page may not open the dialog', async () => {
    const { base } = env();
    const picker = vi.fn(async () => {
      const error = new Error('Must be handling a user gesture to show a file picker.');
      error.name = 'SecurityError';
      throw error;
    });
    await expect(saveBackupFile(undefined, { ...base, showSaveFilePicker: picker })).resolves.toBe('saved');
    expect(base.download).toHaveBeenCalled();
    expect(base.recordBackup).toHaveBeenCalled();
  });
});
