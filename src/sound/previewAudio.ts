/**
 * Plays one 30-second preview at a time through an `<audio>` element, with a
 * gentle fade in at the start and out at the end, and reports what it is
 * doing to whoever draws the controls.
 *
 * The audio is streamed by the browser straight from Apple's audio host and
 * never stored by us. `play` must be called from inside the reader's press
 * the first time: browsers, Safari above all, let an element make sound only
 * once a press has started it, and from then on the same element may be
 * played again, or given a new source, without one.
 */

export type PreviewPhase =
  /** Nothing requested yet. */
  | 'idle'
  /** Play was requested and sound has not started; the file may still be arriving. */
  | 'starting'
  | 'playing'
  | 'paused'
  /** The preview played to its end. */
  | 'ended'
  /** The browser refused to start without a press. */
  | 'blocked'
  /** The preview could not be loaded, even after looking it up again. */
  | 'failed';

/** How long the sound takes to rise to full volume after it starts. */
export const FADE_IN_MS = 1200;
/** How long before the end of the preview the sound starts to fall away. */
export const FADE_OUT_S = 2;

/**
 * The volume at a moment of playback: rising over `FADE_IN_MS` from the
 * start of this play, and falling over the last `FADE_OUT_S` of the preview,
 * on an ease that sounds even to the ear.
 */
export function fadeVolume(sinceStartMs: number, remainingS: number): number {
  const rise = Math.min(1, Math.max(0, sinceStartMs / FADE_IN_MS));
  const fall = Number.isFinite(remainingS) ? Math.min(1, Math.max(0, remainingS / FADE_OUT_S)) : 1;
  const level = Math.min(rise, fall);
  return level * level;
}

/** A silent WAV of a few samples, played inside a press to unlock an element whose song is not known yet. */
const SILENCE =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBAAAAABAAEAESsAACJWAAACABAAZGF0YQQAAAAAAAAA';

let shared: HTMLAudioElement | null = null;

/** The page's one audio element for a note's song. */
export function sharedAudioElement(): HTMLAudioElement {
  if (!shared) {
    shared = new Audio();
    shared.preload = 'auto';
  }
  return shared;
}

/**
 * Lets the page's audio element play later without a press. Call it inside a
 * press whose result, such as an accepted passcode, arrives only after the
 * press has ended. It plays a moment of silence that needs no network.
 */
export function unlockAudio(): void {
  const el = sharedAudioElement();
  if (el.currentSrc && !el.currentSrc.startsWith('data:')) return;
  el.src = SILENCE;
  void el.play().catch(() => {});
}

/** True when the browser honours a page's volume changes; iOS keeps media at the device's volume. */
function volumeIsSettable(el: HTMLAudioElement): boolean {
  const before = el.volume;
  try {
    el.volume = 0.5;
    const settable = Math.abs(el.volume - 0.5) < 0.01;
    el.volume = before;
    return settable;
  } catch {
    return false;
  }
}

export interface PreviewAudioEvents {
  phase: (phase: PreviewPhase) => void;
  /** How far through the preview playback is, from 0 to 1, every frame while it plays. */
  progress?: (fraction: number) => void;
}

export class PreviewAudio {
  private phase: PreviewPhase = 'idle';
  private frame = 0;
  private startedAt = 0;
  private readonly fades: boolean;
  private readonly off: () => void;
  /** Finds a fresh preview address when the current one fails, once per source. */
  private recover: (() => Promise<string | null>) | null = null;

  constructor(
    readonly el: HTMLAudioElement,
    private readonly events: PreviewAudioEvents,
  ) {
    this.fades = volumeIsSettable(el);
    const on = (type: string, handler: () => void) => {
      el.addEventListener(type, handler);
      return () => el.removeEventListener(type, handler);
    };
    const offs = [
      on('playing', () => {
        if (this.isSilence()) return;
        this.startedAt = performance.now();
        this.set('playing');
        this.stopTicking();
        this.tick();
      }),
      on('pause', () => {
        // Only a pause from outside, such as the system's media controls, arrives while playing; a new source
        // pauses the element too, but by then the phase is already `starting`.
        if (this.isSilence() || el.ended || this.phase !== 'playing') return;
        this.stopTicking();
        this.set('paused');
      }),
      on('ended', () => {
        if (this.isSilence()) return;
        this.stopTicking();
        this.events.progress?.(1);
        this.set('ended');
      }),
      on('error', () => {
        if (this.isSilence()) return;
        void this.onError();
      }),
    ];
    this.off = () => offs.forEach((remove) => remove());
  }

  current(): PreviewPhase {
    return this.phase;
  }

  /** The source this player is playing, or '' for none. */
  source(): string {
    return this.isSilence() ? '' : this.el.currentSrc || this.el.getAttribute('src') || '';
  }

  /**
   * Plays `url` from where it was paused, or from the start when it ended or
   * is new. `recover` is asked once for a fresh address if this one fails.
   */
  play(url: string, recover?: () => Promise<string | null>): void {
    const el = this.el;
    if (this.source() !== url) {
      this.recover = recover ?? null;
      el.src = url;
      this.events.progress?.(0);
    } else if (this.phase === 'ended' || el.ended) {
      el.currentTime = 0;
      this.events.progress?.(0);
    }
    if (this.fades) el.volume = 0;
    this.set('starting');
    this.start();
  }

  pause(): void {
    this.el.pause();
    this.stopTicking();
    if (this.phase === 'starting' || this.phase === 'playing') this.set('paused');
  }

  /** Stops, lets go of the file, and stops listening. */
  destroy(): void {
    this.stopTicking();
    this.off();
    this.el.pause();
    this.el.removeAttribute('src');
    this.el.load();
  }

  private start(): void {
    this.el.play().catch((error: unknown) => {
      if (this.phase !== 'starting') return;
      if (error instanceof DOMException && error.name === 'NotAllowedError') this.set('blocked');
      // Any other refusal is a failure to load, which the `error` event handles.
    });
  }

  private isSilence(): boolean {
    return (this.el.currentSrc || this.el.getAttribute('src') || '').startsWith('data:');
  }

  private async onError(): Promise<void> {
    this.stopTicking();
    const recover = this.recover;
    this.recover = null;
    const fresh = recover ? await recover().catch(() => null) : null;
    if (fresh && fresh !== this.source()) {
      this.el.src = fresh;
      if (this.fades) this.el.volume = 0;
      this.set('starting');
      this.start();
      return;
    }
    this.set('failed');
  }

  private set(phase: PreviewPhase): void {
    if (phase === this.phase) return;
    this.phase = phase;
    this.events.phase(phase);
  }

  private tick = (): void => {
    const el = this.el;
    const remaining = el.duration - el.currentTime;
    if (this.fades) el.volume = fadeVolume(performance.now() - this.startedAt, remaining);
    if (Number.isFinite(el.duration) && el.duration > 0) this.events.progress?.(el.currentTime / el.duration);
    this.frame = requestAnimationFrame(this.tick);
  };

  private stopTicking(): void {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
  }
}
