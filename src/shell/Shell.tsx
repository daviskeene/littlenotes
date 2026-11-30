import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { ArchiveIcon } from '@phosphor-icons/react/dist/csr/Archive';
import { InfoIcon } from '@phosphor-icons/react/dist/csr/Info';
import { PaperPlaneTiltIcon } from '@phosphor-icons/react/dist/csr/PaperPlaneTilt';
import { PencilSimpleLineIcon } from '@phosphor-icons/react/dist/csr/PencilSimpleLine';
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus';
import { NotesIcon } from '../ui/NotesIcon';
import { backupStatus, needsBackup, type BackupRecord } from '../core/backupStatus';
import { BackupFormatError, getBackupRecord, importBackup, listLetters, onBackupRecorded } from '../core/drafts';
import type { Letter } from '../core/model';
import { navigate } from '../core/route';
import { copy } from '../copy';
import { isUntouched, type NoteFilter } from '../home/notes';
import { cachedLetters } from '../home/session';
import { TemplateGrid } from '../home/Templates';
import { useNotice } from '../home/useNotice';
import { ToolDock, type ToolDockEntry } from '../ui/ToolDock';
import { Tray } from '../ui/Tray';
import { saveBackupFile } from '../write/backupFile';
import { whenSaved } from '../write/saveQueue';
import { BackupPanel } from './BackupPanel';
import { ShellContext, type ShellApi } from './ShellContext';
import { useStartNote } from './startNote';
import './shell.css';

/** The pages that sit inside the shell. The editor and the reader's page are full screen and have none. */
export type ShellPage = 'home' | 'about';

type TrayId = 'write' | 'backup';

const TRAY_IDS: Record<TrayId, string> = { write: 'desk-write-tray', backup: 'desk-backup-tray' };

/** The canvas colour, also painted past the page's ends when it overscrolls. */
const PAGE_COLOUR = '#f2f2f4';

function usePageColour(): void {
  useLayoutEffect(() => {
    const root = document.documentElement;
    const saved = root.style.backgroundColor;
    root.style.backgroundColor = PAGE_COLOUR;
    return () => {
      root.style.backgroundColor = saved;
    };
  }, []);
}

/**
 * The notes in this browser and the record of the latest backup, from home's
 * last list when there is one. Home reports every change to its list; a
 * backup saved anywhere, including from the send dialog, reports itself.
 */
function useBackupState() {
  const [letters, setLetters] = useState<readonly Letter[] | null>(() => {
    const cached = cachedLetters();
    return cached ? cached.filter((letter) => !isUntouched(letter)) : null;
  });
  const [record, setRecord] = useState<BackupRecord | null | undefined>(undefined);

  const readLetters = useCallback(() => {
    listLetters().then(
      (all) => setLetters(all.filter((letter) => !isUntouched(letter))),
      () => setLetters((prev) => prev ?? []),
    );
  }, []);

  useEffect(() => {
    if (letters === null) readLetters();
    // Only the first answer is read here; home reports changes after that.
  }, []);

  useEffect(() => {
    let live = true;
    const read = () =>
      getBackupRecord().then(
        (value) => live && setRecord(value),
        () => live && setRecord(null),
      );
    void read();
    const stop = onBackupRecorded(() => void read());
    return () => {
      live = false;
      stop();
    };
  }, []);

  const status = useMemo(
    () => (letters && record !== undefined ? backupStatus(letters, record) : null),
    [letters, record],
  );
  return { letters, setLetters, readLetters, status };
}

interface ShellProps {
  page: ShellPage;
  children: ReactNode;
}

/**
 * The frame around home and About: a quiet dotted canvas with the app's mark
 * and wordmark at its top left, and the same floating dock the editor has at
 * the bottom. The dock holds Write, which opens a tray of templates; the
 * choice of which notes home shows; Backup, whose tray says whether the
 * latest backup covers the notes here and saves or loads one; and About.
 * The shell also owns the status message above the dock and the backup file
 * chooser, which pages reach through `useShell`.
 */
export function Shell({ page, children }: ShellProps) {
  const { text: noticeText, notify } = useNotice();
  const { letters, setLetters, readLetters, status } = useBackupState();
  const [backupsLoaded, setBackupsLoaded] = useState(0);
  const [filter, setFilter] = useState<NoteFilter>('all');
  const [tray, setTray] = useState<TrayId | null>(null);
  const { choose, creating } = useStartNote();
  const fileRef = useRef<HTMLInputElement>(null);
  const mainRef = useRef<HTMLElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const shownPage = useRef(page);
  const backupHeadingId = useId();

  usePageColour();

  // Moving between shell pages starts the new one at its top, or at the section its link names, and announces it.
  useLayoutEffect(() => {
    if (shownPage.current === page) return;
    shownPage.current = page;
    setTray(null);
    const hash = decodeURIComponent(window.location.hash.slice(1));
    const target = hash ? document.getElementById(hash) : null;
    if (target) {
      target.scrollIntoView({ block: 'start' });
      target.querySelector<HTMLElement>('h2')?.focus({ preventScroll: true });
      return;
    }
    // Home puts its own scroll back where the writer left it.
    if (page !== 'home') window.scrollTo(0, 0);
    mainRef.current?.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
  }, [page]);

  const saveBackup = useCallback(async () => {
    try {
      // Closing the save dialog is the writer's choice, so it needs no word.
      if ((await saveBackupFile(whenSaved)) === 'saved') notify(copy.library.backupSaved);
    } catch {
      notify(copy.library.backupSaveFailed);
    }
  }, [notify]);

  const loadBackup = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    // Cleared so choosing the same file again still fires a change.
    event.target.value = '';
    if (!file) return;
    let count: number;
    try {
      count = await importBackup(file);
    } catch (error) {
      notify(error instanceof BackupFormatError ? copy.library.backupLoadFailed : copy.library.backupStoreFailed);
      return;
    }
    notify(copy.library.backupLoaded(count));
    readLetters();
    setBackupsLoaded((n) => n + 1);
  };

  const api: ShellApi = useMemo(
    () => ({
      notify,
      saveBackup: () => void saveBackup(),
      chooseBackup: () => fileRef.current?.click(),
      letters,
      reportLetters: setLetters,
      backupStatus: status,
      backupsLoaded,
      filter,
    }),
    [notify, saveBackup, letters, setLetters, status, backupsLoaded, filter],
  );

  const count = letters?.length ?? 0;
  const hasNotes = letters === null ? null : count > 0;

  const dock: ToolDockEntry[] = [
    { id: 'write', kind: 'primary', label: copy.shell.dock.write, icon: PlusIcon, controls: TRAY_IDS.write },
    { kind: 'separator', id: 'after-write' },
    {
      kind: 'choice',
      id: 'filter',
      label: copy.home.filters.label,
      value: page === 'home' && hasNotes !== false ? filter : null,
      // With no notes there is nothing to filter, so the choice is shown but rests.
      disabled: hasNotes === false,
      options: [
        { id: 'all', label: copy.home.filters.all, icon: NotesIcon },
        { id: 'drafts', label: copy.home.filters.drafts, icon: PencilSimpleLineIcon },
        { id: 'sent', label: copy.home.filters.sent, icon: PaperPlaneTiltIcon },
      ],
    },
    { kind: 'separator', id: 'after-filter' },
    {
      id: 'backup',
      label: copy.shell.dock.backup,
      icon: ArchiveIcon,
      controls: TRAY_IDS.backup,
      badge: status && needsBackup(status) ? copy.shell.dock.backupBehind : undefined,
    },
    { kind: 'link', id: 'about', label: copy.shell.about, icon: InfoIcon, href: '/about', current: page === 'about' },
  ];

  const select = (id: string) => {
    if (id === 'write' || id === 'backup') {
      openerRef.current = document.querySelector<HTMLElement>(`.desk .ui-dock [data-dock-id="${id}"]`);
      setTray((open) => (open === id ? null : id));
      return;
    }
    setTray(null);
    if (id === 'about') {
      navigate('/about');
      return;
    }
    setFilter(id as NoteFilter);
    if (page !== 'home') navigate('/');
  };

  const closeTray = useCallback(() => setTray(null), []);

  const follow = (to: string) => (event: MouseEvent<HTMLAnchorElement>) => {
    // Modified clicks keep their usual meaning, such as opening the page in a new tab.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(to);
  };

  return (
    <ShellContext.Provider value={api}>
      <div className="desk" data-page={page}>
        <a className="desk__skip" href="#content">
          {copy.shell.skipToContent}
        </a>
        <a
          className="desk__ident"
          href="/"
          aria-label={copy.shell.homeLabel}
          aria-current={page === 'home' ? 'page' : undefined}
          onClick={follow('/')}
        >
          {/* Two sheets, one set forward of the other with an N cut from it: a note passing from its writer to a friend. */}
          <svg className="desk__mark" viewBox="0 0 64 64" aria-hidden="true">
            <defs>
              <mask id="desk-mark-back">
                <rect width="64" height="64" fill="#fff" />
                <rect x="18.5" y="14.5" width="41" height="45" rx="11.5" fill="#000" />
              </mask>
              <mask id="desk-mark-front">
                <rect width="64" height="64" fill="#fff" />
                <path
                  d="M32 46V28.5L46 45.5V28"
                  fill="none"
                  stroke="#000"
                  strokeWidth="4.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </mask>
            </defs>
            <rect x="7" y="6" width="34" height="38" rx="9" mask="url(#desk-mark-back)" />
            <rect x="22" y="18" width="34" height="38" rx="9" mask="url(#desk-mark-front)" />
          </svg>
          <span className="desk__wordmark">{copy.meta.appTitle}</span>
        </a>

        <main id="content" ref={mainRef} className="desk__main" tabIndex={-1}>
          {children}
        </main>

        <div className="desk__edge" aria-hidden="true" />

        <Tray
          id={TRAY_IDS.write}
          open={tray === 'write'}
          onClose={closeTray}
          label={copy.home.startHeading}
          closeLabel={copy.common.close}
          returnFocusRef={openerRef}
          size="fit"
          initialFocus="first"
          closeOnOutsidePress
        >
          <TemplateGrid variant="tray" onChoose={choose} busy={creating} />
        </Tray>

        <Tray
          id={TRAY_IDS.backup}
          open={tray === 'backup'}
          onClose={closeTray}
          label={copy.shell.dock.backup}
          closeLabel={copy.common.close}
          returnFocusRef={openerRef}
          size="fit"
          initialFocus="first"
          closeOnOutsidePress
        >
          <BackupPanel
            count={count}
            status={status ?? { kind: 'empty' }}
            headingId={backupHeadingId}
            onSave={api.saveBackup}
            onLoad={api.chooseBackup}
            onLeave={closeTray}
          />
        </Tray>

        <ToolDock label={copy.shell.dock.label} items={dock} activeId={tray} onSelect={select} />

        <input
          ref={fileRef}
          type="file"
          accept="application/json,.json"
          hidden
          tabIndex={-1}
          onChange={(event) => void loadBackup(event)}
        />

        <p className="desk-notice" role="status" data-shown={noticeText ? '' : undefined}>
          {noticeText}
        </p>
      </div>
    </ShellContext.Provider>
  );
}
