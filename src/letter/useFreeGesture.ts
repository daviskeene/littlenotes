import { useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { flushSync } from 'react-dom';
import type { Editor } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { IMAGE_ATTRS, STICKER_NODE } from '../core/model';
import { anchorTop, columnWidth, commitImage, finePointer, LAYOUT_EVENT, liftImage, paperTop } from './freeLayout';
import {
  clampFreeX,
  clampRotationAt,
  clampWidthTo,
  clampY,
  maxFreeWidthAt,
  settleRotation,
  type WidthBounds,
} from './placement';
import { stickColumnSticker } from './photoStickerEditing';
import { phoneMaxStickerWidthAt, phoneStickerBounds, phoneStickerLeft, phoneStickerWidth } from './stickerPlacement';

/** How far a pressed photo in the text must travel before it lifts off the page, in pixels. */
const LIFT_DISTANCE = 6;

/** A press on a free object that moves less than this, in pixels, only selects it. */
const CLICK_SLOP = 3;

/** Within this many pixels of the window's top or bottom, a moving object scrolls the page. */
const EDGE_SCROLL_ZONE = 56;
const EDGE_SCROLL_SPEED = 18;

export type GestureKind = 'press' | 'move' | 'resize' | 'rotate';

/** Where the object is drawn now, in column widths and degrees, read when a gesture begins. */
export interface FreeGeometry {
  /** Whether the object is drawn free over the page, rather than in the text. */
  drawnFree: boolean;
  /** The placement stored in the document, put back when a gesture is abandoned. */
  storedPlacement: 'free' | 'flow';
  x: number;
  y: number;
  width: number;
  rotate: number;
  aspect: number;
  bounds: WidthBounds;
  /** For an object in the text: the widths a resize settles on. */
  snapFlowWidth: (width: number) => number;
  /**
   * A sticker drawn by the phone rule (see `stickerPlacement.ts`): `x` and
   * `width` are as stored, and the gesture works from where and how large the
   * rule draws it, so what it writes back is what the writer saw.
   */
  narrow?: boolean;
  /**
   * How many times its stored size the object is drawn: above 1 or below it
   * for a sticker in a collage on a phone (see `collage.ts`), 1 otherwise. A
   * gesture converts the pointer's travel back to stored values by it.
   */
  scale?: number;
}

/** A pointer gesture in progress. Positions are client pixels unless named otherwise. */
interface Gesture {
  kind: GestureKind;
  pointerId: number;
  /** Whether the object was free when the gesture began; a pressed photo in the text becomes free once it moves. */
  free: boolean;
  /** Placed by the phone rule for stickers, with `baseX` and `baseWidth` as drawn by it. */
  narrow: boolean;
  /** Drawn scaled with a collage, where its anchor is not moved, since every length there is scaled. */
  scaled: boolean;
  startX: number;
  startY: number;
  startScroll: number;
  column: number;
  aspect: number;
  bounds: WidthBounds;
  snapFlowWidth: (width: number) => number;
  baseX: number;
  baseY: number;
  baseWidth: number;
  baseRotate: number;
  /** Unrotated top of the object in page pixels when the gesture began. */
  startTopPage: number;
  /** Highest the object's top may go, in page pixels. */
  minTopPage: number;
  /** Object centre and the pointer's angle around it when a rotation began. */
  centreX: number;
  centreY: number;
  startAngle: number;
  moved: boolean;
  last: { x: number; y: number; shift: boolean };
  live: { x: number; y: number; width: number; rotate: number };
}

/** Custom properties written straight onto the object during a gesture, so the pointer never waits on React. */
const LIVE_PROPS = ['--dx', '--dy', '--w-live', '--r-live', '--x-live'] as const;

interface Options {
  editor: Editor;
  getPos: () => number | undefined;
  /** The node being placed; a change to it is when a committed gesture's transforms come off. */
  node: ProseMirrorNode;
}

/**
 * Moving, resizing and turning a free photo or a sticker with the pointer.
 * While the pointer is down the object follows it through custom properties
 * on its wrapper (`--dx`, `--dy`, `--w-live`, `--r-live`), so nothing waits on
 * a render; on release the document is written once, so every gesture is one
 * undo step, and the transforms come off in the frame the new values are
 * drawn. Escape, or a cancelled pointer, puts the object back. A move held
 * near the window's top or bottom scrolls the page. A pressed photo in the
 * text lifts off the page once it travels a few pixels.
 *
 * The caller assigns `geometry.current` on every render with where the
 * object is drawn, and spreads `handlers` on every element that starts a
 * gesture through `begin`.
 */
export function useFreeGesture({ editor, getPos, node }: Options) {
  const [gesture, setGesture] = useState<GestureKind | null>(null);
  // A photo in the text being lifted off the page is drawn free here until the document says so.
  const [lift, setLift] = useState<{ x: number; y: number } | null>(null);
  const geometry = useRef<FreeGeometry | null>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLSpanElement | null>(null);
  const clearOnRender = useRef(false);
  const scrollFrame = useRef(0);
  const listeners = useRef<{ scroll: () => void; key: (event: globalThis.KeyboardEvent) => void } | null>(null);

  const clearLive = () => {
    const wrapper = wrapperRef.current;
    if (wrapper) for (const prop of LIVE_PROPS) wrapper.style.removeProperty(prop);
    clearOnRender.current = false;
    setLift(null);
    setGesture(null);
  };

  // A committed gesture's transforms come off in the same frame the document's new values are drawn.
  useLayoutEffect(() => {
    if (clearOnRender.current) clearLive();
  }, [node]);

  useEffect(
    () => () => {
      cancelAnimationFrame(scrollFrame.current);
      const current = listeners.current;
      if (current) {
        window.removeEventListener('scroll', current.scroll);
        window.removeEventListener('keydown', current.key, true);
      }
      document.documentElement.classList.remove('is-placing-photo');
    },
    [],
  );

  const position = (): number | null => {
    const pos = getPos();
    return typeof pos === 'number' ? pos : null;
  };

  const select = () => {
    const pos = position();
    if (pos === null) return;
    editor.commands.setNodeSelection(pos);
    // On a touch screen, focusing the text would raise the keyboard over what is being placed; its own buttons remove it there.
    if (!editor.view.hasFocus() && finePointer()) editor.view.focus();
  };

  const setLive = (prop: (typeof LIVE_PROPS)[number], value: string) => {
    wrapperRef.current?.style.setProperty(prop, value);
  };

  /** Moves the object to follow the pointer. */
  const apply = (g: Gesture) => {
    const { x: px, y: py, shift } = g.last;
    const scrolled = window.scrollY - g.startScroll;
    const dx = px - g.startX;
    const dy = py - g.startY + scrolled;
    if (g.kind === 'move') {
      const wantedX = g.baseX + dx / g.column;
      const nextX = g.narrow
        ? phoneStickerLeft(wantedX, g.live.width, g.column)
        : clampFreeX(wantedX, g.live.width, g.aspect, g.live.rotate);
      const topPage = Math.max(g.minTopPage, g.startTopPage + dy);
      const nextY = clampY(g.baseY + (topPage - g.startTopPage) / g.column);
      g.live.x = nextX;
      g.live.y = nextY;
      setLive('--dx', `${(nextX - g.baseX) * g.column}px`);
      setLive('--dy', `${(nextY - g.baseY) * g.column}px`);
    } else if (g.kind === 'resize') {
      const rad = (g.baseRotate * Math.PI) / 180;
      // Only travel along the object's own width counts, so a turned object resizes along its edge.
      const along = dx * Math.cos(rad) + dy * Math.sin(rad);
      if (g.free) {
        const most = g.narrow
          ? phoneMaxStickerWidthAt(g.baseX, g.column)
          : maxFreeWidthAt(g.baseX, g.aspect, g.baseRotate, g.bounds);
        const next = (g.baseWidth * g.column + along) / g.column;
        g.live.width = Math.min(most, clampWidthTo(Math.round(next * 200) / 200, g.bounds));
      } else {
        // A photo in the text is centred, so its corner moves half as far as its width changes.
        g.live.width = g.snapFlowWidth((g.baseWidth * g.column + 2 * along) / g.column);
      }
      setLive('--w-live', String(g.live.width));
    } else if (g.kind === 'rotate') {
      const angle = Math.atan2(py - (g.centreY - scrolled), px - g.centreX);
      const turned = g.baseRotate + ((angle - g.startAngle) * 180) / Math.PI;
      // The phone rule keeps a sticker on the page by its left edge, so it may turn the full range there.
      const settled = settleRotation(turned, shift);
      g.live.rotate = g.narrow ? settled : clampRotationAt(settled, g.baseX, g.baseWidth, g.aspect);
      setLive('--r-live', String(g.live.rotate));
    }
    editor.view.dom.dispatchEvent(new Event(LAYOUT_EVENT));
  };

  /** Scrolls the page while a moving object is held near the window's top or bottom edge. */
  const edgeScroll = () => {
    const g = gestureRef.current;
    if (!g || g.kind !== 'move') return;
    const fromTop = g.last.y;
    const fromBottom = window.innerHeight - g.last.y;
    let speed = 0;
    if (fromTop < EDGE_SCROLL_ZONE) speed = -EDGE_SCROLL_SPEED * (1 - fromTop / EDGE_SCROLL_ZONE);
    else if (fromBottom < EDGE_SCROLL_ZONE) speed = EDGE_SCROLL_SPEED * (1 - fromBottom / EDGE_SCROLL_ZONE);
    if (speed !== 0) {
      window.scrollBy(0, speed);
      apply(g);
    }
    scrollFrame.current = requestAnimationFrame(edgeScroll);
  };

  const stopListening = () => {
    cancelAnimationFrame(scrollFrame.current);
    const current = listeners.current;
    if (current) {
      window.removeEventListener('scroll', current.scroll);
      window.removeEventListener('keydown', current.key, true);
      listeners.current = null;
    }
    document.documentElement.classList.remove('is-placing-photo');
  };

  /** Puts the object back as the document has it, for a gesture that changed nothing or was abandoned. */
  const restore = () => {
    // The outer element is marked free by hand while a photo lifts; the document still says otherwise.
    const outer = wrapperRef.current?.parentElement;
    if (outer && geometry.current) outer.dataset.placement = geometry.current.storedPlacement;
    clearLive();
    editor.view.dom.dispatchEvent(new Event(LAYOUT_EVENT));
  };

  const cancel = () => {
    if (!gestureRef.current) return;
    gestureRef.current = null;
    stopListening();
    restore();
  };

  const listen = () => {
    const scroll = () => {
      const g = gestureRef.current;
      if (g && g.moved) apply(g);
    };
    const key = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    };
    listeners.current = { scroll, key };
    window.addEventListener('scroll', scroll, { passive: true });
    window.addEventListener('keydown', key, true);
    document.documentElement.classList.add('is-placing-photo');
  };

  /** Turns a press on a photo in the text into a free photo held at the same spot on screen. */
  const liftOff = (g: Gesture) => {
    const frame = frameRef.current;
    const outer = wrapperRef.current?.parentElement;
    if (!frame || !outer) return;
    const view = editor.view;
    const rect = frame.getBoundingClientRect();
    const left = view.dom.getBoundingClientRect().left;
    const liftedX = clampFreeX((rect.left - left) / g.column, g.baseWidth, g.aspect, 0);
    // Marking the outer element free first lets the text close up beneath, so the anchor can be measured.
    outer.dataset.placement = 'free';
    flushSync(() => setLift({ x: liftedX, y: 0 }));
    const top = outer.getBoundingClientRect().top;
    const liftedY = clampY((rect.top - top) / g.column);
    flushSync(() => {
      setLift({ x: liftedX, y: liftedY });
      setGesture('move');
    });
    Object.assign(g, {
      kind: 'move',
      baseX: liftedX,
      baseY: liftedY,
      startTopPage: rect.top + window.scrollY,
      live: { x: liftedX, y: liftedY, width: g.baseWidth, rotate: 0 },
    });
    scrollFrame.current = requestAnimationFrame(edgeScroll);
  };

  const begin = (event: PointerEvent<HTMLElement>, kind: GestureKind) => {
    const view = editor.view;
    const geo = geometry.current;
    // The column a stored length is measured against, as drawn: a collage scales every length by its scale.
    const scale = geo?.scale ?? 1;
    const column = columnWidth(view) * scale;
    const pos = position();
    const frame = frameRef.current;
    if (pos === null || !frame || !geo || column <= 0) return;
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    select();

    const rect = frame.getBoundingClientRect();
    const anchor = anchorTop(view, pos) ?? rect.top;
    const narrow = geo.narrow === true;
    const baseWidth = narrow ? phoneStickerWidth(geo.width, column) : geo.width;
    const baseX = narrow ? phoneStickerLeft(geo.x, baseWidth, column) : geo.x;
    gestureRef.current = {
      kind,
      pointerId: event.pointerId,
      free: geo.drawnFree,
      narrow,
      scaled: scale !== 1,
      startX: event.clientX,
      startY: event.clientY,
      startScroll: window.scrollY,
      column,
      aspect: frame.offsetWidth > 0 ? frame.offsetHeight / frame.offsetWidth : geo.aspect,
      bounds: narrow ? phoneStickerBounds(column) : geo.bounds,
      snapFlowWidth: geo.snapFlowWidth,
      baseX,
      baseY: geo.y,
      baseWidth,
      baseRotate: geo.rotate,
      startTopPage: anchor + geo.y * column + window.scrollY,
      minTopPage: paperTop(view) + window.scrollY,
      centreX: rect.left + rect.width / 2,
      centreY: rect.top + rect.height / 2,
      startAngle: Math.atan2(event.clientY - (rect.top + rect.height / 2), event.clientX - (rect.left + rect.width / 2)),
      moved: false,
      last: { x: event.clientX, y: event.clientY, shift: event.shiftKey },
      live: { x: baseX, y: geo.y, width: baseWidth, rotate: geo.rotate },
    };
    // The phone rule draws a sticker's left edge from `x`; holding it where it is drawn keeps a resize growing from that corner.
    if (narrow) setLive('--x-live', String(baseX));
    listen();
    if (kind !== 'press') setGesture(kind);
    if (kind === 'move') scrollFrame.current = requestAnimationFrame(edgeScroll);
  };

  const onPointerMove = (event: PointerEvent<HTMLElement>) => {
    const g = gestureRef.current;
    if (!g || event.pointerId !== g.pointerId) return;
    g.last = { x: event.clientX, y: event.clientY, shift: event.shiftKey };
    const distance = Math.hypot(event.clientX - g.startX, event.clientY - g.startY);
    if (g.kind === 'press') {
      if (distance < LIFT_DISTANCE) return;
      g.moved = true;
      liftOff(g);
    } else if (!g.moved && distance >= CLICK_SLOP) {
      g.moved = true;
    }
    if (g.moved) apply(g);
  };

  const onPointerUp = (event: PointerEvent<HTMLElement>) => {
    const g = gestureRef.current;
    if (!g || event.pointerId !== g.pointerId) return;
    gestureRef.current = null;
    stopListening();
    const pos = position();
    const view = editor.view;
    const before = view.state.doc;
    if (pos !== null && g.moved) {
      const frame = frameRef.current;
      const rect = frame?.getBoundingClientRect();
      // A sticker let go on a photo is stuck onto it (see photoStickers.ts).
      const stuck =
        g.kind === 'move' &&
        node.type.name === STICKER_NODE &&
        frame !== null &&
        rect !== undefined &&
        frame.offsetWidth > 0 &&
        stickColumnSticker(view, pos, {
          cx: rect.left + rect.width / 2,
          cy: rect.top + rect.height / 2,
          width: frame.offsetWidth,
          aspect: frame.offsetHeight / frame.offsetWidth,
          rotate: g.live.rotate,
        });
      if (stuck) {
        // The node is gone; its view is about to be removed.
      } else if (g.kind === 'move' && !g.free) liftImage(view, pos, g.live.x, g.live.y, true, true);
      else if (g.kind === 'move') commitImage(view, pos, { [IMAGE_ATTRS.x]: g.live.x, [IMAGE_ATTRS.y]: g.live.y }, !g.scaled, true);
      else if (g.kind === 'resize' && g.narrow)
        commitImage(view, pos, { [IMAGE_ATTRS.width]: g.live.width, [IMAGE_ATTRS.x]: g.baseX }, false, true);
      else if (g.kind === 'resize') commitImage(view, pos, { [IMAGE_ATTRS.width]: g.live.width }, false, true);
      else if (g.kind === 'rotate') commitImage(view, pos, { [IMAGE_ATTRS.rotate]: g.live.rotate }, false, true);
    }
    if (view.state.doc === before) restore();
    else clearOnRender.current = true;
  };

  const onPointerCancel = (event: PointerEvent<HTMLElement>) => {
    const g = gestureRef.current;
    if (g && event.pointerId === g.pointerId) cancel();
  };

  return {
    gesture,
    lift,
    geometry,
    wrapperRef,
    frameRef,
    position,
    select,
    begin,
    /** True while a pointer gesture is under way, so a second press is ignored. */
    busy: () => gestureRef.current !== null,
    handlers: { onPointerMove, onPointerUp, onPointerCancel },
  };
}
