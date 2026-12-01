import { useId, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { SelectionBackgroundIcon } from '@phosphor-icons/react/dist/csr/SelectionBackground';
import { SelectionForegroundIcon } from '@phosphor-icons/react/dist/csr/SelectionForeground';
import { XIcon } from '@phosphor-icons/react/dist/csr/X';
import { ICON_SIZE } from '../ui/icons';
import { FREE_IMAGE_LIMITS, STICKER_ATTRS } from '../core/model';
import { copy } from '../copy';
import { columnWidth, commitImage, freeItems, restackImage, useFinePointer, useFreeLayout } from './freeLayout';
import {
  clampFreeX,
  clampRotate,
  clampRotationAt,
  fitFreeWidth,
  maxFreeWidthAt,
  ROTATE_STEP,
  ROTATE_STEP_LARGE,
} from './placement';
import {
  phoneMaxStickerWidthAt,
  phoneStickerBounds,
  phoneStickerLeft,
  phoneStickerWidth,
  readSticker,
  STICKER_WIDTH_BOUNDS,
} from './stickerPlacement';
import { stickerAspect, StickerArt } from './stickers';
import { collageOf } from './collagePlugin';
import { useFreeGesture } from './useFreeGesture';

/** Resize keys change a sticker's width by this fraction of the column. */
const WIDTH_STEP = 0.01;
const WIDTH_STEP_LARGE = 0.05;

/**
 * A sticker on the note: one of the built-in drawings, drawn over the text
 * from its anchor at every width. While writing it moves, resizes and turns
 * with the same gestures and keys as a free photo, at every width. On a phone
 * it is drawn by the phone rule in `stickerPlacement.ts`, and a gesture there
 * works from where that rule draws it.
 *
 * With a precise pointer a press starts moving it at once. With a finger, the
 * first tap only selects it and a drag across an unselected sticker scrolls
 * the page; once selected, the sticker takes the touch (`touch-action: none`)
 * so a drag moves it 1:1, and its corner and top handles resize and turn it.
 */
export function StickerView({ node, editor, selected, deleteNode, getPos, decorations }: ReactNodeViewProps) {
  const uid = useId().replace(/:/g, '');
  const read = readSticker(node.attrs);
  const editable = editor.isEditable;
  const freeLayout = useFreeLayout();
  const fine = useFinePointer();
  const { gesture, geometry, wrapperRef, frameRef, position, select, begin, busy, handlers } = useFreeGesture({
    editor,
    getPos,
    node,
  });

  if (!read) return <NodeViewWrapper className="letter-sticker is-empty" />;

  const name = copy.stickers.names[read.sticker];
  const aspect = stickerAspect(read.sticker);
  const width = fitFreeWidth(read.width, aspect, read.rotate, STICKER_WIDTH_BOUNDS);
  const x = clampFreeX(read.x, width, aspect, read.rotate);
  const rotate = read.rotate;
  const placeable = editable;
  // In a collage on a phone a sticker is drawn with the photos, scaled with them; elsewhere on a phone the phone rule draws it.
  const collage = freeLayout ? null : collageOf(decorations);
  const narrow = !freeLayout && collage === null;

  geometry.current = {
    drawnFree: true,
    storedPlacement: 'free',
    x,
    y: read.y,
    width,
    rotate,
    aspect,
    bounds: STICKER_WIDTH_BOUNDS,
    snapFlowWidth: (value) => value,
    narrow,
    scale: collage?.scale ?? 1,
  };

  const onFramePointerDown = (event: PointerEvent<HTMLElement>) => {
    if (!editable || event.button !== 0 || busy()) return;
    if (fine || selected) begin(event, 'move');
    // Holds back the touch's emulated mouse press, which would put the caret in the text and raise the keyboard.
    else event.preventDefault();
  };

  // A finger selects an unselected sticker on a tap; one that pans the page instead never fires a click.
  const onFrameClick = () => {
    if (editable && !fine && !selected && !busy()) select();
  };

  /** Where and how wide the sticker is drawn now, as fractions of the column. */
  const drawn = () => {
    if (!narrow) return { left: x, width, most: maxFreeWidthAt(x, aspect, rotate, STICKER_WIDTH_BOUNDS), min: STICKER_WIDTH_BOUNDS.min };
    const column = columnWidth(editor.view);
    const shown = phoneStickerWidth(width, column);
    const left = phoneStickerLeft(x, shown, column);
    return { left, width: shown, most: phoneMaxStickerWidthAt(left, column), min: phoneStickerBounds(column).min };
  };

  const onHandlePointerDown = (kind: 'resize' | 'rotate') => (event: PointerEvent<HTMLSpanElement>) => {
    if (event.button !== 0 || busy()) return;
    begin(event, kind);
  };

  const commit = (patch: Parameters<typeof commitImage>[2]) => {
    const pos = position();
    if (pos !== null) commitImage(editor.view, pos, patch);
  };

  const onWidthKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    const step = event.shiftKey ? WIDTH_STEP_LARGE : WIDTH_STEP;
    const now = drawn();
    let next: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = now.width + step;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = now.width - step;
    else if (event.key === 'Home') next = now.min;
    else if (event.key === 'End') next = now.most;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    const value = Math.round(Math.min(now.most, Math.max(now.min, next)) * 1000) / 1000;
    if (value === read.width) return;
    // On a phone the sticker grows from the left edge it is drawn at, which is stored with the new size.
    commit(narrow ? { [STICKER_ATTRS.width]: value, [STICKER_ATTRS.x]: now.left } : { [STICKER_ATTRS.width]: value });
  };

  const onRotateKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    const step = event.shiftKey ? ROTATE_STEP_LARGE : ROTATE_STEP;
    let next: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = rotate + step;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = rotate - step;
    else if (event.key === 'Home') next = -FREE_IMAGE_LIMITS.rotate;
    else if (event.key === 'End') next = FREE_IMAGE_LIMITS.rotate;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    // The phone rule keeps a sticker on the page by its left edge, so it may turn the full range there.
    const value = narrow ? clampRotate(next) : clampRotationAt(next, x, width, aspect);
    if (value !== rotate) commit({ [STICKER_ATTRS.rotate]: value });
  };

  const withPos = (action: (pos: number) => void) => () => {
    const pos = position();
    if (pos !== null) action(pos);
  };
  const onForward = withPos((pos) => restackImage(editor.view, pos, 'forward'));
  const onBack = withPos((pos) => restackImage(editor.view, pos, 'back'));
  const stackable = placeable && selected && freeItems(editor.state.doc).length > 1;

  const classes = [
    'letter-sticker',
    editable && selected && 'is-selected',
    gesture && gesture !== 'press' && `is-${gesture === 'move' ? 'moving' : gesture === 'resize' ? 'resizing' : 'rotating'}`,
    placeable && 'is-placeable',
  ]
    .filter(Boolean)
    .join(' ');

  const style = {
    '--w': String(width),
    '--x': String(x),
    '--y': String(read.y),
    '--r': String(rotate),
    '--z': String(read.z),
    '--ratio': `${1} / ${aspect}`,
  } as CSSProperties;

  const stopMouse = (event: { preventDefault: () => void }) => event.preventDefault();
  const percent = Math.round(width * 100);

  return (
    <NodeViewWrapper
      ref={wrapperRef}
      className={classes}
      style={style}
      // On a phone the tools line up with the sticker's outer edge, so a sticker at the screen's edge keeps them on screen.
      data-tools-side={x + width / 2 < 0.5 ? 'start' : 'end'}
    >
      <span
        ref={frameRef}
        className="letter-sticker__frame"
        data-free-frame=""
        role="img"
        aria-label={copy.stickers.placedLabel(name)}
        onPointerDown={editable ? onFramePointerDown : undefined}
        onClick={editable ? onFrameClick : undefined}
        {...(editable ? handlers : {})}
      >
        <StickerArt id={read.sticker} uid={uid} className="letter-sticker__art" />
      </span>
      {editable && (
        <span className="letter-sticker__chrome">
          <span
            className="letter-image__tools"
            role="group"
            aria-label={copy.stickers.placedLabel(name)}
            aria-description={copy.stickers.keys}
          >
            {stackable && (
              <>
                <button
                  type="button"
                  className="letter-image__tool"
                  aria-label={copy.editor.sendBackward}
                  aria-keyshortcuts="["
                  title={copy.editor.sendBackward}
                  onMouseDown={stopMouse}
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
              onClick={deleteNode}
            >
              <XIcon size={ICON_SIZE.sm} aria-hidden="true" />
            </button>
          </span>
          {placeable && (
            <>
              <span
                className="letter-image__handle letter-image__handle--rotate"
                role="slider"
                tabIndex={0}
                aria-label={copy.stickers.rotation}
                aria-valuemin={-FREE_IMAGE_LIMITS.rotate}
                aria-valuemax={FREE_IMAGE_LIMITS.rotate}
                aria-valuenow={rotate}
                aria-valuetext={copy.editor.imageRotationValue(rotate)}
                onPointerDown={onHandlePointerDown('rotate')}
                {...handlers}
                onKeyDown={onRotateKeyDown}
                onFocus={select}
              />
              <span
                className="letter-image__handle letter-image__handle--resize"
                role="slider"
                tabIndex={0}
                aria-label={copy.stickers.size}
                aria-valuemin={Math.round(STICKER_WIDTH_BOUNDS.min * 100)}
                aria-valuemax={Math.round(STICKER_WIDTH_BOUNDS.max * 100)}
                aria-valuenow={percent}
                aria-valuetext={copy.editor.imageWidthValue(percent)}
                onPointerDown={onHandlePointerDown('resize')}
                {...handlers}
                onKeyDown={onWidthKeyDown}
                onFocus={select}
              />
            </>
          )}
        </span>
      )}
    </NodeViewWrapper>
  );
}
