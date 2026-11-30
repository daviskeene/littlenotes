import { describe, expect, it } from 'vitest';
import { initialPlayerState, isSounding, playerReducer, type PlayerEvent, type PlayerState } from './playerState';

function run(state: PlayerState, ...events: PlayerEvent['type'][]): PlayerState {
  return events.reduce((current, type) => playerReducer(current, { type } as PlayerEvent), state);
}

describe('playerReducer', () => {
  it('starts the song once the player is ready when the opening asked for it', () => {
    const state = run(initialPlayerState(true), 'ready');
    expect(state.phase).toBe('starting');
    expect(run(state, 'playing').phase).toBe('playing');
  });

  it('stays silent when ready without a request', () => {
    expect(run(initialPlayerState(false), 'ready')).toEqual({ phase: 'idle', wantsPlay: false });
  });

  it('remembers a pause pressed while still loading', () => {
    const state = run(initialPlayerState(true), 'pauseRequested', 'ready');
    expect(state.phase).toBe('idle');
    expect(isSounding(state)).toBe(false);
  });

  it('ignores paused reports while a start is buffering, and blocks only on timeout', () => {
    const starting = run(initialPlayerState(true), 'ready', 'paused');
    expect(starting.phase).toBe('starting');
    const blocked = run(starting, 'blocked');
    expect(blocked).toEqual({ phase: 'blocked', wantsPlay: false });
    expect(run(blocked, 'playRequested').phase).toBe('starting');
  });

  it('follows the provider when the reader uses its own controls', () => {
    const blocked = run(initialPlayerState(true), 'ready', 'blocked');
    expect(run(blocked, 'playing').phase).toBe('playing');
    expect(run(blocked, 'playing', 'paused').phase).toBe('paused');
    expect(run(initialPlayerState(false), 'ready', 'playing').phase).toBe('playing');
  });

  it('pauses and resumes from the control', () => {
    const playing = run(initialPlayerState(true), 'ready', 'playing');
    const paused = run(playing, 'pauseRequested');
    expect(paused).toEqual({ phase: 'paused', wantsPlay: false });
    expect(run(paused, 'playRequested', 'playing').phase).toBe('playing');
    expect(run(playing, 'blocked').phase).toBe('playing');
  });

  it('stays failed whatever happens next', () => {
    const failed = run(initialPlayerState(true), 'failed');
    expect(failed).toEqual({ phase: 'failed', wantsPlay: false });
    expect(run(failed, 'ready', 'playRequested', 'playing')).toEqual(failed);
  });

  it('reports sound for playing, starting and a pending start', () => {
    expect(isSounding(initialPlayerState(true))).toBe(true);
    expect(isSounding(initialPlayerState(false))).toBe(false);
    expect(isSounding(run(initialPlayerState(true), 'ready'))).toBe(true);
    expect(isSounding(run(initialPlayerState(true), 'ready', 'blocked'))).toBe(false);
  });
});
