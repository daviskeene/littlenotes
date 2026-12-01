import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import type { Editor } from '@tiptap/core';
import { SelectionBackgroundIcon } from '@phosphor-icons/react/dist/csr/SelectionBackground';
import { SelectionForegroundIcon } from '@phosphor-icons/react/dist/csr/SelectionForeground';
import { XIcon } from '@phosphor-icons/react/dist/csr/X';
import { ICON_SIZE } from '../ui/icons';
import { PHOTO_STICKER_LIMITS, type PhotoSticker } from '../core/model';
import { copy } from '../copy';
import { settleRotation } from './placement';
import {
  dropPhotoSticker,
  removePhotoSticker,
  restackPhotoStickerAt,
  selectPhotoSticker,
  updatePhotoSticker,
} from './photoStickerEditing';
import { readPhotoSticker, stackedPhotoStickers } from './photoStickers';
import { stickerAspect, StickerArt } from './stickers';

/** A press on a sticker that moves less than this, in pixels, only selects it. */
const CLICK_SLOP = 3;

/** Resize keys change a sticker's width by this share of the photo's width. */
const WIDTH_STEP = 0.02;
const WIDTH_STEP_LARGE = 0.1;

interface PhotoStickersProps {
  stickers: readonly PhotoSticker[];
  editor: Editor;
  /** The photo's position in the document, while it has one. */
  position: () => number | null;
  /** Index of the selected sticker, or null. */
  active: number | null;
  fine: boolean;
}

/**
 * The stickers stuck on a photo, drawn in a layer over its frame so they are
 * drawn on it at any size and turn and move with it. While writing, each one
 * is selected, moved, resized and turned like a sticker on the column: with
 * a precise pointer a press moves it at once; with a finger the first tap
 * selects it and a drag across an unselected one scrolls the page. Let go
 * off the photo, it moves to whatever it is let go on (see
 * `dropPhotoSticker`).
 */
export function PhotoStickers({ stickers, editor, position, active, fine }: PhotoStickersProps) {
  const editable = editor.isEditable;
  return (
    <span className="photo-stickers" data-editable={editable ? '' : undefined}>
      {stackedPhotoStickers(stickers).map(({ sticker, index }) => (
        <PhotoStickerItem
          key={index}
          sticker={sticker}
          index={index}
          count={stickers.length}
          editor={editor}
          position={position}
          selected={active === index}
          editable={editable}
          fine={fine}
        />
      ))}
    </span>
  );
}

interface ItemProps {
  sticker: PhotoSticker;
  index: number;
  count: number;
  editor: Editor;
  position: () => number | null;
  selected: boolean;
  editable: boolean;
  fine: boolean;
}

type Kind = 'move' | 'resize' | 'rotate';

interface Gesture {
  kind: Kind;
  pointerId: number;
  startX: number;
  startY: number;
  /** The photo's turn, so the pointer's travel is read along the photo's own axes. */
  photoTurn: number;
  /** The photo's drawn width and height in pixels. */
  photoW: number;
  photoH: number;
  centreX: number;
  centreY: number;
  startAngle: number;
  moved: boolean;
  live: { dx: number; dy: number; width: number; rotate: number };
}

const LIVE_PROPS = ['--ps-dx', '--ps-dy', '--ps-w-live', '--ps-r-live'] as const;

function PhotoStickerItem({ sticker, index, count, editor, position, selected, editable, fine }: ItemProps) {
  const uid = useId().replace(/:/g, '');
  const ref = useRef<HTMLSpanElement>(null);
  const frameRef = useRef<HTMLSpanElement>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const clearOnRender = useRef(false);
  const [gesture, setGesture] = useState<Kind | null>(null);
  const aspect = stickerAspect(sticker.sticker);
  const name = copy.stickers.names[sticker.sticker];

  const clearLive = () => {
    const el = ref.current;
    if (el) for (const prop of LIVE_PROPS) el.style.removeProperty(prop);
    clearOnRender.current = false;
    setGesture(null);
  };

  // A committed gesture's transforms come off in the same frame its new values are drawn.
  useLayoutEffect(() => {
    if (clearOnRender.current) clearLive();
  }, [sticker]);

  useEffect(() => () => document.documentElement.classList.remove('is-placing-photo'), []);

  const select = () => {
    const pos = position();
    if (pos === null) return;
    selectPhotoSticker(editor.view, pos, index);
    if (!editor.view.hasFocus() && fine) editor.view.focus();
  };

  const begin = (event: PointerEvent<HTMLElement>, kind: Kind) => {
    const el = ref.current;
    const frame = frameRef.current;
    const photo = el?.closest<HTMLElement>('.letter-image__frame');
    if (!el || !frame || !photo || gestureRef.current) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    if (!selected) select();
    const rect = frame.getBoundingClientRect();
    const turn = parseFloat(getComputedStyle(photo).rotate);
    const centreX = rect.left + rect.width / 2;
    const centreY = rect.top + rect.height / 2;
    gestureRef.current = {
      kind,
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      photoTurn: Number.isFinite(turn) ? turn : 0,
      photoW: photo.offsetWidth,
      photoH: photo.offsetHeight,
      centreX,
      centreY,
      startAngle: Math.atan2(event.clientY - centreY, event.clientX - centreX),
      moved: false,
      live: { dx: 0, dy: 0, width: sticker.width, rotate: sticker.rotate },
    };
    document.documentElement.classList.add('is-placing-photo');
    if (kind !== 'move') setGesture(kind);
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const g = gestureRef.current;
    const el = ref.current;
    if (!g || !el || event.pointerId !== g.pointerId) return;
    const dx = event.clientX - g.startX;
    const dy = event.clientY - g.startY;
    if (!g.moved) {
      if (Math.hypot(dx, dy) < CLICK_SLOP) return;
      g.moved = true;
      setGesture(g.kind);
    }
    const rad = (g.photoTurn * Math.PI) / 180;
    // The sticker is drawn inside the turned photo, so the pointer's travel is read along the photo's axes.
    const lx = dx * Math.cos(rad) + dy * Math.sin(rad);
    const ly = -dx * Math.sin(rad) + dy * Math.cos(rad);
    if (g.kind === 'move') {
      g.live.dx = lx;
      g.live.dy = ly;
      el.style.setProperty('--ps-dx', `${lx}px`);
      el.style.setProperty('--ps-dy', `${ly}px`);
    } else if (g.kind === 'resize') {
      const turn = ((g.photoTurn + sticker.rotate) * Math.PI) / 180;
      const along = dx * Math.cos(turn) + dy * Math.sin(turn);
      const { min, max } = PHOTO_STICKER_LIMITS.width;
      g.live.width = Math.min(max, Math.max(min, sticker.width + along / g.photoW));
      el.style.setProperty('--ps-w-live', String(g.live.width));
    } else {
      const angle = Math.atan2(event.clientY - g.centreY, event.clientX - g.centreX);
      const turned = settleRotation(sticker.rotate + ((angle - g.startAngle) * 180) / Math.PI, event.shiftKey);
      const limit = PHOTO_STICKER_LIMITS.rotate;
      g.live.rotate = Math.max(-limit, Math.min(limit, turned));
      el.style.setProperty('--ps-r-live', String(g.live.rotate));
    }
  };

  const onPointerUp = (event: PointerEvent<HTMLElement>) => {
    const g = gestureRef.current;
    if (!g || event.pointerId !== g.pointerId) return;
    gestureRef.current = null;
    document.documentElement.classList.remove('is-placing-photo');
    const pos = position();
    const view = editor.view;
    const before = view.state.doc;
    if (pos !== null && g.moved) {
      if (g.kind === 'move') {
        const frame = frameRef.current;
        const rect = frame?.getBoundingClientRect();
        if (frame && rect) {
          dropPhotoSticker(view, pos, index, {
            cx: rect.left + rect.width / 2,
            cy: rect.top + rect.height / 2,
            width: frame.offsetWidth,
            aspect,
            rotate: g.photoTurn + sticker.rotate,
          });
        }
      } else if (g.kind === 'resize') {
        updatePhotoSticker(view, pos, index, { width: g.live.width });
      } else {
        updatePhotoSticker(view, pos, index, { rotate: g.live.rotate });
      }
    }
    if (view.state.doc === before) clearLive();
    else clearOnRender.current = true;
  };

  const onPointerCancel = (event: PointerEvent<HTMLElement>) => {
    const g = gestureRef.current;
    if (!g || event.pointerId !== g.pointerId) return;
    gestureRef.current = null;
    document.documentElement.classList.remove('is-placing-photo');
    clearLive();
  };

  const handlers = { onPointerMove, onPointerUp, onPointerCancel };

  const onFramePointerDown = (event: PointerEvent<HTMLElement>) => {
    if (!editable || event.button !== 0) return;
    // A press here is the sticker's, never the photo's.
    event.stopPropagation();
    if (fine || selected) begin(event, 'move');
    // Holds back the touch's emulated mouse press, which would put the caret in the text and raise the keyboard.
    else event.preventDefault();
  };

  const onFrameClick = () => {
    if (editable && !fine && !selected && !gestureRef.current) select();
  };

  const onHandlePointerDown = (kind: Kind) => (event: PointerEvent<HTMLSpanElement>) => {
    if (event.button !== 0) return;
    begin(event, kind);
  };

  const withPos = (action: (pos: number) => void) => () => {
    const pos = position();
    if (pos !== null) action(pos);
  };
  const onRemove = withPos((pos) => removePhotoSticker(editor.view, pos, index));
  const onForward = withPos((pos) => restackPhotoStickerAt(editor.view, pos, index, 'forward'));
  const onBack = withPos((pos) => restackPhotoStickerAt(editor.view, pos, index, 'back'));

  const onWidthKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    const step = event.shiftKey ? WIDTH_STEP_LARGE : WIDTH_STEP;
    const { min, max } = PHOTO_STICKER_LIMITS.width;
    let next: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = sticker.width + step;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = sticker.width - step;
    else if (event.key === 'Home') next = min;
    else if (event.key === 'End') next = max;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    const pos = position();
    if (pos !== null) updatePhotoSticker(editor.view, pos, index, { width: next });
  };

  const onRotateKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    const step = event.shiftKey ? 5 : 1;
    const limit = PHOTO_STICKER_LIMITS.rotate;
    let next: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = sticker.rotate + step;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = sticker.rotate - step;
    else if (event.key === 'Home') next = -limit;
    else if (event.key === 'End') next = limit;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    const pos = position();
    if (pos !== null) updatePhotoSticker(editor.view, pos, index, { rotate: next });
  };

  const stopMouse = (event: { preventDefault: () => void }) => event.preventDefault();
  const shown = readPhotoSticker(sticker) ?? sticker;
  const style = {
    '--ps-x': String(shown.x),
    '--ps-y': String(shown.y),
    '--ps-w': String(shown.width),
    '--ps-r': String(shown.rotate),
    '--ps-z': String(shown.z),
    '--ps-ratio': `1 / ${aspect}`,
  } as CSSProperties;
  const percent = Math.round(shown.width * 100);
  const classes = [
    'photo-sticker',
    editable && selected && 'is-selected',
    gesture && `is-${gesture === 'move' ? 'moving' : gesture === 'resize' ? 'resizing' : 'rotating'}`,
    editable && 'is-placeable',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <span ref={ref} className={classes} style={style}>
      <span
        ref={frameRef}
        className="photo-sticker__frame"
        role="img"
        aria-label={copy.stickers.placedLabel(name)}
        onPointerDown={editable ? onFramePointerDown : undefined}
        onClick={editable ? onFrameClick : undefined}
        {...(editable ? handlers : {})}
      >
        <StickerArt id={sticker.sticker} uid={uid} className="letter-sticker__art" />
      </span>
      {editable && selected && (
        <span className="photo-sticker__chrome">
          <span
            className="letter-image__tools"
            role="group"
            aria-label={copy.stickers.placedLabel(name)}
            aria-description={copy.stickers.keys}
          >
            {count > 1 && (
              <>
                <button
                  type="button"
                  className="letter-image__tool"
                  aria-label={copy.editor.sendBackward}
                  aria-keyshortcuts="["
                  title={copy.editor.sendBackward}
                  onMouseDown={stopMouse}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={onBack}
                >
                  <SelectionBackgroundIcon size={ICON_SIZE.sm} aria-hidden="true" />
                </button>
                <button
                  type="button"
                  className="letter-image__tool"
                  aria-label={copy.editor.bringForward}
                  aria-keyshortcuts="]"
                  title={copy.editor.bringForward}
                  onMouseDown={stopMouse}
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={onForward}
                >
                  <SelectionForegroundIcon size={ICON_SIZE.sm} aria-hidden="true" />
                </button>
              </>
            )}
            <button
              type="button"
              className="letter-image__tool letter-image__tool--remove"
              aria-label={copy.stickers.removeLabel(name)}
              title={copy.stickers.removeLabel(name)}
              onMouseDown={stopMouse}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={onRemove}
            >
              <XIcon size={ICON_SIZE.sm} aria-hidden="true" />
            </button>
          </span>
          <span
            className="letter-image__handle letter-image__handle--rotate"
            role="slider"
            tabIndex={0}
            aria-label={copy.stickers.rotation}
            aria-valuemin={-PHOTO_STICKER_LIMITS.rotate}
            aria-valuemax={PHOTO_STICKER_LIMITS.rotate}
            aria-valuenow={shown.rotate}
            aria-valuetext={copy.editor.imageRotationValue(shown.rotate)}
            onPointerDown={onHandlePointerDown('rotate')}
            {...handlers}
            onKeyDown={onRotateKeyDown}
          />
          <span
            className="letter-image__handle letter-image__handle--resize"
            role="slider"
            tabIndex={0}
            aria-label={copy.stickers.size}
            aria-valuemin={Math.round(PHOTO_STICKER_LIMITS.width.min * 100)}
            aria-valuemax={Math.round(PHOTO_STICKER_LIMITS.width.max * 100)}
            aria-valuenow={percent}
            aria-valuetext={copy.stickers.photoSizeValue(percent)}
            onPointerDown={onHandlePointerDown('resize')}
            {...handlers}
            onKeyDown={onWidthKeyDown}
          />
        </span>
      )}
    </span>
  );
}
