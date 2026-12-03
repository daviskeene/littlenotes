/**
 * The opening: the product's designed flourish, played once when the reader
 * opens a note.
 *
 * Writers choose from six openings (`OPENING_IDS` in `openingIds.ts`):
 * - `bloom` (default): a soft wash of the note's accent blooms outward from the
 *   touch point while the closed note softens away and the open note settles in.
 * - `confetti`: festive confetti bursts from the press point with gravity,
 *   flutter and rotation while the closed note lifts cleanly away.
 * - `sparkles`: twinkling four-point stars and warm glints shimmer outward from
 *   the press point.
 * - `hearts`: lightweight hearts rise and drift gently upward from the press.
 * - `unfold`: a clean, blur-free stationery reveal where the closed card lifts
 *   like folded paper and the sheet glides into place.
 * - `petals`: soft petals drift down across the whole screen on a light
 *   breeze, flipping as they fall, while the open note settles down into place.
 *
 * In every opening, the note is readable within about a fifth of a second;
 * everything after that is celebratory settling. Only compositor properties
 * (`transform`, `opacity`, and a small blur where appropriate) or a single
 * lightweight `<canvas>` layer animate, so it stays smooth even while the page
 * lays out the note. Any input (a scroll, a key, a touch) finishes it at once
 * and cleans up every injected node and animation frame. With reduced motion,
 * every opening falls back to one short cross-fade with nothing moving.
 */

import { DEFAULT_OPENING_ID, type OpeningId } from './openingIds';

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
  /** Where the flourish is drawn: an element inside the note's theme scope, so it can use the theme's colours. */
  bloomHost: HTMLElement;
  /** Where the reader touched, or null to open from the middle of the screen. */
  origin: Point | null;
  /** Which opening transition to play; defaults to `'bloom'`. */
  opening?: OpeningId;
  /** Optional abort signal to cut the opening short (for example when unmounting). */
  signal?: AbortSignal;
}

export interface ThumbnailOpeningParts {
  /** Container sized to the thumbnail's virtual screen, inside its theme scope. */
  host: HTMLElement;
  /** The closed card inside the thumbnail, for gentle card motion. */
  card: HTMLElement | null;
  /** Which opening to demonstrate. */
  opening: OpeningId;
  /** Virtual screen width in CSS pixels. */
  width: number;
  /** Virtual screen height in CSS pixels. */
  height: number;
  /** Point inside the virtual screen the flourish starts from. */
  origin: Point;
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
  /** The closed card unfolding away in the stationery reveal. */
  unfoldClosedMs: 240,
  /** Particle flourish durations (the note itself is already readable by ~200ms). */
  confettiMs: 1150,
  sparklesMs: 1050,
  heartsMs: 1150,
  petalsMs: 1300,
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

const FALLBACK_ACCENT = '#d94f6a';

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function accentColorOf(el: HTMLElement): string {
  if (typeof window.getComputedStyle !== 'function') return FALLBACK_ACCENT;
  const value = window.getComputedStyle(el).getPropertyValue('--note-accent').trim();
  return value || FALLBACK_ACCENT;
}

function randomBetween(min: number, max: number): number {
  return min + Math.random() * (max - min);
}

function pick<T>(items: readonly T[]): T {
  return items[Math.floor(Math.random() * items.length)];
}

/** Draws a crisp concave four-point star centred at `(0, 0)` with radius `r`. */
function drawSparkle(ctx: CanvasRenderingContext2D, r: number): void {
  const c = r * 0.08;
  ctx.beginPath();
  ctx.moveTo(0, -r);
  ctx.quadraticCurveTo(c, -c, r, 0);
  ctx.quadraticCurveTo(c, c, 0, r);
  ctx.quadraticCurveTo(-c, c, -r, 0);
  ctx.quadraticCurveTo(-c, -c, 0, -r);
  ctx.closePath();
}

/** Draws a balanced heart centred at `(0, 0)` with total width/height around `size`. */
function drawHeart(ctx: CanvasRenderingContext2D, size: number): void {
  const s = size * 0.5;
  ctx.beginPath();
  ctx.moveTo(0, s * 0.85);
  ctx.bezierCurveTo(-s * 1.15, s * 0.1, -s * 1.15, -s * 0.85, -s * 0.48, -s * 0.85);
  ctx.bezierCurveTo(-s * 0.14, -s * 0.85, 0, -s * 0.5, 0, -s * 0.35);
  ctx.bezierCurveTo(0, -s * 0.5, s * 0.14, -s * 0.85, s * 0.48, -s * 0.85);
  ctx.bezierCurveTo(s * 1.15, -s * 0.85, s * 1.15, s * 0.1, 0, s * 0.85);
  ctx.closePath();
}

interface CanvasEffectHandle {
  finished: Promise<void>;
  stop: () => void;
}

interface CanvasEffectOptions {
  width: number;
  height: number;
  /** Scales velocities and particle count for compact surfaces like the Send sheet thumbnail. */
  compact?: boolean;
}

type ParticleOpening = 'confetti' | 'sparkles' | 'hearts' | 'petals';

interface ConfettiPiece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  shape: 'rect' | 'ribbon' | 'dot';
  color: string;
  angle: number;
  spin: number;
  tumble: number;
  tumbleSpeed: number;
  swayAmp: number;
  swayFreq: number;
  swayPhase: number;
  lifeMs: number;
}

interface SparklePiece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  kind: 'star' | 'glint';
  color: string;
  rotation: number;
  spin: number;
  delayMs: number;
  lifeMs: number;
  twinkleFreq: number;
  twinklePhase: number;
}

interface HeartPiece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  outline: boolean;
  swayAmp: number;
  swayFreq: number;
  swayPhase: number;
  tiltAmp: number;
  delayMs: number;
  lifeMs: number;
}

interface PetalPiece {
  x: number;
  y: number;
  vx: number;
  vy: number;
  length: number;
  color: string;
  angle: number;
  spin: number;
  flip: number;
  flipSpeed: number;
  swayAmp: number;
  swayFreq: number;
  swayPhase: number;
  delayMs: number;
  lifeMs: number;
}

/** Draws a rounded petal centred at `(0, 0)`, `length` long and pointed at its base. */
function drawPetal(ctx: CanvasRenderingContext2D, length: number): void {
  const h = length / 2;
  const w = length * 0.34;
  ctx.beginPath();
  ctx.moveTo(0, h);
  ctx.bezierCurveTo(-w * 1.25, h * 0.35, -w, -h * 0.85, 0, -h);
  ctx.bezierCurveTo(w, -h * 0.85, w * 1.25, h * 0.35, 0, h);
  ctx.closePath();
}

/**
 * Runs a single-canvas 60fps particle flourish inside `host`. Returns a handle
 * whose `finished` promise settles when all particles have faded or when `stop`
 * is called, removing the canvas immediately in either case.
 */
function runCanvasEffect(
  host: HTMLElement,
  kind: ParticleOpening,
  origin: Point,
  { width, height, compact = false }: CanvasEffectOptions,
): CanvasEffectHandle {
  const canvas = document.createElement('canvas');
  canvas.className = 'rd-opening-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.round(width * dpr));
  canvas.height = Math.max(1, Math.round(height * dpr));
  canvas.style.width = `${width}px`;
  canvas.style.height = `${height}px`;
  host.append(canvas);

  const ctx = typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  if (!ctx || typeof window.requestAnimationFrame !== 'function') {
    canvas.remove();
    return { finished: Promise.resolve(), stop: () => undefined };
  }

  const accent = accentColorOf(host);
  const spread = compact ? 0.65 : 1;
  const sizeScale = compact ? 1.15 : 1;
  const durationMs = {
    confetti: OPENING.confettiMs,
    sparkles: OPENING.sparklesMs,
    hearts: OPENING.heartsMs,
    petals: OPENING.petalsMs,
  }[kind];

  let confetti: ConfettiPiece[] = [];
  let sparkles: SparklePiece[] = [];
  let hearts: HeartPiece[] = [];
  let petals: PetalPiece[] = [];

  if (kind === 'confetti') {
    const palette = [accent, '#f59e0b', '#38bdf8', '#34d399', '#f472b6', '#a78bfa', '#fb7185', '#fde047'];
    const count = compact ? 42 : 60;
    confetti = Array.from({ length: count }, (_, i) => {
      // Fan upward for two thirds of the pieces and scatter all around for the rest.
      const angle = i % 3 === 0 ? randomBetween(0, Math.PI * 2) : randomBetween(-Math.PI * 0.92, -Math.PI * 0.08);
      const speed = randomBetween(220, 680) * spread;
      const shape = i % 7 === 0 ? 'dot' : i % 3 === 0 ? 'ribbon' : 'rect';
      return {
        x: origin.x + randomBetween(-8, 8),
        y: origin.y + randomBetween(-8, 8),
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 90 * spread,
        w: (shape === 'ribbon' ? randomBetween(11, 16) : randomBetween(7, 11)) * sizeScale,
        h: (shape === 'ribbon' ? randomBetween(3.5, 5) : randomBetween(5, 8)) * sizeScale,
        shape,
        color: i % 5 === 0 ? accent : pick(palette),
        angle: randomBetween(0, Math.PI * 2),
        spin: randomBetween(-9, 9),
        tumble: randomBetween(0, Math.PI * 2),
        tumbleSpeed: randomBetween(8, 16),
        swayAmp: randomBetween(14, 40) * spread,
        swayFreq: randomBetween(3, 6),
        swayPhase: randomBetween(0, Math.PI * 2),
        lifeMs: randomBetween(durationMs * 0.72, durationMs),
      };
    });
  } else if (kind === 'sparkles') {
    const palette = [accent, '#f6c945', '#ffe58f', '#fffdf5', '#f9a8d4'];
    const count = compact ? 30 : 42;
    sparkles = Array.from({ length: count }, (_, i) => {
      const angle = (i / count) * Math.PI * 2 + randomBetween(-0.22, 0.22);
      const speed = randomBetween(75, 360) * spread;
      const kindStar = i % 3 === 0 ? 'glint' : 'star';
      return {
        x: origin.x + randomBetween(-14, 14) * spread,
        y: origin.y + randomBetween(-14, 14) * spread,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 24 * spread,
        radius: (kindStar === 'star' ? randomBetween(8, 18) : randomBetween(2.5, 4.8)) * sizeScale,
        kind: kindStar,
        color: i % 4 === 0 ? accent : pick(palette),
        rotation: randomBetween(-0.35, 0.35),
        spin: randomBetween(-1.4, 1.4),
        delayMs: i < count * 0.45 ? 0 : randomBetween(40, 210),
        lifeMs: randomBetween(durationMs * 0.65, durationMs),
        twinkleFreq: randomBetween(7, 13),
        twinklePhase: randomBetween(0, Math.PI * 2),
      };
    });
  } else if (kind === 'petals') {
    // Petals fall over the whole surface rather than from the press, so speeds are a share of its height.
    const palette = [accent, '#f9a8d4', '#f472b6', '#fda4af', '#fb7185', '#f5b8c8'];
    const count = compact ? 20 : 30;
    petals = Array.from({ length: count }, (_, i) => ({
      x: randomBetween(-0.05, 0.95) * width,
      y: randomBetween(-0.12, 0.55) * height,
      vx: randomBetween(0.04, 0.12) * width,
      vy: randomBetween(0.14, 0.26) * height,
      length: randomBetween(12, 20) * sizeScale,
      color: i % 4 === 0 ? accent : pick(palette),
      angle: randomBetween(0, Math.PI * 2),
      spin: randomBetween(-2.2, 2.2),
      flip: randomBetween(0, Math.PI * 2),
      flipSpeed: randomBetween(3, 6),
      swayAmp: randomBetween(0.03, 0.07) * width,
      swayFreq: randomBetween(2, 3.6),
      swayPhase: randomBetween(0, Math.PI * 2),
      delayMs: i < count * 0.5 ? 0 : randomBetween(40, 320),
      lifeMs: randomBetween(durationMs * 0.7, durationMs),
    }));
  } else {
    const palette = [accent, '#f43f5e', '#fb7185', '#f472b6', '#fda4af', '#e11d48'];
    const count = compact ? 18 : 26;
    hearts = Array.from({ length: count }, (_, i) => {
      const angle = randomBetween(-Math.PI * 0.88, -Math.PI * 0.12);
      const speed = randomBetween(90, 290) * spread;
      return {
        x: origin.x + randomBetween(-22, 22) * spread,
        y: origin.y + randomBetween(-12, 16) * spread,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 40 * spread,
        size: randomBetween(11, 23) * sizeScale,
        color: i % 3 === 0 ? accent : pick(palette),
        outline: i % 5 === 0,
        swayAmp: randomBetween(18, 46) * spread,
        swayFreq: randomBetween(2.4, 4.6),
        swayPhase: randomBetween(0, Math.PI * 2),
        tiltAmp: randomBetween(0.14, 0.32),
        delayMs: i < count * 0.4 ? 0 : randomBetween(30, 220),
        lifeMs: randomBetween(durationMs * 0.72, durationMs),
      };
    });
  }

  let rafId = 0;
  let stopped = false;
  let startTime: number | null = null;
  let lastTime: number | null = null;
  let resolveDone!: () => void;
  const finished = new Promise<void>((resolve) => {
    resolveDone = resolve;
  });

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (rafId && typeof window.cancelAnimationFrame === 'function') window.cancelAnimationFrame(rafId);
    canvas.remove();
    resolveDone();
  };

  const step = (now: number) => {
    if (stopped) return;
    if (!host.isConnected) {
      stop();
      return;
    }
    if (startTime === null) {
      startTime = now;
      lastTime = now;
    }
    const elapsed = now - startTime;
    const dt = Math.min((now - (lastTime ?? now)) / 1000, 0.05);
    lastTime = now;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    if (kind === 'confetti') {
      const gravity = 640 * spread;
      const drag = Math.pow(0.16, dt);
      for (const p of confetti) {
        if (elapsed >= p.lifeMs) continue;
        p.vx *= drag;
        p.vy = p.vy * drag + gravity * dt;
        const tSec = elapsed / 1000;
        p.x += (p.vx + Math.sin(tSec * p.swayFreq + p.swayPhase) * p.swayAmp) * dt;
        p.y += p.vy * dt;
        p.angle += p.spin * dt;
        p.tumble += p.tumbleSpeed * dt;

        const progress = elapsed / p.lifeMs;
        const alpha = progress < 0.62 ? 1 : Math.max(0, 1 - (progress - 0.62) / 0.38);
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        ctx.scale(1, Math.max(0.18, Math.abs(Math.cos(p.tumble))));
        ctx.fillStyle = p.color;
        if (p.shape === 'dot') {
          ctx.beginPath();
          ctx.arc(0, 0, p.w * 0.38, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        }
        ctx.restore();
      }
    } else if (kind === 'sparkles') {
      // Soft central glint halo that blossoms and fades quickly behind the stars.
      const haloProgress = elapsed / 380;
      if (haloProgress < 1) {
        const haloRadius = (40 + haloProgress * 140) * spread;
        const haloAlpha = (1 - haloProgress) * 0.32;
        const grad = ctx.createRadialGradient(origin.x, origin.y, 0, origin.x, origin.y, haloRadius);
        grad.addColorStop(0, accent);
        grad.addColorStop(1, 'transparent');
        ctx.save();
        ctx.globalAlpha = haloAlpha;
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(origin.x, origin.y, haloRadius, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      const drag = Math.pow(0.14, dt);
      for (const s of sparkles) {
        const local = elapsed - s.delayMs;
        if (local <= 0 || local >= s.lifeMs) continue;
        s.vx *= drag;
        s.vy *= drag;
        s.x += s.vx * dt;
        s.y += s.vy * dt;
        s.rotation += s.spin * dt;

        const progress = local / s.lifeMs;
        const fadeIn = Math.min(1, local / 110);
        const fadeOut = progress < 0.55 ? 1 : Math.max(0, 1 - (progress - 0.55) / 0.45);
        const twinkle = 0.65 + 0.35 * Math.sin((local / 1000) * s.twinkleFreq + s.twinklePhase);
        const scale = (0.35 + 0.65 * fadeIn) * (0.78 + 0.28 * twinkle) * (1 - progress * 0.25);

        ctx.save();
        ctx.globalAlpha = fadeIn * fadeOut * twinkle;
        ctx.translate(s.x, s.y);
        ctx.rotate(s.rotation);
        ctx.fillStyle = s.color;
        if (s.kind === 'star') {
          drawSparkle(ctx, s.radius * scale);
          ctx.fill();
        } else {
          ctx.beginPath();
          ctx.arc(0, 0, s.radius * scale, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }
    } else if (kind === 'petals') {
      for (const p of petals) {
        const local = elapsed - p.delayMs;
        if (local <= 0 || local >= p.lifeMs) continue;
        const tSec = local / 1000;
        p.x += (p.vx + Math.sin(tSec * p.swayFreq + p.swayPhase) * p.swayAmp) * dt;
        p.y += p.vy * dt;
        p.angle += p.spin * dt;
        p.flip += p.flipSpeed * dt;

        const progress = local / p.lifeMs;
        const fadeIn = Math.min(1, local / 180);
        const fadeOut = progress < 0.6 ? 1 : Math.max(0, 1 - (progress - 0.6) / 0.4);

        ctx.save();
        ctx.globalAlpha = fadeIn * fadeOut * 0.9;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.angle);
        // Squashing one axis with the flip reads as the petal turning over in the air.
        ctx.scale(Math.max(0.2, Math.abs(Math.cos(p.flip))), 1);
        drawPetal(ctx, p.length);
        ctx.fillStyle = p.color;
        ctx.fill();
        ctx.restore();
      }
    } else {
      const buoyancy = -135 * spread;
      const drag = Math.pow(0.28, dt);
      for (const h of hearts) {
        const local = elapsed - h.delayMs;
        if (local <= 0 || local >= h.lifeMs) continue;
        h.vx *= drag;
        h.vy = h.vy * drag + buoyancy * dt;
        const tSec = local / 1000;
        h.x += (h.vx + Math.sin(tSec * h.swayFreq + h.swayPhase) * h.swayAmp) * dt;
        h.y += h.vy * dt;

        const progress = local / h.lifeMs;
        const pop = Math.min(1, local / 160);
        const easePop = 1 - Math.pow(1 - pop, 3);
        const fadeOut = progress < 0.58 ? 1 : Math.max(0, 1 - (progress - 0.58) / 0.42);
        const tilt = Math.sin(tSec * h.swayFreq + h.swayPhase) * h.tiltAmp;

        ctx.save();
        ctx.globalAlpha = fadeOut * 0.92;
        ctx.translate(h.x, h.y);
        ctx.rotate(tilt);
        ctx.scale(0.35 + 0.65 * easePop, 0.35 + 0.65 * easePop);
        drawHeart(ctx, h.size);
        if (h.outline) {
          ctx.strokeStyle = h.color;
          ctx.lineWidth = compact ? 2.4 : 2;
          ctx.stroke();
        } else {
          ctx.fillStyle = h.color;
          ctx.fill();
        }
        ctx.restore();
      }
    }

    if (elapsed >= durationMs) {
      stop();
      return;
    }
    rafId = window.requestAnimationFrame(step);
  };

  rafId = window.requestAnimationFrame(step);
  return { finished, stop };
}

/** Appends and animates the soft accent wash disc used by the `bloom` opening. */
function runBloomWash(
  host: HTMLElement,
  origin: Point,
  width: number,
  height: number,
): { animation: Animation; cleanup: () => void } {
  // Far enough to reach the furthest corner of the surface from the touch point.
  const reach = Math.hypot(Math.max(origin.x, width - origin.x), Math.max(origin.y, height - origin.y));
  const bloom = document.createElement('div');
  bloom.className = 'rd-bloom';
  bloom.setAttribute('aria-hidden', 'true');
  bloom.style.left = `${origin.x - BLOOM_SIZE / 2}px`;
  bloom.style.top = `${origin.y - BLOOM_SIZE / 2}px`;
  bloom.style.width = `${BLOOM_SIZE}px`;
  bloom.style.height = `${BLOOM_SIZE}px`;
  host.append(bloom);
  const end = (2 * reach) / BLOOM_SIZE;
  const animation = bloom.animate(
    [
      { opacity: 0, transform: 'scale(0.1)' },
      { opacity: 1, offset: 0.2 },
      { opacity: 0, transform: `scale(${end})` },
    ],
    { duration: OPENING.bloomMs, easing: BLOOM_EASE, fill: 'forwards' },
  );
  return { animation, cleanup: () => bloom.remove() };
}

/**
 * Plays the opening and returns a promise that settles when it has finished,
 * whether by running out or by the reader cutting it short.
 */
export function playOpening({
  closed,
  note,
  bloomHost,
  origin,
  opening = DEFAULT_OPENING_ID,
  signal,
}: OpeningParts): Promise<void> {
  if (typeof note.animate !== 'function' || signal?.aborted) return Promise.resolve();
  const reduce = prefersReducedMotion();
  const width = window.innerWidth;
  const height = window.innerHeight;
  const from = origin ?? { x: width / 2, y: height / 2 };
  const animations: Animation[] = [];
  const cleanups: (() => void)[] = [];
  const extraPromises: Promise<void>[] = [];
  const stopExtra: (() => void)[] = [];
  const closedCard =
    closed && typeof closed.querySelector === 'function'
      ? (closed.querySelector<HTMLElement>('.rd-card') ?? closed)
      : closed;

  if (reduce) {
    if (closed) {
      animations.push(closed.animate([{ opacity: 1 }, { opacity: 0 }], { duration: OPENING.fadeMs, fill: 'forwards' }));
    }
    animations.push(
      note.animate([{ opacity: 0 }, { opacity: 1 }], { duration: OPENING.fadeMs, easing: 'ease', fill: 'backwards' }),
    );
  } else if (opening === 'unfold') {
    if (closedCard) {
      // The card hinges at its own top edge, as folded paper would; the overlay around it is a full-screen box.
      closedCard.style.transformOrigin = '50% 0%';
      animations.push(
        closedCard.animate(
          [
            { opacity: 1, transform: 'perspective(1100px) rotateX(0deg) translateY(0px) scale(1)' },
            { opacity: 0, transform: 'perspective(1100px) rotateX(18deg) translateY(-28px) scale(0.96)' },
          ],
          { duration: OPENING.unfoldClosedMs, easing: EASE_OUT, fill: 'forwards' },
        ),
      );
    }

    note.style.transformOrigin = '50% 0%';
    animations.push(
      note.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 220,
        delay: 70,
        easing: EASE_OUT,
        fill: 'backwards',
      }),
      note.animate(
        [{ transform: 'perspective(1200px) translateY(22px) rotateX(-6deg) scale(0.985)' }, { transform: 'none' }],
        {
          duration: OPENING.settleMs,
          delay: 70,
          easing: EASE_OUT,
          fill: 'backwards',
        },
      ),
    );
  } else {
    const box = note.getBoundingClientRect();
    note.style.transformOrigin = `${from.x - box.left}px ${from.y - box.top}px`;

    if (opening === 'bloom') {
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
      const wash = runBloomWash(bloomHost, from, width, height);
      animations.push(wash.animation);
      cleanups.push(wash.cleanup);
    } else if (opening === 'confetti') {
      if (closed) {
        closed.style.transformOrigin = `${from.x}px ${from.y}px`;
        animations.push(
          closed.animate(
            [
              { opacity: 1, transform: 'none' },
              { opacity: 0, transform: 'translateY(-8px) scale(1.03)' },
            ],
            { duration: OPENING.closedMs, easing: BLOOM_EASE, fill: 'forwards' },
          ),
        );
      }
      animations.push(
        note.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: 220,
          delay: 80,
          easing: EASE_OUT,
          fill: 'backwards',
        }),
        note.animate([{ transform: 'translateY(16px) scale(0.97)' }, { transform: 'none' }], {
          duration: 480,
          delay: 80,
          easing: EASE_OUT,
          fill: 'backwards',
        }),
      );
      const particles = runCanvasEffect(bloomHost, 'confetti', from, { width, height });
      extraPromises.push(particles.finished);
      stopExtra.push(particles.stop);
    } else if (opening === 'sparkles') {
      if (closed) {
        closed.style.transformOrigin = `${from.x}px ${from.y}px`;
        animations.push(
          closed.animate(
            [
              { opacity: 1, transform: 'none', filter: 'blur(0px)' },
              { opacity: 0, transform: 'scale(1.02)', filter: 'blur(2px)' },
            ],
            { duration: OPENING.closedMs, easing: BLOOM_EASE, fill: 'forwards' },
          ),
        );
      }
      animations.push(
        note.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: OPENING.inkMs,
          delay: 85,
          easing: EASE_OUT,
          fill: 'backwards',
        }),
        note.animate([{ transform: 'translateY(10px) scale(0.985)' }, { transform: 'none' }], {
          duration: 500,
          delay: 85,
          easing: EASE_OUT,
          fill: 'backwards',
        }),
      );
      const particles = runCanvasEffect(bloomHost, 'sparkles', from, { width, height });
      extraPromises.push(particles.finished);
      stopExtra.push(particles.stop);
    } else if (opening === 'petals') {
      if (closed) {
        closed.style.transformOrigin = `${from.x}px ${from.y}px`;
        animations.push(
          closed.animate(
            [
              { opacity: 1, transform: 'none' },
              { opacity: 0, transform: 'translateY(6px) scale(0.985)' },
            ],
            { duration: OPENING.closedMs, easing: BLOOM_EASE, fill: 'forwards' },
          ),
        );
      }
      // The note drifts down into place from just above, the way the petals around it fall.
      animations.push(
        note.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: OPENING.inkMs,
          delay: OPENING.noteDelayMs,
          easing: EASE_OUT,
          fill: 'backwards',
        }),
        note.animate([{ transform: 'translateY(-12px) scale(0.985)' }, { transform: 'none' }], {
          duration: OPENING.settleMs,
          delay: OPENING.noteDelayMs,
          easing: EASE_OUT,
          fill: 'backwards',
        }),
      );
      const particles = runCanvasEffect(bloomHost, 'petals', from, { width, height });
      extraPromises.push(particles.finished);
      stopExtra.push(particles.stop);
    } else {
      // hearts
      if (closed) {
        closed.style.transformOrigin = `${from.x}px ${from.y}px`;
        animations.push(
          closed.animate(
            [
              { opacity: 1, transform: 'none' },
              { opacity: 0, transform: 'translateY(-6px) scale(1.02)' },
            ],
            { duration: 190, easing: BLOOM_EASE, fill: 'forwards' },
          ),
        );
      }
      animations.push(
        note.animate([{ opacity: 0 }, { opacity: 1 }], {
          duration: OPENING.inkMs,
          delay: OPENING.noteDelayMs,
          easing: EASE_OUT,
          fill: 'backwards',
        }),
        note.animate([{ transform: 'translateY(12px) scale(0.985)' }, { transform: 'none' }], {
          duration: OPENING.settleMs,
          delay: OPENING.noteDelayMs,
          easing: EASE_OUT,
          fill: 'backwards',
        }),
      );
      const particles = runCanvasEffect(bloomHost, 'hearts', from, { width, height });
      extraPromises.push(particles.finished);
      stopExtra.push(particles.stop);
    }
  }

  const events = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
  const finish = () => {
    for (const animation of animations) animation.finish();
    for (const stop of stopExtra) stop();
  };
  for (const type of events) window.addEventListener(type, finish, { passive: true, once: true });
  signal?.addEventListener('abort', finish, { once: true });

  return Promise.all([
    ...animations.map((animation) => animation.finished.catch(() => undefined)),
    ...extraPromises,
  ]).then(() => {
    for (const type of events) window.removeEventListener(type, finish);
    signal?.removeEventListener('abort', finish);
    for (const cleanup of cleanups) cleanup();
    note.style.transformOrigin = '';
    if (closed) closed.style.transformOrigin = '';
    if (closedCard) closedCard.style.transformOrigin = '';
  });
}

/**
 * Plays a quick, self-contained preview of `opening` inside the Send sheet's
 * miniature `NoteThumbnail`, and returns a cleanup function that cancels it at
 * once if the writer switches options or closes the sheet.
 */
export function playThumbnailOpening({
  host,
  card,
  opening,
  width,
  height,
  origin,
}: ThumbnailOpeningParts): () => void {
  const animations: Animation[] = [];
  const cleanups: (() => void)[] = [];
  let cancelled = false;

  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    for (const animation of animations) animation.cancel();
    for (const cleanup of cleanups) cleanup();
    if (card) card.style.transformOrigin = '';
  };

  if (prefersReducedMotion()) {
    if (card && typeof card.animate === 'function') {
      const anim = card.animate([{ opacity: 1 }, { opacity: 0.55, offset: 0.45 }, { opacity: 1 }], {
        duration: 260,
        easing: 'ease',
      });
      animations.push(anim);
    }
    return cancel;
  }

  if (opening === 'bloom') {
    if (typeof host.animate === 'function') {
      const wash = runBloomWash(host, origin, width, height);
      animations.push(wash.animation);
      cleanups.push(wash.cleanup);
      void wash.animation.finished.catch(() => undefined).then(() => {
        if (!cancelled) wash.cleanup();
      });
    }
    if (card && typeof card.animate === 'function') {
      card.style.transformOrigin = '50% 50%';
      animations.push(
        card.animate(
          [
            { transform: 'none', filter: 'blur(0px)' },
            { transform: 'scale(1.03)', filter: 'blur(2px)', offset: 0.35 },
            { transform: 'none', filter: 'blur(0px)' },
          ],
          { duration: 540, easing: EASE_OUT },
        ),
      );
    }
  } else if (opening === 'unfold') {
    if (card && typeof card.animate === 'function') {
      card.style.transformOrigin = '50% 0%';
      animations.push(
        card.animate(
          [
            { transform: 'perspective(900px) rotateX(0deg) translateY(0px)', opacity: 1 },
            { transform: 'perspective(900px) rotateX(24deg) translateY(-20px) scale(0.95)', opacity: 0.25, offset: 0.42 },
            { transform: 'perspective(900px) rotateX(0deg) translateY(0px)', opacity: 1 },
          ],
          { duration: 640, easing: EASE_OUT },
        ),
      );
    }
  } else {
    const particles = runCanvasEffect(host, opening, origin, { width, height, compact: true });
    cleanups.push(particles.stop);
    if (card && typeof card.animate === 'function') {
      card.style.transformOrigin = '50% 50%';
      animations.push(
        card.animate(
          [{ transform: 'none' }, { transform: 'translateY(-6px) scale(1.02)', offset: 0.3 }, { transform: 'none' }],
          { duration: 460, easing: EASE_OUT },
        ),
      );
    }
  }

  return cancel;
}
