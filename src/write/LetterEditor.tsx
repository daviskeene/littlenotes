import {
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
  type Ref,
} from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import { Extension, type Editor, type JSONContent } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { closeHistory } from '@tiptap/pm/history';
import { NodeSelection, Selection, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { localAssetResolver, putAsset } from '../core/drafts';
import {
  EMBED_NODE,
  IMAGE_ATTRS,
  IMAGE_NODE,
  STICKER_ATTRS,
  STICKER_NODE,
  toSnapshot,
  type AssetRef,
  type Letter,
  type ReplyRef,
  type StickerId,
  type TemplateId,
} from '../core/model';
import { copy } from '../copy';
import { assetsForBody } from '../letter/assets';
import { toEmbed } from '../letter/embeds';
import { letterContent, letterExtensions, type LetterMedia } from '../letter/extensions';
import { ReplySlip } from '../letter/ReplySlip';
import {
  anchorCandidates,
  columnWidth,
  finePointer,
  freeBoxes,
  freeDropPlacement,
  freeItems,
  freeLayoutActive,
  paperTop,
} from '../letter/freeLayout';
import { clampImageWidth } from '../letter/imageWidth';
import { clampRotationAt, FREE_DROP_WIDTH, frontZ } from '../letter/placement';
import { stickNewSticker } from '../letter/photoStickerEditing';
import { stickerSpot } from '../letter/stickerPlacement';
import { stickerAspect, stickerDef } from '../letter/stickers';
import { prepareImage } from '../media/images';
import { admitImage, jsonBytes } from '../media/limits';
import { LinkTarget, SelectionToolbar, type SelectionToolbarHandle } from './SelectionToolbar';
import { HeldSelection, promptExtension } from './editorPlugins';
import { enqueueSave } from './saveQueue';
import { updatedAtAfterSend } from './sentState';
import '../letter/letter.css';

/** Quiet time after the last change before the draft is written to IndexedDB. */
const SAVE_DELAY_MS = 600;

export interface LetterEditorHandle {
  /** Writes any unsaved change now and returns the letter as it stands, body included. */
  flush: () => Letter;
  /** Stops saving for good, because the letter is being deleted. */
  discard: () => void;
  /** Id of the letter on the sheet. */
  id: string;
  /**
   * Records `letter.sent` on this draft and saves it. The body and other
   * fields stay as they are on the sheet, since a send that finishes late
   * carries the copy from when it started.
   */
  adoptSent: (letter: Letter) => void;
  /** Changes the note's theme, song or opening as an edit, without redrawing the text or touching its undo history. */
  update: (patch: Partial<Pick<Letter, 'theme' | 'soundtrack' | 'opening'>>) => void;
  /** Adds photos at the cursor through the same checks and limits as a paste. */
  addPhotos: (files: readonly File[]) => void;
  /**
   * Places a sticker near what the writer is looking at and selects it.
   * `visibleBottom` is the lowest client y not covered by chrome, such as the top of an open tray.
   */
  addSticker: (id: StickerId, visibleBottom: number) => void;
}

/** Fields of a letter the editor changes on its own, apart from the body. */
type LetterPatch = Partial<Pick<Letter, 'title' | 'from' | 'theme' | 'soundtrack' | 'opening' | 'replyTo'>>;

interface LetterEditorProps {
  initial: Letter;
  /** The starting point the note was begun from, whose prompts show while it is blank. */
  template: TemplateId;
  /** Called once with the Tiptap editor, for tools outside the sheet that act on it. */
  onReady?: (editor: Editor) => void;
  /** Called after each write with the letter as written. */
  onSaved: (letter: Letter) => void;
  notify: (message: string) => void;
  setHint: (message: string | null) => void;
  ref?: Ref<LetterEditorHandle>;
}

/** Touch keyboards should only rise when the writer taps into the page. */
function prefersAutoFocus(): boolean {
  return window.matchMedia('(hover: hover) and (pointer: fine)').matches;
}

function carriesFiles(event: DragEvent): boolean {
  return Array.from(event.dataTransfer?.types ?? []).includes('Files');
}

/** Photos dropped with a precise pointer on a wide screen land free where they are let go. */
function dropsFreely(): boolean {
  return freeLayoutActive() && finePointer();
}

/** Each further photo in one free drop lands this far below and right of the one before, in pixels. */
const DROP_CASCADE = 28;

/** A client point a dropped photo is centred on. */
interface DropPoint {
  clientX: number;
  clientY: number;
}

/**
 * Puts the caret at the end of the text, on the last place that takes text
 * rather than on a sticker or photo ending the note, and focuses the editor,
 * without scrolling. The selection is set before the focus because WebKit
 * reports the focus's own selection change synchronously, as a transaction of
 * its own: a command that focuses first and then dispatches a selection built
 * before that throws ("Applying a mismatched transaction") and unmounts the
 * editor.
 */
function focusEnd(editor: Editor): void {
  const { state, view } = editor;
  const end = Selection.findFrom(state.doc.resolve(state.doc.content.size), -1, true) ?? Selection.atEnd(state.doc);
  view.dispatch(state.tr.setSelection(end).setMeta('addToHistory', false));
  view.focus();
}

/**
 * The sheet a letter is written on: an auto-sizing title, the body, and the
 * sender's name at the foot. Every change is saved to IndexedDB shortly after
 * the writer pauses, and at once when the page is hidden or the letter is
 * closed. Photos can be dropped anywhere on the sheet or pasted; a song or
 * video link pasted on an empty line becomes a player. A pasted photo goes
 * into the text at the cursor. A dropped one lands free at the drop point on
 * a wide screen with a precise pointer, and in the text where it is dropped
 * otherwise.
 */
export function LetterEditor({ initial, template, onReady, onSaved, notify, setHint, ref }: LetterEditorProps) {
  const [title, setTitle] = useState(initial.title);
  const [from, setFrom] = useState(initial.from);
  const [replyTo, setReplyTo] = useState<ReplyRef | null>(initial.replyTo ?? null);
  const [dropping, setDropping] = useState(false);

  const promptRef = useRef(replyTo ? copy.reply.bodyPrompt : copy.templates[template].bodyPrompt);
  promptRef.current = replyTo ? copy.reply.bodyPrompt : copy.templates[template].bodyPrompt;

  const titleRef = useRef<HTMLTextAreaElement>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<SelectionToolbarHandle>(null);

  const letterRef = useRef(initial);
  const docRef = useRef<ProseMirrorNode | null>(null);
  // Every image this letter has used, kept after removal so undo can restore its record.
  const knownRef = useRef(new Map<string, AssetRef>(initial.assets.map((asset) => [asset.hash, asset])));
  const dirtyRef = useRef(false);
  const discardedRef = useRef(false);
  const timerRef = useRef(0);
  const imageQueue = useRef<Promise<void>>(Promise.resolve());
  const dragDepth = useRef(0);
  const editorRef = useRef<Editor | null>(null);

  const onSavedRef = useRef(onSaved);
  onSavedRef.current = onSaved;
  const notifyRef = useRef(notify);
  notifyRef.current = notify;
  const onReadyRef = useRef(onReady);
  onReadyRef.current = onReady;

  const flush = useCallback((): Letter => {
    window.clearTimeout(timerRef.current);
    if (!dirtyRef.current || discardedRef.current) return letterRef.current;
    const doc = docRef.current;
    const body = doc ? (doc.toJSON() as JSONContent) : letterRef.current.body;
    const next: Letter = { ...letterRef.current, body, assets: assetsForBody(body, knownRef.current) };
    letterRef.current = next;
    dirtyRef.current = false;
    void enqueueSave(next);
    onSavedRef.current(next);
    return next;
  }, []);

  const markChanged = useCallback(
    (patch: LetterPatch = {}) => {
      if (discardedRef.current) return;
      letterRef.current = { ...letterRef.current, ...patch, updatedAt: Date.now() };
      dirtyRef.current = true;
      window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(flush, SAVE_DELAY_MS);
    },
    [flush],
  );


  // A hidden page may be closed or frozen without warning, so pending changes are written at once.
  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') flush();
    };
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', flush);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [flush]);

  /**
   * Prepares each file in turn and places it at `at`, or at the selection when
   * `at` is null; later files follow the one before. With `dropAt`, each photo
   * is instead placed free, centred on that point and cascading from it. Each
   * image is checked against the letter's limits before it goes in, so a
   * letter that could be written can always be sent.
   */
  const addImages = useCallback((files: readonly File[], at: number | null, dropAt: DropPoint | null = null) => {
    imageQueue.current = imageQueue.current.then(async () => {
      let pos = at;
      let cascade = 0;
      for (const file of files) {
        const prepared = await prepareImage(file);
        const editor = editorRef.current;
        if (!editor || editor.isDestroyed || discardedRef.current) return;
        if (!prepared.ok) {
          notifyRef.current(prepared.reason === 'unsupported' ? copy.media.unsupportedFile : copy.media.imageTooLarge);
          continue;
        }
        const { blob, width, height } = prepared.image;
        let asset: AssetRef;
        try {
          asset = { ...(await putAsset(blob)), width, height };
        } catch {
          notifyRef.current(copy.media.unsupportedFile);
          continue;
        }
        if (editor.isDestroyed) return;

        const body = editor.getJSON();
        const assets = assetsForBody(body, knownRef.current);
        const snapshot = toSnapshot({ ...letterRef.current, body, assets }, Date.now());
        const admission = admitImage({ assets, incoming: asset, documentBytes: jsonBytes(snapshot) });
        if (admission !== 'ok') {
          notifyRef.current(admission === 'imageTooLarge' ? copy.media.imageTooLarge : copy.media.letterLimitReached);
          continue;
        }

        knownRef.current.set(asset.hash, asset);
        // A photo starts at the column's width, or its own when smaller, so small images are not blown up.
        const column = editor.view.dom.clientWidth;
        const startWidth = column > 0 ? clampImageWidth(Math.min(1, width / column)) : 1;
        if (dropAt) {
          const freeWidth = Math.min(startWidth, FREE_DROP_WIDTH);
          const offset = cascade * DROP_CASCADE;
          cascade += 1;
          const view = editor.view;
          const spot = freeDropPlacement(view, dropAt.clientX + offset, dropAt.clientY + offset, freeWidth, height / width);
          if (spot) {
            const photo = view.state.schema.nodes[IMAGE_NODE].create({
              [IMAGE_ATTRS.hash]: asset.hash,
              [IMAGE_ATTRS.alt]: '',
              [IMAGE_ATTRS.width]: freeWidth,
              [IMAGE_ATTRS.placement]: 'free',
              [IMAGE_ATTRS.x]: spot.x,
              [IMAGE_ATTRS.y]: spot.y,
              [IMAGE_ATTRS.rotate]: 0,
              [IMAGE_ATTRS.z]: spot.z,
            });
            const tr = view.state.tr.insert(spot.pos, photo);
            tr.setSelection(NodeSelection.create(tr.doc, spot.pos));
            view.dispatch(tr);
            continue;
          }
        }
        const node = {
          type: IMAGE_NODE,
          attrs: { [IMAGE_ATTRS.hash]: asset.hash, [IMAGE_ATTRS.alt]: '', [IMAGE_ATTRS.width]: startWidth },
        };
        if (pos === null) editor.chain().insertContent(node).run();
        else editor.chain().insertContentAt(Math.min(pos, editor.state.doc.content.size), node).run();
        // The new photo is left selected; the next one goes after it rather than replacing it.
        pos = editor.state.selection.to;
      }
    });
  }, []);

  /** Pasted photos are added; a player link pasted on an empty line becomes a player. */
  const handlePaste = useCallback(
    (view: EditorView, event: ClipboardEvent): boolean => {
      const data = event.clipboardData;
      if (!data) return false;
      const text = data.getData('text/plain');
      // Word processors put a picture of copied text beside the text itself; the text wins.
      const files = Array.from(data.files);
      if (files.length > 0 && !text.trim()) {
        event.preventDefault();
        addImages(files, null);
        return true;
      }

      const embed = toEmbed(text);
      const { state } = view;
      const { selection } = state;
      const { $from } = selection;
      const onEmptyLine =
        selection.empty && $from.depth === 1 && $from.parent.type.name === 'paragraph' && $from.parent.content.size === 0;
      if (!embed || !onEmptyLine) return false;

      const player = state.schema.nodes[EMBED_NODE].create(embed);
      const start = $from.before();
      const tr = state.tr.replaceWith(start, $from.after(), player);
      const after = start + player.nodeSize;
      // Writing carries on below the player, on the next line or a fresh one.
      if (!tr.doc.nodeAt(after)?.isTextblock) tr.insert(after, state.schema.nodes.paragraph.create());
      tr.setSelection(TextSelection.create(tr.doc, after + 1));
      view.dispatch(tr.scrollIntoView());
      return true;
    },
    [addImages],
  );

  const media = useMemo<LetterMedia>(
    () => ({ resolveAsset: localAssetResolver, assetFor: (hash) => knownRef.current.get(hash) }),
    [],
  );

  const [extensions] = useState(() => [
    ...letterExtensions(media),
    promptExtension(() => promptRef.current),
    HeldSelection,
    LinkTarget,
    Extension.create({
      name: 'letterShortcuts',
      addKeyboardShortcuts() {
        return {
          'Mod-k': () => toolbarRef.current?.editSelectionLink() ?? false,
          'Alt-F10': () => toolbarRef.current?.focusBar() ?? false,
        };
      },
    }),
  ]);

  const [content] = useState(() => letterContent(initial.body, initial.assets));

  const pasteRef = useRef(handlePaste);
  pasteRef.current = handlePaste;
  const addImagesRef = useRef(addImages);
  addImagesRef.current = addImages;

  const editor = useEditor(
    {
      extensions,
      content,
      shouldRerenderOnTransaction: false,
      editorProps: {
        attributes: {
          class: 'ws-body',
          role: 'textbox',
          'aria-multiline': 'true',
          'aria-label': copy.editor.bodyLabel,
          spellcheck: 'true',
        },
        scrollThreshold: { top: 24, right: 0, bottom: 72, left: 0 },
        scrollMargin: { top: 24, right: 0, bottom: 72, left: 0 },
        handlePaste: (view, event) => pasteRef.current(view, event),
        handleDrop: (view, event) => {
          const files = Array.from(event.dataTransfer?.files ?? []);
          if (files.length === 0) return false;
          if (dropsFreely()) {
            addImagesRef.current(files, null, { clientX: event.clientX, clientY: event.clientY });
            return true;
          }
          const at = view.posAtCoords({ left: event.clientX, top: event.clientY });
          addImagesRef.current(files, at ? at.pos : null);
          return true;
        },
        handleClick(view, pos, event) {
          const anchor = event.target instanceof Element ? event.target.closest('a') : null;
          if (!anchor || !view.dom.contains(anchor)) return false;
          if (event.metaKey || event.ctrlKey) {
            window.open(anchor.href, '_blank', 'noopener,noreferrer');
            return true;
          }
          toolbarRef.current?.showLinkAt(pos);
          return false;
        },
      },
      onCreate: ({ editor: created }) => {
        docRef.current = created.state.doc;
        // A note that starts with a sticker or photo would otherwise open with it selected.
        const start = Selection.findFrom(created.state.doc.resolve(0), 1, true);
        if (start) created.view.dispatch(created.state.tr.setSelection(start).setMeta('addToHistory', false));
      },
      onUpdate: ({ editor: current }) => {
        docRef.current = current.state.doc;
        markChanged();
      },
    },
    [],
  );
  editorRef.current = editor;

  useEffect(() => {
    onReadyRef.current?.(editor);
  }, [editor]);

  const addSticker = useCallback((id: StickerId, visibleBottom: number) => {
    const current = editorRef.current;
    if (!current || current.isDestroyed || discardedRef.current) return;
    const view = current.view;
    const def = stickerDef(id);
    const aspect = stickerAspect(id);
    const column = columnWidth(view);
    const body = view.dom.getBoundingClientRect();
    const top = Math.max(paperTop(view), 0);
    const bottom = Math.max(top + 1, Math.min(visibleBottom, window.innerHeight));
    // The writer is looking at the block holding the cursor when it is on screen, or else a third of the way down what shows.
    let target = top + (bottom - top) * 0.3;
    const { $from } = view.state.selection;
    if ($from.depth > 0) {
      const block = view.nodeDOM($from.before(1));
      const rect = block instanceof HTMLElement ? block.getBoundingClientRect() : null;
      if (rect && rect.bottom > top && rect.top < bottom) target = Math.max(rect.top, top + 16);
    }
    const height = def.width * aspect * column;
    const candidates = anchorCandidates(view);
    const spot = stickerSpot({
      target: Math.min(target, body.bottom),
      minTop: paperTop(view),
      maxTop: Math.max(paperTop(view), body.bottom - height * 0.5),
      columnLeft: body.left,
      column,
      width: def.width,
      aspect,
      candidates,
      taken: freeBoxes(view),
    });
    if (!spot) return;
    const rotate = clampRotationAt(def.rotate, spot.x, def.width, aspect);
    // A new sticker that would land on a photo is stuck onto it, like one dropped there.
    const anchor = candidates.find((candidate) => candidate.pos === spot.pos);
    if (
      anchor &&
      stickNewSticker(view, id, {
        cx: body.left + (spot.x + def.width / 2) * column,
        cy: anchor.top + spot.y * column + height / 2,
        width: def.width * column,
        aspect,
        rotate,
      })
    ) {
      if (prefersAutoFocus()) view.focus();
      return;
    }
    const sticker = view.state.schema.nodes[STICKER_NODE].create({
      [STICKER_ATTRS.sticker]: id,
      [STICKER_ATTRS.width]: def.width,
      [STICKER_ATTRS.x]: spot.x,
      [STICKER_ATTRS.y]: spot.y,
      [STICKER_ATTRS.rotate]: rotate,
      [STICKER_ATTRS.z]: frontZ(freeItems(view.state.doc)),
    });
    const tr = view.state.tr.insert(spot.pos, sticker);
    tr.setSelection(NodeSelection.create(tr.doc, spot.pos));
    // Each sticker placed is its own undo step, however quickly the next follows.
    view.dispatch(closeHistory(tr));
    // With a keyboard at hand the new sticker takes it, so the arrows, turn keys and Delete act on it at once.
    if (prefersAutoFocus()) view.focus();
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      flush,
      discard: () => {
        window.clearTimeout(timerRef.current);
        discardedRef.current = true;
      },
      id: initial.id,
      adoptSent: (letter) => {
        if (discardedRef.current) return;
        const current = flush();
        // Later saves start from this record, so no autosave can write the letter without it.
        const next: Letter = {
          ...current,
          sent: letter.sent,
          updatedAt: letter.sent ? updatedAtAfterSend(current.updatedAt, letter.sent.sentAt) : current.updatedAt,
        };
        letterRef.current = next;
        void enqueueSave(next);
        onSavedRef.current(next);
      },
      update: (patch) => {
        markChanged(patch);
        flush();
      },
      addPhotos: (files) => addImages(files, null),
      addSticker,
    }),
    [flush, initial.id, markChanged, addImages, addSticker],
  );

  // The title is a textarea sized to its content, so a long title wraps instead of scrolling.
  const fitTitle = useCallback(() => {
    const el = titleRef.current;
    if (!el) return;
    // Measuring collapses the field for an instant, which can clamp the page's scroll position.
    const scrollY = window.scrollY;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
    if (window.scrollY !== scrollY) window.scrollTo(window.scrollX, scrollY);
  }, []);

  useLayoutEffect(fitTitle, [title, fitTitle]);

  useEffect(() => {
    const column = columnRef.current;
    if (!column) return;
    const observer = new ResizeObserver(fitTitle);
    observer.observe(column);
    return () => observer.disconnect();
  }, [fitTitle]);

  // A fresh letter opens at its title, one in progress at the end of its text.
  useEffect(() => {
    if (!prefersAutoFocus()) return;
    if (!initial.title && editor.isEmpty) titleRef.current?.focus({ preventScroll: true });
    else focusEnd(editor);
  }, [editor, initial.title]);

  // Files dropped beside the sheet would otherwise make the browser leave the page to show them.
  useEffect(() => {
    const guard = (event: globalThis.DragEvent) => {
      if (Array.from(event.dataTransfer?.types ?? []).includes('Files')) event.preventDefault();
    };
    window.addEventListener('dragover', guard);
    window.addEventListener('drop', guard);
    return () => {
      window.removeEventListener('dragover', guard);
      window.removeEventListener('drop', guard);
    };
  }, []);

  const endDrag = () => {
    dragDepth.current = 0;
    setDropping(false);
    setHint(null);
  };

  const onDragEnter = (event: DragEvent<HTMLDivElement>) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    dragDepth.current += 1;
    if (dragDepth.current === 1) setDropping(true);
  };

  const onDragOver = (event: DragEvent<HTMLDivElement>) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };

  const onDragLeave = (event: DragEvent<HTMLDivElement>) => {
    if (!carriesFiles(event)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) endDrag();
  };

  // Drops on the body are placed where they land by the editor; drops on the
  // title, the signature or the margins go before or after the text, or free
  // where they land when photos are dropped freely.
  const onDrop = (event: DragEvent<HTMLDivElement>) => {
    if (!carriesFiles(event)) return;
    const handledByEditor = event.nativeEvent.defaultPrevented;
    event.preventDefault();
    endDrag();
    if (handledByEditor) return;
    const files = Array.from(event.dataTransfer.files);
    if (files.length === 0) return;
    if (dropsFreely()) {
      addImages(files, null, { clientX: event.clientX, clientY: event.clientY });
      return;
    }
    const box = editor.view.dom.getBoundingClientRect();
    addImages(files, event.clientY < box.top ? 0 : editor.state.doc.content.size);
  };

  // The margins belong to the page: pressing them lands in the letter instead of on nothing.
  const onSheetMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget && event.target !== columnRef.current) return;
    event.preventDefault();
    focusEnd(editor);
  };

  const detachReply = () => {
    setReplyTo(null);
    promptRef.current = copy.templates[template].bodyPrompt;
    markChanged({ replyTo: null });
    flush();
    // Refresh the blank-body placeholder decoration without adding an undo step.
    if (!editor.isDestroyed) {
      editor.view.dispatch(editor.state.tr.setMeta('addToHistory', false));
    }
    titleRef.current?.focus({ preventScroll: true });
  };

  return (
    <div
      className={`sheet write-sheet${dropping ? ' is-drop-target' : ''}${dropping && dropsFreely() ? ' is-free-drop' : ''}`}
      onMouseDown={onSheetMouseDown}
      onDragEnter={onDragEnter}
      onDragOver={onDragOver}
      onDragLeave={onDragLeave}
      onDrop={onDrop}
    >
      <div ref={columnRef} className="write-column">
        {replyTo && <ReplySlip replyTo={replyTo} mode="write" onRemove={detachReply} />}
        <textarea
          ref={titleRef}
          className="ws-title"
          rows={1}
          value={title}
          placeholder={copy.templates[template].titlePrompt}
          aria-label={copy.editor.titleLabel}
          // A title is one line of text however it wraps; pasted breaks become spaces.
          onChange={(event) => {
            const next = event.target.value.replace(/\s*\n\s*/g, ' ');
            setTitle(next);
            markChanged({ title: next });
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return;
            // Down only leaves the title from its end, so it still moves between wrapped lines.
            const atEnd = event.currentTarget.selectionStart === event.currentTarget.value.length;
            if (event.key === 'Enter' || (event.key === 'ArrowDown' && atEnd)) {
              event.preventDefault();
              // The selection is set and the editor focused in this same task, so the next keystroke lands in the body.
              editor.view.dispatch(editor.state.tr.setSelection(Selection.atStart(editor.state.doc)));
              editor.view.focus();
            }
          }}
        />
        <EditorContent editor={editor} />
        <input
          className="letter-from"
          type="text"
          value={from}
          placeholder={copy.editor.senderPlaceholder}
          aria-label={copy.editor.senderLabel}
          autoComplete="name"
          onChange={(event) => {
            setFrom(event.target.value);
            markChanged({ from: event.target.value });
          }}
        />
        <SelectionToolbar ref={toolbarRef} editor={editor} columnRef={columnRef} />
      </div>
    </div>
  );
}
