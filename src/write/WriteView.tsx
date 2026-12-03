import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import { CaretLeftIcon } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { ImageIcon } from '@phosphor-icons/react/dist/csr/Image';
import { MusicNotesIcon } from '@phosphor-icons/react/dist/csr/MusicNotes';
import { PaletteIcon } from '@phosphor-icons/react/dist/csr/Palette';
import { StickerIcon } from '@phosphor-icons/react/dist/csr/Sticker';
import { TextAaIcon } from '@phosphor-icons/react/dist/csr/TextAa';
import { getLetter, localAssetResolver, pruneAssets } from '../core/drafts';
import {
  newLetter,
  parseTemplateId,
  toSnapshot,
  type SoundtrackAttrs,
  type Letter,
  type LetterSnapshot,
  type StickerId,
} from '../core/model';
import { navigate } from '../core/route';
import { copy } from '../copy';
import { NotePreview } from '../read/NotePreview';
import type { OpeningId } from '../read/openingIds';
import { SendDialog } from '../send/SendDialog';
import { SoundtrackChooser } from '../sound/SoundtrackChooser';
import type { ThemeId } from '../theme/ids';
import { ThemeScope } from '../theme/ThemeScope';
import { Button } from '../ui/Button';
import { FloatingBar } from '../ui/FloatingBar';
import { IconButton } from '../ui/IconButton';
import { ToolDock, type ToolDockItem } from '../ui/ToolDock';
import { Tray } from '../ui/Tray';
import { LetterEditor, type LetterEditorHandle } from './LetterEditor';
import { enqueueSentRecord, whenSaved } from './saveQueue';
import { editedSinceSending } from './sentState';
import { PhotoTray, StickerTray, TextTray, ThemeTray } from './Trays';
import { useNotice } from './useNotice';
import './write.css';

export interface WriteViewProps {
  /** The local note to edit; one never saved at this id starts blank and is stored once something is written. */
  letterId: string;
}

type TrayId = 'theme' | 'text' | 'photo' | 'sticker' | 'song';

const TRAY_ID = 'write-tray';

const DOCK: readonly (ToolDockItem & { id: TrayId; trayLabel: string })[] = [
  { id: 'theme', label: copy.dock.theme, trayLabel: copy.dock.trays.themeLabel, icon: PaletteIcon, controls: TRAY_ID },
  { id: 'text', label: copy.dock.text, trayLabel: copy.dock.trays.textLabel, icon: TextAaIcon, controls: TRAY_ID },
  { id: 'photo', label: copy.dock.photo, trayLabel: copy.dock.trays.photoLabel, icon: ImageIcon, controls: TRAY_ID },
  { id: 'sticker', label: copy.dock.sticker, trayLabel: copy.dock.trays.stickerLabel, icon: StickerIcon, controls: TRAY_ID },
  { id: 'song', label: copy.dock.song, trayLabel: copy.dock.trays.songLabel, icon: MusicNotesIcon, controls: TRAY_ID },
];

/** Unreferenced images are cleared once per page load, before anything new can be added. */
let pruned = false;

/** A precise pointer with a keyboard at hand, where moving focus into a field does not raise a screen keyboard. */
function deskPointer(): boolean {
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

/**
 * The writing screen. The note fills the window in its theme, and the chrome
 * floats over it: going back home at the top left, Preview and Send at the
 * top right, and the tool dock at the bottom, whose trays restyle the note,
 * style its text, add photos and stickers, and choose its song. Trays are not
 * modal: the note scrolls and takes typing beside an open one, and the page
 * grows at the bottom by the tray's height so the end of the note can always
 * be brought above it.
 */
export default function WriteView({ letterId }: WriteViewProps) {
  const [initial, setInitial] = useState<Letter | null>(null);
  const [current, setCurrent] = useState<Letter | null>(null);
  const [tray, setTray] = useState<TrayId | null>(null);
  // The tray's content stays while it plays its exit, after `tray` has gone back to null.
  const [shownTray, setShownTray] = useState<TrayId>('theme');
  const [sending, setSending] = useState<Letter | null>(null);
  const [preview, setPreview] = useState<LetterSnapshot | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const editorRef = useRef<LetterEditorHandle>(null);
  const pageRef = useRef<HTMLElement>(null);
  const returnRef = useRef<HTMLElement | null>(null);
  const previewRef = useRef<HTMLButtonElement>(null);
  const scrollRef = useRef(0);
  const { text: noticeText, notify, setHint } = useNotice();

  // The reader titles the tab after the note, and its footer link comes here without a page load.
  useEffect(() => {
    document.title = copy.meta.appTitle;
  }, []);

  useEffect(() => {
    let live = true;
    (async () => {
      await whenSaved();
      if (!pruned) {
        pruned = true;
        await pruneAssets().catch(() => 0);
      }
      const stored = await getLetter(letterId).catch(() => undefined);
      if (!live) return;
      const letter = stored ?? { ...newLetter(), id: letterId };
      setInitial(letter);
      setCurrent(letter);
    })();
    return () => {
      live = false;
    };
  }, [letterId]);

  const onSaved = useCallback((saved: Letter) => setCurrent(saved), []);

  const flush = (): Letter | null => editorRef.current?.flush() ?? null;

  const goHome = async () => {
    flush();
    await whenSaved();
    navigate('/');
  };

  const selectTool = (id: string) => {
    returnRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const next = id as TrayId;
    if (tray !== next) setShownTray(next);
    setTray((open) => (open === next ? null : next));
  };

  const closeTray = useCallback(() => setTray(null), []);

  // The page grows by the open tray's height, so the end of the note can be scrolled above it.
  useLayoutEffect(() => {
    const root = pageRef.current;
    const el = document.getElementById(TRAY_ID);
    if (!root) return;
    if (!tray || !el) {
      root.style.removeProperty('--write-tray-h');
      return;
    }
    const measure = () => root.style.setProperty('--write-tray-h', `${el.offsetHeight}px`);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [tray, shownTray]);

  const changeTheme = (theme: ThemeId) => editorRef.current?.update({ theme });
  const changeSoundtrack = (soundtrack: SoundtrackAttrs | null) => editorRef.current?.update({ soundtrack });
  const changeOpening = useCallback((opening: OpeningId) => {
    editorRef.current?.update({ opening });
    setSending((prev) => (prev ? { ...prev, opening } : prev));
  }, []);

  const addPhotos = (files: File[]) => {
    editorRef.current?.addPhotos(files);
    setTray(null);
  };

  /** The lowest point of the window a new sticker can land in view: above the open tray, or above the dock. */
  const addSticker = (id: StickerId) => {
    const cover = document.getElementById(TRAY_ID) ?? document.querySelector('.write .ui-dock');
    const bottom = cover ? cover.getBoundingClientRect().top - 12 : window.innerHeight;
    editorRef.current?.addSticker(id, bottom);
  };

  const openPreview = async () => {
    const letter = flush();
    if (!letter) return;
    await whenSaved();
    setTray(null);
    scrollRef.current = window.scrollY;
    setPreview(toSnapshot(letter, Date.now()));
  };

  const exitPreview = useCallback(() => setPreview(null), []);

  // Leaving the preview returns to the same place in the note, with the keyboard on Preview.
  const wasPreviewing = useRef(false);
  useLayoutEffect(() => {
    if (wasPreviewing.current && !preview) {
      window.scrollTo(0, scrollRef.current);
      previewRef.current?.focus({ preventScroll: true });
    }
    wasPreviewing.current = preview !== null;
  }, [preview]);

  const openSend = () => {
    const letter = flush();
    if (!letter) return;
    setTray(null);
    setSending(letter);
  };

  // A send can finish after its dialog closed; the sheet records it either way.
  const onLetterChange = useCallback((letter: Letter) => {
    const editorHandle = editorRef.current;
    if (editorHandle && editorHandle.id === letter.id) editorHandle.adoptSent(letter);
    else void enqueueSentRecord(letter);
    setSending((prev) => (prev && prev.id === letter.id ? letter : prev));
  }, []);

  const theme = current?.theme ?? initial?.theme ?? 'plain';
  const template = parseTemplateId(initial?.template);
  const edited = current ? editedSinceSending(current) : false;
  const trayItem = DOCK.find((item) => item.id === shownTray) ?? DOCK[0];

  return (
    <>
      <ThemeScope theme={theme} className="write" hidden={preview !== null}>
        <FloatingBar placement="top-start" className="write-back">
          <IconButton label={copy.editor.backToHome} icon={<CaretLeftIcon />} onClick={() => void goHome()} />
        </FloatingBar>
        <FloatingBar placement="top-end" className="write-actions">
          {edited && <span className="write-status">{copy.editor.editedSinceSending}</span>}
          <Button ref={previewRef} variant="quiet" size="sm" disabled={!initial} onClick={() => void openPreview()}>
            {copy.preview.trigger}
          </Button>
          <Button variant="primary" size="sm" disabled={!initial} onClick={openSend}>
            {copy.send.trigger}
          </Button>
        </FloatingBar>

        <main ref={pageRef} className="page write-page">
          {initial ? (
            <LetterEditor
              ref={editorRef}
              initial={initial}
              template={template}
              onReady={setEditor}
              onSaved={onSaved}
              notify={notify}
              setHint={setHint}
            />
          ) : (
            <div className="sheet" />
          )}
        </main>

        <p className="write-notice" role="status">
          {noticeText}
        </p>

        <Tray
          id={TRAY_ID}
          open={tray !== null}
          onClose={closeTray}
          label={trayItem.trayLabel}
          closeLabel={copy.common.close}
          returnFocusRef={returnRef}
        >
          <div className="write-tray" data-tray={shownTray}>
            {shownTray === 'theme' && <ThemeTray value={theme} onChange={changeTheme} />}
            {shownTray === 'text' && <TextTray editor={editor} />}
            {shownTray === 'photo' && <PhotoTray onFiles={addPhotos} />}
            {shownTray === 'sticker' && <StickerTray onPick={addSticker} />}
            {shownTray === 'song' && (
              <SoundtrackChooser
                soundtrack={current?.soundtrack ?? null}
                onChange={changeSoundtrack}
                autoFocus={tray === 'song' && deskPointer()}
              />
            )}
          </div>
        </Tray>
        <ToolDock label={copy.dock.label} items={DOCK} activeId={tray} onSelect={selectTool} />

        {initial && (
          <SendDialog
            letter={sending ?? current ?? initial}
            open={sending !== null}
            onClose={() => setSending(null)}
            onLetterChange={onLetterChange}
            onOpeningChange={changeOpening}
          />
        )}
      </ThemeScope>
      {preview && <NotePreview snapshot={preview} resolveAsset={localAssetResolver} onExit={exitPreview} />}
    </>
  );
}
