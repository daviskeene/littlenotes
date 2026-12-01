import { useEffect, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from 'react';
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { ArrowLineDownIcon } from '@phosphor-icons/react/dist/csr/ArrowLineDown';
import { ArrowLineUpIcon } from '@phosphor-icons/react/dist/csr/ArrowLineUp';
import { SelectionBackgroundIcon } from '@phosphor-icons/react/dist/csr/SelectionBackground';
import { SelectionForegroundIcon } from '@phosphor-icons/react/dist/csr/SelectionForeground';
import { XIcon } from '@phosphor-icons/react/dist/csr/X';
import { ICON_SIZE } from '../ui/icons';
import { FREE_IMAGE_LIMITS, IMAGE_ATTRS } from '../core/model';
import { copy } from '../copy';
import type { LetterImageOptions } from './extensions';
import {
  commitImage,
  freeItems,
  liftImage,
  restackImage,
  setIntoFlow,
  useFinePointer,
  useFreeLayout,
} from './freeLayout';
import { clampImageWidth, MIN_IMAGE_WIDTH } from './imageWidth';
import {
  clampFreeX,
  clampRotationAt,
  fitFreeWidth,
  IMAGE_WIDTH_BOUNDS,
  maxFreeWidthAt,
  readPlacement,
  ROTATE_STEP,
  ROTATE_STEP_LARGE,
} from './placement';
import { collageOf } from './collagePlugin';
import { activeStickerOf, selectPhotoSticker } from './photoStickerEditing';
import { readPhotoStickers } from './photoStickers';
import { PhotoStickers } from './PhotoStickerLayer';
import { useFreeGesture } from './useFreeGesture';

/** Widths a photo in the text settles on when resized, as a fraction of the column. */
const WIDTH_STEP = 0.05;

function snapWidth(value: number): number {
  return clampImageWidth(Math.round(value / WIDTH_STEP) * WIDTH_STEP);
}

/**
 * A photo in a letter. Its frame takes the image's aspect ratio from the
 * letter's asset record before the pixels arrive, so text never jumps as
 * photos load.
 *
 * A photo sits in the text by default. On screens wider than a phone it can
 * also be free: drawn over the page like a print at an offset from its place
 * in the document, turned, and stacked with other free photos and stickers.
 * While writing with a fine pointer, dragging a photo in the text lifts it
 * off the page, and dragging a free one moves it; the selected photo shows a
 * corner to resize from, a handle to turn it by, and a few buttons. Gestures
 * come from `useFreeGesture`, so each is one undo step.
 */
export function ImageView({ node, editor, selected, deleteNode, getPos, extension, decorations }: ReactNodeViewProps) {
  const { media } = extension.options as LetterImageOptions;
  const hash = String(node.attrs[IMAGE_ATTRS.hash]);
  const alt = String(node.attrs[IMAGE_ATTRS.alt] ?? '');
  const storedWidth = clampImageWidth(node.attrs[IMAGE_ATTRS.width]);
  const placement = readPlacement(node.attrs);
  const asset = media?.assetFor(hash);
  const aspect = asset && asset.width > 0 ? asset.height / asset.width : 0.75;
  const editable = editor.isEditable;
  const freeLayout = useFreeLayout();
  const fine = useFinePointer();
  const [src, setSrc] = useState<string | null>(null);
  const { gesture, lift, geometry, wrapperRef, frameRef, position, select, begin, busy, handlers } = useFreeGesture({
    editor,
    getPos,
    node,
  });

  useEffect(() => {
    if (!media) return;
    let live = true;
    setSrc(null);
    media.resolveAsset(hash).then(
      (url) => live && setSrc(url),
      () => live && setSrc(null),
    );
    return () => {
      live = false;
    };
  }, [media, hash]);

  const isFree = placement.placement === 'free' || lift !== null;
  const shown = placement.placement === 'free' ? placement : { ...placement, ...lift };
  const rotate = isFree ? shown.rotate : 0;
  const width = isFree ? fitFreeWidth(storedWidth, aspect, rotate) : storedWidth;
  const x = isFree ? clampFreeX(shown.x, width, aspect, rotate) : 0;
  // On a phone a free photo keeps its place only in a collage (see collage.ts), and is placed only on a wide screen.
  const collage = freeLayout ? null : collageOf(decorations);
  const stickers = readPhotoStickers(node.attrs[IMAGE_ATTRS.stickers]);
  const activeSticker = editable ? activeStickerOf(decorations) : null;
  const placeable = editable && freeLayout;
  const drawnFree = isFree && (freeLayout || collage !== null);

  geometry.current = {
    drawnFree: placement.placement === 'free' && freeLayout,
    storedPlacement: placement.placement,
    x,
    y: placement.y,
    width,
    rotate,
    aspect,
    bounds: IMAGE_WIDTH_BOUNDS,
    snapFlowWidth: snapWidth,
  };

  const onFramePointerDown = (event: PointerEvent<HTMLElement>) => {
    // A press on the photo itself, past its stickers, is the photo's again.
    const pos = position();
    if (activeSticker !== null && pos !== null) selectPhotoSticker(editor.view, pos, null);
    if (!placeable || event.button !== 0 || busy()) return;
    if (placement.placement === 'free') begin(event, 'move');
    // Lifting by dragging needs a precise pointer; on touch a drag would fight scrolling, so the button lifts instead.
    else if (fine) begin(event, 'press');
  };

  const onHandlePointerDown = (kind: 'resize' | 'rotate') => (event: PointerEvent<HTMLSpanElement>) => {
    if (event.button !== 0 || busy()) return;
    begin(event, kind);
  };

  const commitWidth = (next: number) => {
    const pos = position();
    if (pos === null) return;
    const most = drawnFree ? maxFreeWidthAt(x, aspect, rotate) : 1;
    const value = drawnFree ? Math.min(most, clampImageWidth(next)) : snapWidth(next);
    if (value !== storedWidth) commitImage(editor.view, pos, { [IMAGE_ATTRS.width]: value });
  };

  const onWidthKeyDown = (event: KeyboardEvent<HTMLSpanElement>) => {
    let next: number | null = null;
    if (event.key === 'ArrowRight' || event.key === 'ArrowUp') next = width + WIDTH_STEP;
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowDown') next = width - WIDTH_STEP;
    else if (event.key === 'Home') next = MIN_IMAGE_WIDTH;
    else if (event.key === 'End') next = 1;
    if (next === null) return;
    event.preventDefault();
    event.stopPropagation();
    commitWidth(next);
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
    const pos = position();
    const value = clampRotationAt(next, x, width, aspect);
    if (pos !== null && value !== rotate) commitImage(editor.view, pos, { [IMAGE_ATTRS.rotate]: value });
  };

  const withPos = (action: (pos: number) => void) => () => {
    const pos = position();
    if (pos !== null) action(pos);
  };

  const onLift = withPos((pos) => liftImage(editor.view, pos, (1 - storedWidth) / 2, 0));
  const onSetInText = withPos((pos) => setIntoFlow(editor.view, pos));
  const onForward = withPos((pos) => restackImage(editor.view, pos, 'forward'));
  const onBack = withPos((pos) => restackImage(editor.view, pos, 'back'));
  // Stacking only means something once a second photo is free; until then the buttons stay away.
  const stackable = drawnFree && selected && freeItems(editor.state.doc).length > 1;

  const percent = Math.round(width * 100);
  const classes = [
    'letter-image',
    editable && selected && activeSticker === null && 'is-selected',
    gesture && gesture !== 'press' && `is-${gesture === 'move' ? 'moving' : gesture === 'resize' ? 'resizing' : 'rotating'}`,
    placeable && 'is-placeable',
  ]
    .filter(Boolean)
    .join(' ');

  const ratio = asset ? `${asset.width} / ${asset.height}` : undefined;
  const style = {
    '--w': String(width),
    '--x': String(x),
    '--y': String(isFree ? shown.y : 0),
    '--r': String(rotate),
    '--z': String(isFree ? shown.z : 0),
    '--ratio': ratio ?? '4 / 3',
  } as CSSProperties;

  const stopMouse = (event: { preventDefault: () => void }) => event.preventDefault();

  return (
    <NodeViewWrapper
      ref={wrapperRef}
      className={classes}
      data-placement={isFree ? 'free' : 'flow'}
      style={style}
    >
      <span
        ref={frameRef}
        className="letter-image__frame"
        data-free-frame=""
        style={ratio ? { aspectRatio: ratio } : undefined}
        onPointerDown={editable ? onFramePointerDown : undefined}
        {...(editable ? handlers : {})}
      >
        {src && <img className="letter-image__img" src={src} alt={alt || copy.editor.imageLabel} draggable={false} />}
        {stickers.length > 0 && (
          <PhotoStickers stickers={stickers} editor={editor} position={position} active={activeSticker} fine={fine} />
        )}
      </span>
      {editable && (
        <span className="letter-image__chrome">
          <span
            className="letter-image__tools"
            role="group"
            aria-label={copy.editor.imageLabel}
            aria-description={drawnFree ? copy.editor.freeImageKeys : undefined}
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
            {placeable && (
              <button
                type="button"
                className="letter-image__tool"
                aria-label={drawnFree ? copy.editor.setImageInText : copy.editor.liftImage}
                title={drawnFree ? copy.editor.setImageInText : copy.editor.liftImage}
                onMouseDown={stopMouse}
                onClick={drawnFree ? onSetInText : onLift}
              >
                {drawnFree ? (
                  <ArrowLineDownIcon size={ICON_SIZE.sm} aria-hidden="true" />
                ) : (
                  <ArrowLineUpIcon size={ICON_SIZE.sm} aria-hidden="true" />
                )}
              </button>
            )}
            <button
              type="button"
              className="letter-image__tool letter-image__tool--remove"
              aria-label={copy.editor.removeImage}
              title={copy.editor.removeImage}
              onMouseDown={stopMouse}
              onClick={deleteNode}
            >
              <XIcon size={ICON_SIZE.sm} aria-hidden="true" />
            </button>
          </span>
          {drawnFree && (
            <span
              className="letter-image__handle letter-image__handle--rotate"
              role="slider"
              tabIndex={0}
              aria-label={copy.editor.imageRotation}
              aria-valuemin={-FREE_IMAGE_LIMITS.rotate}
              aria-valuemax={FREE_IMAGE_LIMITS.rotate}
              aria-valuenow={rotate}
              aria-valuetext={copy.editor.imageRotationValue(rotate)}
              onPointerDown={onHandlePointerDown('rotate')}
              {...handlers}
              onKeyDown={onRotateKeyDown}
              onFocus={select}
            />
          )}
          {/* A free photo's width on a phone is not its stored width, so it is resized only where it is drawn free. */}
          {!(isFree && !freeLayout) && (
            <span
              className="letter-image__handle letter-image__handle--resize"
              role="slider"
              tabIndex={0}
              aria-label={copy.editor.imageWidth}
              aria-valuemin={Math.round(MIN_IMAGE_WIDTH * 100)}
              aria-valuemax={100}
              aria-valuenow={percent}
              aria-valuetext={copy.editor.imageWidthValue(percent)}
              onPointerDown={onHandlePointerDown('resize')}
              {...handlers}
              onKeyDown={onWidthKeyDown}
              onFocus={select}
            />
          )}
        </span>
      )}
    </NodeViewWrapper>
  );
}
