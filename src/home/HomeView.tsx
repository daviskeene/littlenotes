import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { deleteLetter, listLetters, pruneAssets } from '../core/drafts';
import type { Letter } from '../core/model';
import { deleteRemoteLetter, fetchLetterOpensBatch, RemoteError } from '../core/remote';
import { copy } from '../copy';
import { useShell } from '../shell/ShellContext';
import { useStartNote } from '../shell/startNote';
import { whenSaved } from '../write/saveQueue';
import { DeleteDialog } from './DeleteDialog';
import { Gallery } from './Gallery';
import { deskGrid, GRID_UNIT } from './deskGrid';
import { filterLetters, isUntouched, newestFirst, TEMPLATES } from './notes';
import {
  cacheLetters,
  cachedLetters,
  cacheOpens,
  cachedOpens,
  forgetLetter,
  homeScroll,
  rememberLetter,
  takeHomeFlash,
  clearLastOpened,
  lastOpenedLetter,
} from './session';
import { TemplateGrid } from './Templates';
import './home.css';

/** Unreferenced photos are cleared once per page load, and again after a delete. */
let assetsPruned = false;

/**
 * Loads the writer's notes, first removing any that were started and left
 * exactly as they began, so an abandoned "New note" leaves no empty card.
 */
async function loadLetters(): Promise<Letter[]> {
  await whenSaved();
  const all = await listLetters();
  const untouched = all.filter(isUntouched);
  for (const letter of untouched) {
    await deleteLetter(letter.id).catch(() => undefined);
    forgetLetter(letter.id);
  }
  if (!assetsPruned || untouched.length > 0) {
    assetsPruned = true;
    void pruneAssets().catch(() => 0);
  }
  return newestFirst(all.filter((letter) => !isUntouched(letter)));
}

/** Phones get two fluid columns instead of the desk's fixed card sizes (see deskGrid.ts). */
const COMPACT_QUERY = '(max-width: 640px)';

/** The width home's content box can give the gallery, and whether the window is phone-sized, kept current. */
function useCanvasWidth(ref: RefObject<HTMLElement | null>): { available: number; compact: boolean } {
  const [size, setSize] = useState(() => ({
    available: Math.max(0, window.innerWidth - 48),
    compact: window.matchMedia(COMPACT_QUERY).matches,
  }));
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const measure = () => {
      const style = getComputedStyle(el);
      const available = el.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      const compact = window.matchMedia(COMPACT_QUERY).matches;
      setSize((prev) => (prev.available === available && prev.compact === compact ? prev : { available, compact }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return size;
}

/**
 * Home, inside the app shell: the writer's notes laid out on the canvas, the
 * few large and centred, many on a grid of smaller cards; with no notes yet,
 * the templates themselves at full size. The dock chooses which notes show
 * and opens the Write and Backup trays; deleting a note lives here. Home
 * reloads its notes when a backup is loaded, and tells the shell its list
 * so the backup status stays true.
 */
export default function HomeView() {
  const cached = cachedLetters();
  const [letters, setLetters] = useState<Letter[] | null>(cached ? cached.filter((l) => !isUntouched(l)) : null);
  const [opens, setOpens] = useState<Record<string, number> | null>(cachedOpens);
  const [fresh, setFresh] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [current, setCurrent] = useState(0);
  // Cards animate between layouts only once the first list has settled, so arriving never moves them.
  const [settled, setSettled] = useState(false);
  const [deleting, setDeleting] = useState<Letter | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const { notify, reportLetters, backupsLoaded, filter } = useShell();
  const { choose, creating } = useStartNote();
  const rootRef = useRef<HTMLDivElement>(null);
  const links = useRef<(HTMLAnchorElement | null)[]>([]);
  const templatesRef = useRef<HTMLDivElement>(null);
  const focusAfterDelete = useRef<number | null>(null);

  useEffect(() => {
    document.title = copy.meta.appTitle;
    const flash = takeHomeFlash();
    if (flash) notify(flash);
  }, [notify]);

  // Coming back from a note returns the gallery to where it was scrolled.
  useLayoutEffect(() => {
    if (cached) window.scrollTo(0, homeScroll());
    // Only on arrival; later list changes keep the writer's own scroll.
  }, []);

  const reload = useCallback(async () => {
    const list = await loadLetters();
    cacheLetters(list);
    for (const letter of list) rememberLetter(letter.id);
    setLetters(list);
    setNow(Date.now());
    setFresh(true);
  }, []);

  // Runs again whenever the shell loads a backup, so the notes it brought in appear.
  useEffect(() => {
    reload().catch(() => {
      setLetters((prev) => prev ?? []);
      setFresh(true);
    });
  }, [reload, backupsLoaded]);

  useEffect(() => {
    if (letters) reportLetters(letters);
  }, [letters, reportLetters]);

  useEffect(() => {
    if (fresh && !settled) setSettled(true);
  }, [fresh, settled]);

  // A new filter starts the keyboard at the first card it shows.
  useEffect(() => setCurrent(0), [filter]);

  // Coming back from a note puts focus on its card, so the keyboard carries on from where it was.
  const [returningTo] = useState(lastOpenedLetter);
  useEffect(() => {
    const id = returningTo;
    if (!fresh || !letters || !id || lastOpenedLetter() !== id) return;
    clearLastOpened();
    const index = letters.findIndex((letter) => letter.id === id);
    if (index === -1 || document.activeElement !== document.body) return;
    setCurrent(index);
    links.current[index]?.focus({ preventScroll: true });
  }, [fresh, letters, returningTo]);

  // Relative times such as "5 minutes ago" stay true while the page is left open.
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  // Fetch envelope open counts for all sent notes in one batch, and refresh when the tab returns to focus.
  const sentQuery = JSON.stringify(
    (letters ?? []).flatMap((letter) =>
      letter.sent ? [{ remoteId: letter.sent.remoteId, editToken: letter.sent.editToken }] : [],
    ),
  );
  useEffect(() => {
    const sentLetters = JSON.parse(sentQuery) as { remoteId: string; editToken: string }[];
    if (sentLetters.length === 0) return;
    let controller: AbortController | null = null;
    const load = () => {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      fetchLetterOpensBatch(sentLetters, signal).then(
        (counts) => {
          if (signal.aborted) return;
          cacheOpens(counts);
          setOpens(counts);
        },
        () => {
          // Keep any previously known counts while offline or when the server is unreachable.
        },
      );
    };
    load();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') load();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      controller?.abort();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [sentQuery]);

  const visible = letters ? filterLetters(letters, filter) : [];
  const { available, compact } = useCanvasWidth(rootRef);
  const grid = deskGrid({ available, total: letters?.length ?? 0, visible: visible.length, compact });
  // On first run the templates lie on the canvas at the size of a full gallery's cards.
  const templateGrid = deskGrid({ available, total: TEMPLATES.length, visible: TEMPLATES.length, compact });

  // After a delete, focus moves to the card that took the deleted one's place.
  useEffect(() => {
    const index = focusAfterDelete.current;
    if (index === null || deleting) return;
    focusAfterDelete.current = null;
    const target = links.current[Math.min(index, visible.length - 1)];
    if (target) target.focus();
    else templatesRef.current?.querySelector<HTMLElement>('.template')?.focus();
  }, [deleting, visible.length]);

  const askDelete = useCallback((letter: Letter) => {
    setDeleteError(null);
    setDeleting(letter);
  }, []);

  const finishDelete = async (takeDown: boolean) => {
    const target = deleting;
    if (!target) return;
    if (takeDown && target.sent) {
      setDeleteBusy(true);
      setDeleteError(null);
      try {
        await deleteRemoteLetter(target.sent.remoteId, target.sent.editToken);
      } catch (error) {
        // A letter that is already gone is exactly what taking it down asks for.
        if (!(error instanceof RemoteError && error.code === 'not_found')) {
          setDeleteBusy(false);
          setDeleteError(copy.library.takeDownFailed);
          return;
        }
      }
    }
    await whenSaved();
    await deleteLetter(target.id);
    forgetLetter(target.id);
    void pruneAssets().catch(() => 0);
    const rest = (letters ?? []).filter((letter) => letter.id !== target.id);
    focusAfterDelete.current = Math.max(0, visible.findIndex((letter) => letter.id === target.id));
    cacheLetters(rest);
    setLetters(rest);
    setDeleteBusy(false);
    setDeleting(null);
  };

  const hasNotes = letters !== null && letters.length > 0;
  const firstRun = letters !== null && letters.length === 0;

  // The canvas's dots are drawn from the gallery's left edge, so every gutter runs down a line of them.
  const style = { '--grid-w': `${(firstRun ? templateGrid : grid).width}px` } as CSSProperties;
  const templateStyle = {
    '--cols': templateGrid.columns,
    '--card': `${templateGrid.card}px`,
    '--gap': `${templateGrid.gap}px`,
  } as CSSProperties;

  return (
    <div ref={rootRef} className="home" data-fresh={fresh || undefined} data-compact={compact || undefined} style={style}>
      <h1 className="visually-hidden" tabIndex={-1}>
        {copy.meta.appTitle}
      </h1>

      {firstRun && (
        <div className="home__first" ref={templatesRef} style={templateStyle}>
          <p className="home__lede">{copy.home.firstRun}</p>
          <TemplateGrid variant="page" onChoose={choose} busy={creating} />
        </div>
      )}

      {hasNotes && (
        <section className="home__notes">
          <h2 className="visually-hidden">{copy.library.label}</h2>
          {visible.length > 0 ? (
            <Gallery
              letters={visible}
              now={now}
              opens={opens}
              current={current}
              onCurrentChange={setCurrent}
              onDelete={askDelete}
              links={links}
              grid={grid}
              animate={settled}
            />
          ) : (
            <p
              className="home__empty"
              // The page's centre falls on a column of dots or between two, by the width of the grid the dots start from.
              data-centre={(grid.width / 2) % GRID_UNIT === GRID_UNIT / 2 ? 'dot' : 'between'}
            >
              {filter === 'sent' ? copy.home.emptySent : copy.home.emptyDrafts}
            </p>
          )}
        </section>
      )}

      <DeleteDialog
        letter={deleting}
        busy={deleteBusy}
        error={deleteError}
        onCancel={() => setDeleting(null)}
        onDelete={() => void finishDelete(false)}
        onTakeDown={() => void finishDelete(true)}
      />
    </div>
  );
}
