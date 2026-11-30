/**
 * The opening: the product's one designed flourish, played once when the
 * reader opens a note.
 *
 * From the point the reader touched, a soft wash of the note's accent colour
 * blooms outward across the screen and fades, while the closed note lifts
 * away and the open note settles into place from that same point. The note
 * is readable within about a fifth of a second; everything after that is
 * settling. Only `transform` and `opacity` move (and a 4px blur on the closed
 * note as it goes, so the two notes never read as a double exposure), so it
 * all runs on the compositor even while the page is busy laying out the note. Any input
 * (a scroll, a key, a touch) finishes it at once. With reduced motion the
 * closed note fades out and the open one fades in, with nothing moving.
 */

/** A point in viewport coordinates. */
export interface Point {
  x: number;
  y: number;
}

export interface OpeningParts {
  /** The closed note, laid over the page while it leaves; removed by the caller when the returned promise settles. */
  closed: HTMLElement | null;
  /** Everything that makes up the open note. */
  note: HTMLElement;
  /** Where the bloom is drawn: an element inside the note's theme scope, so it can use the theme's colours. */
  bloomHost: HTMLElement;
  /** Where the reader touched, or null to open from the middle of the screen. */
  origin: Point | null;
}

export const OPENING = {
  /** The closed note fading and softening as it lifts away. */
  closedMs: 180,
  /** The open note's ink reaching full strength; it is readable well before. */
  inkMs: 240,
  /** The open note's settle from slightly lower and smaller. */
  settleMs: 520,
  /** The open note waits until the closed one has mostly gone, so the two are never read at once. */
  noteDelayMs: 90,
  /** The colour wash from the touch point, out to the furthest corner and gone. */
  bloomMs: 700,
  /** Under reduced motion: one short cross-fade. */
  fadeMs: 180,
} as const;

/** The bloom is drawn this size and scaled up, so its layer stays small however large the screen. */
const BLOOM_SIZE = 320;
const EASE_OUT = 'cubic-bezier(0.23, 1, 0.32, 1)';
/**
 * The curve of the bloom and of the closed note leaving (easeOutQuad): gentler
 * at the start than `EASE_OUT`, so the first frames still show the closed note
 * lifting away and the bloom as a disc around the touch.
 */
const BLOOM_EASE = 'cubic-bezier(0.25, 0.46, 0.45, 0.94)';

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

/**
 * Plays the opening and returns a promise that settles when it has finished,
 * whether by running out or by the reader cutting it short.
 */
export function playOpening({ closed, note, bloomHost, origin }: OpeningParts): Promise<void> {
  if (typeof note.animate !== 'function') return Promise.resolve();
  const reduce = prefersReducedMotion();
  const width = window.innerWidth;
  const height = window.innerHeight;
  const from = origin ?? { x: width / 2, y: height / 2 };
  const animations: Animation[] = [];
  let bloom: HTMLElement | null = null;

  if (reduce) {
    if (closed) {
      animations.push(closed.animate([{ opacity: 1 }, { opacity: 0 }], { duration: OPENING.fadeMs, fill: 'forwards' }));
    }
    animations.push(
      note.animate([{ opacity: 0 }, { opacity: 1 }], { duration: OPENING.fadeMs, easing: 'ease', fill: 'backwards' }),
    );
  } else {
    if (closed) {
      closed.style.transformOrigin = `${from.x}px ${from.y}px`;
      animations.push(
        closed.animate(
          [
            { opacity: 1, transform: 'none', filter: 'blur(0px)' },
            { opacity: 0, transform: 'scale(1.03)', filter: 'blur(4px)' },
          ],
          { duration: OPENING.closedMs, easing: BLOOM_EASE, fill: 'forwards' },
        ),
      );
    }

    const box = note.getBoundingClientRect();
    note.style.transformOrigin = `${from.x - box.left}px ${from.y - box.top}px`;
    animations.push(
      note.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: OPENING.inkMs,
        delay: OPENING.noteDelayMs,
        easing: EASE_OUT,
        fill: 'backwards',
      }),
      note.animate([{ transform: 'translateY(14px) scale(0.98)' }, { transform: 'none' }], {
        duration: OPENING.settleMs,
        delay: OPENING.noteDelayMs,
        easing: EASE_OUT,
        fill: 'backwards',
      }),
    );

    // Far enough to reach the furthest corner of the screen from the touch point.
    const reach = Math.hypot(Math.max(from.x, width - from.x), Math.max(from.y, height - from.y));
    bloom = document.createElement('div');
    bloom.className = 'rd-bloom';
    bloom.setAttribute('aria-hidden', 'true');
    bloom.style.left = `${from.x - BLOOM_SIZE / 2}px`;
    bloom.style.top = `${from.y - BLOOM_SIZE / 2}px`;
    bloom.style.width = `${BLOOM_SIZE}px`;
    bloom.style.height = `${BLOOM_SIZE}px`;
    bloomHost.append(bloom);
    const end = (2 * reach) / BLOOM_SIZE;
    animations.push(
      bloom.animate(
        [
          { opacity: 0, transform: 'scale(0.1)' },
          { opacity: 1, offset: 0.2 },
          { opacity: 0, transform: `scale(${end})` },
        ],
        { duration: OPENING.bloomMs, easing: BLOOM_EASE, fill: 'forwards' },
      ),
    );
  }

  const events = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
  const finish = () => {
    for (const animation of animations) animation.finish();
  };
  for (const type of events) window.addEventListener(type, finish, { passive: true, once: true });

  return Promise.all(animations.map((animation) => animation.finished.catch(() => undefined))).then(() => {
    for (const type of events) window.removeEventListener(type, finish);
    bloom?.remove();
    note.style.transformOrigin = '';
  });
}
