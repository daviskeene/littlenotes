import { createContext, useContext } from 'react';
import type { BackupStatus } from '../core/backupStatus';
import type { Letter } from '../core/model';
import type { NoteFilter } from '../home/notes';

/** What the shell offers the page inside it. */
export interface ShellApi {
  /** Shows a short status message above the dock, read out by screen readers. */
  notify: (message: string) => void;
  /** Downloads every note as one backup file, records it, and reports how it went. */
  saveBackup: () => void;
  /** Opens the file chooser for a backup to load into this browser. */
  chooseBackup: () => void;
  /** The notes in this browser, without untouched ones, or null until they have been read. */
  letters: readonly Letter[] | null;
  /** Lets home keep `letters` current as notes come and go. */
  reportLetters: (letters: readonly Letter[]) => void;
  /** Whether the latest backup covers the notes here, or null until both have been read. */
  backupStatus: BackupStatus | null;
  /** Counts the backups loaded since the shell mounted, so a page listing notes knows to reload. */
  backupsLoaded: number;
  /** Which notes home shows, chosen in the dock. */
  filter: NoteFilter;
}

export const ShellContext = createContext<ShellApi | null>(null);

/** The shell around the current page; only pages rendered inside `Shell` may call it. */
export function useShell(): ShellApi {
  const api = useContext(ShellContext);
  if (!api) throw new Error('useShell must be called inside <Shell>.');
  return api;
}
