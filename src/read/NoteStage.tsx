import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { QuotesIcon } from '@phosphor-icons/react/dist/csr/Quotes';
import { copy } from '../copy';
import type { AssetResolver, LetterSnapshot } from '../core/model';
import { navigate } from '../core/route';
import { LetterBody } from '../letter/LetterBody';
import { isPreviewSong } from '../letter/previewSong';
import { Soundtrack, type SoundtrackHandle } from '../sound/Soundtrack';
import type { ThemeId } from '../theme/ids';
import { ThemeScope } from '../theme/ThemeScope';
import { ClosedNote } from './ClosedNote';
import { playOpening, type Point } from './opening';
import { SelectionSharePopover } from './SelectionSharePopover';
import { ShareSnippetDialog } from './ShareSnippetDialog';
import { canShareSnippet } from './snippet';
import { useFontsReady } from '../theme/useFontsReady';
import './ReadView.css';

export interface NoteStageProps {
  theme: ThemeId;
  /** The sender's name as written, '' when none. */
  from: string;
  /** When the note was sent, or null to leave the date out. */
  sentAt: number | null;
  /** The note's content, or null while a passcode note is still sealed. */
  snapshot: LetterSnapshot | null;
  resolveAsset: AssetResolver;
  /** True once the note has been opened. */
  open: boolean;
  /**
   * Called from the reader's press on the open button. The song has already
   * been started within the same press when this is called.
   */
  onOpen?: () => void;
  /** Takes the place of the open button while the note is sealed: the passcode field. */
  lock?: ReactNode;
  /**
   * `link` makes the invitation at the end of the note go to the start page;
   * `still` draws it the same but inert, for the writer's preview, where
   * following it would leave the note being written.
   */
  invitation?: 'link' | 'still';
  /**
   * Allows readers to share a snippet image of this note. Strictly false by
   * default and only enabled by `ReadView` on open `link`-visibility notes
   * (never on passcode notes, closed/sealed notes, or writer previews).
   */
  allowSnippetShare?: boolean;
}

/** Rounds a box's centre to a point, for an opening started from the keyboard. */
function centreOf(el: Element): Point {
  const box = el.getBoundingClientRect();
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 };
}

/**
 * The friend's page for one note, closed or open, drawn full-bleed in the
 * note's theme. It is purely presentational: the reader's page (`ReadView`)
 * and the writer's preview (`NotePreview`) both draw exactly this, and only
 * differ in where the note comes from.
 *
 * Closed, the note waits for its theme's typefaces (briefly; see
 * `useFontsReady`) so it is never first seen in a fallback face, then shows
 * `ClosedNote`. Opening plays `playOpening` from where the reader touched.
 * The song's provider player is the first child of the open note's column in
 * both states, so React never moves its frame, which would reload it.
 *
 * Every open note ends with one small line of colophon, "Send your own
 * little note", the last two words linking home. The line is the last thing on the page:
 * at the bottom of the window when the note is shorter than the window, and
 * below the note, reached by scrolling to its end, when the note is longer.
 * It never lies over the note's text. A note whose song is an Apple preview
 * adds the song's credit to the line and floats its player in a dock fixed
 * just above where the line comes to rest, drawn outside the column (which
 * the opening transforms) so it stays put.
 */
export function NoteStage({
  theme,
  from,
  sentAt,
  snapshot,
  resolveAsset,
  open,
  onOpen,
  lock,
  invitation = 'link',
  allowSnippetShare = false,
}: NoteStageProps) {
  const fontsReady = useFontsReady(theme);
  const [leaving, setLeaving] = useState(false);
  const [snippetModal, setSnippetModal] = useState<{ open: boolean; selection: string | null }>({
    open: false,
    selection: null,
  });
  const noteRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLElement>(null);
  const closedRef = useRef<HTMLDivElement>(null);
  const bloomHostRef = useRef<HTMLDivElement>(null);
  const soundtrackRef = useRef<SoundtrackHandle>(null);
  /** Where the reader last pressed on the closed note, for the opening to start from. */
  const pressedAt = useRef<Point | null>(null);
  const wasOpen = useRef(open);

  // Opening: keep the closed note on top while it leaves, and play the transition from the press.
  useLayoutEffect(() => {
    if (!open || wasOpen.current) {
      wasOpen.current = open;
      return;
    }
    wasOpen.current = true;
    const note = noteRef.current;
    const bloomHost = bloomHostRef.current;
    const closed = closedRef.current;
    if (!note || !bloomHost) return;

    const active = document.activeElement;
    const focusWasInside = closed !== null && active instanceof Element && closed.contains(active);
    const origin = pressedAt.current ?? (focusWasInside ? centreOf(active) : null);
    pressedAt.current = null;

    if (closed) {
      // The closed note is held on screen where the reader saw it, over the open note settling in beneath it.
      // While closed, the note's column above it was empty, so it began where that column begins.
      closed.style.top = `${note.getBoundingClientRect().top}px`;
      closed.style.height = `${closed.getBoundingClientRect().height}px`;
      closed.dataset.leaving = '';
    }
    // The open note starts from its top, whichever element scrolls the page.
    note.scrollIntoView({ block: 'start', behavior: 'instant' });
    if (focusWasInside) sheetRef.current?.focus({ preventScroll: true });
    setLeaving(true);
    void playOpening({ closed, note, bloomHost, origin }).then(() => setLeaving(false));
  }, [open]);

  // A note opened some other way than the press (a passcode accepted later) still lands with focus on the sheet.
  useEffect(() => {
    if (open && !leaving && document.activeElement === document.body) sheetRef.current?.focus({ preventScroll: true });
  }, [open, leaving]);

  const start = () => {
    // The press is the gesture that allows sound, so the song starts within it.
    soundtrackRef.current?.start();
    onOpen?.();
  };

  const goHome = (event: MouseEvent<HTMLAnchorElement>) => {
    if (invitation === 'still') {
      event.preventDefault();
      return;
    }
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate('/');
  };

  const song = snapshot?.soundtrack ?? null;
  const preview = isPreviewSong(song);
  const snippetEnabled = useMemo(
    () => canShareSnippet({ allowSnippetShare, open, invitation, snapshot }),
    [allowSnippetShare, open, invitation, snapshot],
  );

  useEffect(() => {
    if (!snippetEnabled) setSnippetModal({ open: false, selection: null });
  }, [snippetEnabled]);

  const invite = (
    <span className="rd-colophon__invite">
      {copy.reader.footerBefore}
      <a
        href="/"
        onClick={goHome}
        aria-disabled={invitation === 'still' || undefined}
        tabIndex={invitation === 'still' ? -1 : undefined}
      >
        {copy.reader.footerName}
      </a>
      {copy.reader.footerAfter}
    </span>
  );
  // On the render where the note has just opened, `wasOpen` has not caught up yet, which keeps the
  // closed note mounted for the layout effect above to lift it out and play it away.
  const showClosed = !open || leaving || !wasOpen.current;

  return (
    <ThemeScope theme={theme} className="rd">
      <main>
        <div ref={noteRef} className={open ? 'rd-note page' : 'rd-note'}>
          {song && !preview && <Soundtrack ref={soundtrackRef} soundtrack={song} opened={open} />}
          {open && snapshot && (
            <article ref={sheetRef} className="sheet rd-sheet" tabIndex={-1}>
              <LetterBody
                title={snapshot.title}
                from={snapshot.from}
                body={snapshot.body}
                assets={snapshot.assets}
                resolveAsset={resolveAsset}
              />
            </article>
          )}
          {open && snapshot && (
            <footer className="rd-colophon">
              {snippetEnabled && (
                <>
                  <button
                    type="button"
                    className="rd-colophon__share"
                    onClick={() => setSnippetModal({ open: true, selection: null })}
                  >
                    <QuotesIcon size={13} />
                    <span>{copy.snippet.trigger}</span>
                  </button>
                  <span className="rd-colophon__dot" aria-hidden="true">
                    {copy.reader.footerSeparator}
                  </span>
                </>
              )}
              {invite}
              {preview && (
                <>
                  <span className="rd-colophon__dot" aria-hidden="true">
                    {copy.reader.footerSeparator}
                  </span>
                  <span>{copy.song.attribution}</span>
                </>
              )}
            </footer>
          )}
        </div>

        {snippetEnabled && (
          <SelectionSharePopover
            sheetRef={sheetRef}
            suspended={snippetModal.open}
            onShare={(selection) => setSnippetModal({ open: true, selection })}
          />
        )}

        {snippetEnabled && snapshot && (
          <ShareSnippetDialog
            snapshot={snapshot}
            theme={theme}
            initialSelection={snippetModal.selection}
            open={snippetModal.open}
            onClose={() => setSnippetModal({ open: false, selection: null })}
          />
        )}

        {showClosed && (
          <div
            ref={closedRef}
            className="rd-closed"
            inert={open}
            aria-hidden={open || undefined}
            onPointerDown={(event) => {
              pressedAt.current = { x: event.clientX, y: event.clientY };
            }}
          >
            {fontsReady && (
              <ClosedNote
                from={from}
                sentAt={sentAt}
                photos={snapshot?.assets ?? []}
                resolveAsset={resolveAsset}
                action={
                  lock ?? (
                    <button type="button" className="rd-open" onClick={start}>
                      {copy.reader.open}
                    </button>
                  )
                }
              />
            )}
          </div>
        )}
      </main>
      {song && preview && (
        <div className="rd-dock">
          <Soundtrack ref={soundtrackRef} soundtrack={song} opened={open} />
        </div>
      )}
      <div ref={bloomHostRef} className="rd-bloom-host" aria-hidden="true" />
    </ThemeScope>
  );
}
