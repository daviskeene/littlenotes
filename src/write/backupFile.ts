import { copy } from '../copy';
import { createBackup, recordBackup } from '../core/drafts';
import type { BackupRecord } from '../core/backupStatus';

/** The writer's local calendar date as YYYY-MM-DD, so the file is named for the day they saved it. */
function localDate(now: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** The parts of a file the File System Access API hands back that saving uses. */
interface WritableFile {
  write(data: Blob): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}

type SaveFilePicker = (options: { suggestedName: string }) => Promise<{ createWritable(): Promise<WritableFile> }>;

/** What saving a backup needs from the browser and the store, so the steps can be tested without either. */
export interface BackupSaveEnv {
  /** The browser's save dialog (`showSaveFilePicker`), where it has one. */
  showSaveFilePicker?: SaveFilePicker;
  /** Hands the file to the browser as a download. */
  download: (blob: Blob, name: string) => void;
  createBackup: (now: number) => Promise<{ blob: Blob; record: BackupRecord }>;
  recordBackup: (record: BackupRecord) => Promise<void>;
  now: () => number;
}

/** `saved` once the file is written, or handed over as a download; `cancelled` when the writer closed the save dialog. */
export type BackupSaveResult = 'saved' | 'cancelled';

function download(blob: Blob, name: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  // Some browsers start the download after the click returns, so the URL outlives it briefly.
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

function browserEnv(): BackupSaveEnv {
  const picker = (window as Window & { showSaveFilePicker?: SaveFilePicker }).showSaveFilePicker;
  return {
    showSaveFilePicker: picker?.bind(window),
    download,
    createBackup,
    recordBackup,
    now: Date.now,
  };
}

function errorName(error: unknown): string {
  return typeof error === 'object' && error !== null && 'name' in error ? String(error.name) : '';
}

/**
 * Saves every draft as one backup file and records what it holds, so home
 * can tell which notes the latest backup covers. Home, About and the send
 * dialog all save backups, so they share this one way of naming and saving them.
 *
 * Where the browser has a save dialog that reports its outcome (the File
 * System Access API), the dialog opens first, while the press that asked for
 * it still counts as one, and the backup is recorded only once the file is
 * written: closing the dialog records nothing. Elsewhere the file is handed
 * over as a download, which says nothing about whether it was kept, so the
 * backup is recorded as soon as the download starts. `prepare` runs after the
 * dialog and before the backup is made, such as to let pending edits land.
 */
export async function saveBackupFile(
  prepare?: () => Promise<unknown>,
  env: BackupSaveEnv = browserEnv(),
): Promise<BackupSaveResult> {
  const now = env.now();
  const name = copy.library.backupFileName(localDate(new Date(now)));

  let file: WritableFile | null = null;
  if (env.showSaveFilePicker) {
    try {
      const handle = await env.showSaveFilePicker({ suggestedName: name });
      file = await handle.createWritable();
    } catch (error) {
      if (errorName(error) === 'AbortError') return 'cancelled';
      // A dialog the page may not open here (no recent press, or a restricted frame) falls back to a download.
      if (errorName(error) !== 'SecurityError' && errorName(error) !== 'NotAllowedError') throw error;
    }
  }

  try {
    await prepare?.();
    const { blob, record } = await env.createBackup(now);
    if (file) {
      await file.write(blob);
      await file.close();
    } else {
      env.download(blob, name);
    }
    await env.recordBackup(record);
    return 'saved';
  } catch (error) {
    // A half-written file is discarded rather than left looking like a backup.
    await file?.abort().catch(() => undefined);
    throw error;
  }
}
