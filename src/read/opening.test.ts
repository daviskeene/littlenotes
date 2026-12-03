import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OPENING, playOpening, playThumbnailOpening } from './opening';
import { OPENING_IDS } from './openingIds';

interface MockAnimation {
  keyframes: Keyframe[];
  options: KeyframeAnimationOptions;
  finished: Promise<void>;
  finish: ReturnType<typeof vi.fn>;
  cancel: ReturnType<typeof vi.fn>;
  resolve: () => void;
}

interface MockElement {
  tagName: string;
  className: string;
  attrs: Record<string, string>;
  style: Record<string, string>;
  children: MockElement[];
  parent: MockElement | null;
  isConnected: boolean;
  width: number;
  height: number;
  animations: MockAnimation[];
  setAttribute: (name: string, value: string) => void;
  append: (...nodes: MockElement[]) => void;
  remove: () => void;
  getBoundingClientRect: () => { left: number; top: number; width: number; height: number };
  animate: (keyframes: Keyframe[], options?: KeyframeAnimationOptions) => MockAnimation;
  getContext: (kind: string) => Record<string, unknown> | null;
  querySelector: (selector: string) => MockElement | null;
}

function makeMockCtx() {
  return {
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    setTransform: vi.fn(),
    clearRect: vi.fn(),
    save: vi.fn(),
    restore: vi.fn(),
    translate: vi.fn(),
    rotate: vi.fn(),
    scale: vi.fn(),
    fillRect: vi.fn(),
    beginPath: vi.fn(),
    closePath: vi.fn(),
    moveTo: vi.fn(),
    quadraticCurveTo: vi.fn(),
    bezierCurveTo: vi.fn(),
    arc: vi.fn(),
    fill: vi.fn(),
    stroke: vi.fn(),
    createRadialGradient: vi.fn(() => ({ addColorStop: vi.fn() })),
  };
}

function makeElement(tagName = 'div', ctx: ReturnType<typeof makeMockCtx> | null = makeMockCtx()): MockElement {
  const el: MockElement = {
    tagName: tagName.toLowerCase(),
    className: '',
    attrs: {},
    style: {},
    children: [],
    parent: null,
    isConnected: true,
    width: 0,
    height: 0,
    animations: [],
    setAttribute(name, value) {
      this.attrs[name] = value;
    },
    append(...nodes) {
      for (const node of nodes) {
        node.parent = this;
        node.isConnected = this.isConnected;
        this.children.push(node);
      }
    },
    remove() {
      if (this.parent) {
        this.parent.children = this.parent.children.filter((child) => child !== this);
        this.parent = null;
      }
      this.isConnected = false;
    },
    getBoundingClientRect: () => ({ left: 20, top: 40, width: 400, height: 600 }),
    animate(keyframes, options = {}) {
      let resolve!: () => void;
      const finished = new Promise<void>((res) => {
        resolve = res;
      });
      const animation: MockAnimation = {
        keyframes,
        options,
        finished,
        resolve,
        finish: vi.fn(() => resolve()),
        cancel: vi.fn(() => resolve()),
      };
      this.animations.push(animation);
      return animation;
    },
    getContext: (kind) => (kind === '2d' ? ctx : null),
    querySelector(selector) {
      const className = selector.replace(/^\./, '');
      const search = (node: MockElement): MockElement | null => {
        for (const child of node.children) {
          if (child.className === className) return child;
          const found = search(child);
          if (found) return found;
        }
        return null;
      };
      return search(this);
    },
  };
  return el;
}

describe('playOpening', () => {
  let reducedMotion = false;
  let listeners: Map<string, Set<EventListener>>;
  let rafQueue: Map<number, FrameRequestCallback>;
  let nextRafId: number;
  let mockCtx: ReturnType<typeof makeMockCtx>;

  beforeEach(() => {
    reducedMotion = false;
    listeners = new Map();
    rafQueue = new Map();
    nextRafId = 1;
    mockCtx = makeMockCtx();

    vi.stubGlobal('window', {
      innerWidth: 1000,
      innerHeight: 800,
      devicePixelRatio: 2,
      matchMedia: vi.fn(() => ({ matches: reducedMotion })),
      getComputedStyle: vi.fn(() => ({ getPropertyValue: () => '#e85d75' })),
      addEventListener: vi.fn((type: string, fn: EventListener) => {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type)!.add(fn);
      }),
      removeEventListener: vi.fn((type: string, fn: EventListener) => {
        listeners.get(type)?.delete(fn);
      }),
      requestAnimationFrame: vi.fn((cb: FrameRequestCallback) => {
        const id = nextRafId++;
        rafQueue.set(id, cb);
        return id;
      }),
      cancelAnimationFrame: vi.fn((id: number) => {
        rafQueue.delete(id);
      }),
    });

    vi.stubGlobal('document', {
      createElement: vi.fn((tag: string) => makeElement(tag, mockCtx)),
    });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function flushRaf(timestamp: number): void {
    const callbacks = Array.from(rafQueue.entries());
    rafQueue.clear();
    for (const [, cb] of callbacks) cb(timestamp);
  }

  function dispatchWindowEvent(type: string): void {
    const set = listeners.get(type);
    if (!set) return;
    for (const fn of Array.from(set)) fn({ type } as Event);
  }

  it('plays the bloom opening by default and cleans up the bloom element when finished', async () => {
    const closed = makeElement();
    const note = makeElement();
    const bloomHost = makeElement();

    const done = playOpening({
      closed: closed as unknown as HTMLElement,
      note: note as unknown as HTMLElement,
      bloomHost: bloomHost as unknown as HTMLElement,
      origin: { x: 400, y: 300 },
    });

    expect(bloomHost.children).toHaveLength(1);
    expect(bloomHost.children[0].className).toBe('rd-bloom');
    expect(closed.animations[0].keyframes[1].filter).toBe('blur(4px)');
    expect(note.animations).toHaveLength(2);

    for (const anim of [...closed.animations, ...note.animations, ...bloomHost.children[0].animations]) {
      anim.resolve();
    }
    await done;

    expect(bloomHost.children).toHaveLength(0);
    expect(note.style.transformOrigin).toBe('');
    expect(closed.style.transformOrigin).toBe('');
  });

  it.each(['confetti', 'sparkles', 'hearts', 'petals'] as const)(
    'runs a canvas particle layer for %s and cleans up on completion',
    async (opening) => {
      const closed = makeElement();
      const note = makeElement();
      const bloomHost = makeElement();

      const done = playOpening({
        closed: closed as unknown as HTMLElement,
        note: note as unknown as HTMLElement,
        bloomHost: bloomHost as unknown as HTMLElement,
        origin: { x: 500, y: 400 },
        opening,
      });

      expect(bloomHost.children).toHaveLength(1);
      expect(bloomHost.children[0].tagName).toBe('canvas');
      expect(bloomHost.children[0].className).toBe('rd-opening-canvas');

      // Step a couple of frames then jump past the animation duration.
      flushRaf(0);
      flushRaf(16);
      expect(mockCtx.clearRect).toHaveBeenCalled();
      flushRaf(2000);

      for (const anim of [...closed.animations, ...note.animations]) anim.resolve();
      await done;

      expect(bloomHost.children).toHaveLength(0);
      expect(rafQueue.size).toBe(0);
    },
  );

  it('plays the unfold opening cleanly without blur or injected elements', async () => {
    const closed = makeElement();
    const card = makeElement();
    card.className = 'rd-card';
    closed.append(card);
    const note = makeElement();
    const bloomHost = makeElement();

    const done = playOpening({
      closed: closed as unknown as HTMLElement,
      note: note as unknown as HTMLElement,
      bloomHost: bloomHost as unknown as HTMLElement,
      origin: { x: 500, y: 400 },
      opening: 'unfold',
    });

    expect(bloomHost.children).toHaveLength(0);
    // The card hinges at its own top edge; the full-screen overlay around it is not rotated.
    expect(closed.animations).toHaveLength(0);
    expect(card.animations[0].keyframes[1].filter).toBeUndefined();
    expect(String(card.animations[0].keyframes[1].transform)).toContain('rotateX');
    expect(card.style.transformOrigin).toBe('50% 0%');

    for (const anim of [...card.animations, ...note.animations]) anim.resolve();
    await done;

    expect(note.style.transformOrigin).toBe('');
    expect(card.style.transformOrigin).toBe('');
  });

  it('falls back to a short cross-fade with no particles for every opening under reduced motion', async () => {
    reducedMotion = true;
    for (const opening of OPENING_IDS) {
      const closed = makeElement();
      const note = makeElement();
      const bloomHost = makeElement();

      const done = playOpening({
        closed: closed as unknown as HTMLElement,
        note: note as unknown as HTMLElement,
        bloomHost: bloomHost as unknown as HTMLElement,
        origin: { x: 500, y: 400 },
        opening,
      });

      expect(bloomHost.children, opening).toHaveLength(0);
      expect(closed.animations[0].options.duration, opening).toBe(OPENING.fadeMs);
      expect(note.animations, opening).toHaveLength(1);
      expect(note.animations[0].options.duration, opening).toBe(OPENING.fadeMs);

      closed.animations[0].resolve();
      note.animations[0].resolve();
      await done;
    }
  });

  it('cuts a particle opening short immediately on user input and cleans up', async () => {
    const closed = makeElement();
    const note = makeElement();
    const bloomHost = makeElement();

    const done = playOpening({
      closed: closed as unknown as HTMLElement,
      note: note as unknown as HTMLElement,
      bloomHost: bloomHost as unknown as HTMLElement,
      origin: { x: 500, y: 400 },
      opening: 'confetti',
    });

    expect(bloomHost.children).toHaveLength(1);
    expect(rafQueue.size).toBe(1);

    dispatchWindowEvent('wheel');
    await done;

    expect(bloomHost.children).toHaveLength(0);
    expect(rafQueue.size).toBe(0);
    expect(closed.animations[0].finish).toHaveBeenCalled();
    expect(note.animations[0].finish).toHaveBeenCalled();
    for (const set of listeners.values()) expect(set.size).toBe(0);
  });

  it('cancels cleanly when its AbortSignal aborts', async () => {
    const closed = makeElement();
    const note = makeElement();
    const bloomHost = makeElement();
    const controller = new AbortController();

    const done = playOpening({
      closed: closed as unknown as HTMLElement,
      note: note as unknown as HTMLElement,
      bloomHost: bloomHost as unknown as HTMLElement,
      origin: { x: 500, y: 400 },
      opening: 'hearts',
      signal: controller.signal,
    });

    expect(bloomHost.children).toHaveLength(1);
    controller.abort();
    await done;

    expect(bloomHost.children).toHaveLength(0);
    expect(rafQueue.size).toBe(0);
  });

  it('plays and cancels thumbnail previews cleanly for every opening', () => {
    for (const opening of OPENING_IDS) {
      const host = makeElement();
      const card = makeElement();
      const cancel = playThumbnailOpening({
        host: host as unknown as HTMLElement,
        card: card as unknown as HTMLElement,
        opening,
        width: 390,
        height: 720,
        origin: { x: 195, y: 400 },
      });

      if (opening === 'unfold') {
        expect(host.children, opening).toHaveLength(0);
        expect(card.animations, opening).toHaveLength(1);
      } else {
        expect(host.children, opening).toHaveLength(1);
      }

      cancel();
      expect(host.children, opening).toHaveLength(0);
      expect(card.style.transformOrigin, opening).toBe('');
    }
  });
});
