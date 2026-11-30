/**
 * The reader's soundtrack as a state machine, separate from the provider
 * player that actually makes the sound.
 *
 * `phase` is what the reader's control shows; `wantsPlay` remembers a request
 * to play made before the provider's player was ready, so the opening press
 * still starts the song once the player has loaded. Provider reports
 * (`playing`, `paused`) always win over what was requested, because the
 * provider's own controls can change playback too.
 */

export type PlayerPhase =
  /** The provider's script or player is still loading. */
  | 'loading'
  /** Ready and silent, never started. */
  | 'idle'
  /** Play was requested and the provider has not yet reported sound. */
  | 'starting'
  | 'playing'
  | 'paused'
  /** The browser or provider refused to start; the reader can press the provider's own player. */
  | 'blocked'
  /** No controllable player: the script failed to load or the song cannot be played. */
  | 'failed';

export interface PlayerState {
  phase: PlayerPhase;
  wantsPlay: boolean;
}

export type PlayerEvent =
  | { type: 'ready' }
  | { type: 'playRequested' }
  | { type: 'pauseRequested' }
  | { type: 'playing' }
  | { type: 'paused' }
  | { type: 'blocked' }
  | { type: 'failed' };

export function initialPlayerState(startPlaying: boolean): PlayerState {
  return { phase: 'loading', wantsPlay: startPlaying };
}

export function playerReducer(state: PlayerState, event: PlayerEvent): PlayerState {
  if (state.phase === 'failed') return state;
  switch (event.type) {
    case 'failed':
      return { phase: 'failed', wantsPlay: false };

    case 'ready':
      if (state.phase !== 'loading') return state;
      return state.wantsPlay ? { phase: 'starting', wantsPlay: true } : { phase: 'idle', wantsPlay: false };

    case 'playRequested':
      if (state.phase === 'loading') return { ...state, wantsPlay: true };
      if (state.phase === 'playing' || state.phase === 'starting') return state;
      return { phase: 'starting', wantsPlay: true };

    case 'pauseRequested':
      if (state.phase === 'loading') return { ...state, wantsPlay: false };
      if (state.phase === 'playing' || state.phase === 'starting') return { phase: 'paused', wantsPlay: false };
      return state;

    case 'playing':
      return { phase: 'playing', wantsPlay: true };

    case 'paused':
      // Players report themselves paused while a requested start is still buffering; only the start timing out ends it.
      if (state.phase === 'starting' || state.phase === 'loading') return state;
      if (state.phase === 'playing') return { phase: 'paused', wantsPlay: false };
      return state;

    case 'blocked':
      if (state.phase !== 'starting') return state;
      return { phase: 'blocked', wantsPlay: false };
  }
}

/** True when the control should offer to pause: sound is playing or about to. */
export function isSounding(state: PlayerState): boolean {
  return state.phase === 'playing' || state.phase === 'starting' || (state.phase === 'loading' && state.wantsPlay);
}
