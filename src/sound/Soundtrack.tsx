import { useEffect, useImperativeHandle, useReducer, useRef, useState, type Ref } from 'react';
import { PauseIcon } from '@phosphor-icons/react/dist/csr/Pause';
import { PlayIcon } from '@phosphor-icons/react/dist/csr/Play';
import { ICON_SIZE } from '../ui/icons';
import { copy } from '../copy';
import type { EmbedAttrs, SoundtrackAttrs } from '../core/model';
import { isEmbedSoundtrack } from '../letter/embeds';
import { isPreviewSong } from '../letter/previewSong';
import { fetchSongMetadata, type SongMetadata } from './metadata';
import { initialPlayerState, isSounding, playerReducer, type PlayerEvent } from './playerState';
import { PreviewPlayer } from './PreviewPlayer';
import { mountSoundtrack, type SoundController } from './providers';
import './sound.css';

/**
 * How long a requested start may go without the provider reporting sound
 * before it counts as refused. Browsers that refuse scripted playback, such as
 * Safari for a frame from another site, usually report nothing at all.
 */
const START_TIMEOUT_MS = 6000;

/**
 * How far above the screen the provider's player still counts as on screen,
 * so the floating player disappears before the provider's player can slide
 * under it: nothing may ever cover any part of the provider's player.
 */
const CLEARANCE_PX = 96;

export interface SoundtrackHandle {
  /**
   * Starts the song. Call it synchronously from the reader's press: browsers
   * allow sound only while that gesture is fresh, and Safari only lets it
   * reach a provider frame that had already loaded when the press happened.
   */
  start: () => void;
}

export interface SoundtrackProps {
  soundtrack: SoundtrackAttrs;
  /**
   * False while the note is still closed: the provider's player loads out of
   * sight so the opening press can start it at once. When the player first
   * mounts with the note already open (a passcode note, whose song is only
   * known after the press), it starts as soon as it is ready.
   */
  opened: boolean;
  /**
   * False keeps a player that mounts already open from starting by itself,
   * for pages that show players side by side, such as the styleguide.
   */
  autoStart?: boolean;
  ref?: Ref<SoundtrackHandle>;
}

/**
 * A note's song on the reader's page.
 *
 * The provider's own player (Spotify's dark compact player, or the YouTube
 * frame at no less than YouTube's 200px minimum) is shown unaltered at the
 * top of the open note, framed in the chrome material. Spotify's widget terms
 * require the widget to be shown as provided and never obscured, and
 * YouTube's require a visible player of at least 200 by 200 pixels with
 * nothing drawn over it, so the provider's player is never hidden, shrunk or
 * covered once the note is open.
 *
 * Once the reader scrolls that player off the screen, a small floating player
 * in the chrome material takes over at the top: the song's title, artist and
 * artwork where the provider's oEmbed gives them, a quiet playing
 * indication, and one play and pause button that drives the provider's
 * player. It leaves before the provider's player comes back into view.
 *
 * An Apple preview song has no provider player at all: `PreviewPlayer`
 * plays it in the note's own small player instead. A song that is neither a
 * preview nor a single Spotify track or YouTube video renders nothing.
 */
export function Soundtrack({ soundtrack, ...props }: SoundtrackProps) {
  if (isPreviewSong(soundtrack)) return <PreviewPlayer song={soundtrack} {...props} />;
  if (!isEmbedSoundtrack(soundtrack)) return null;
  return <SoundtrackPlayer soundtrack={soundtrack} {...props} />;
}

function SoundtrackPlayer({
  soundtrack,
  opened,
  autoStart = true,
  ref,
}: Omit<SoundtrackProps, 'soundtrack'> & { soundtrack: EmbedAttrs }) {
  const [state, dispatch] = useReducer(playerReducer, opened && autoStart, initialPlayerState);
  const [onScreen, setOnScreen] = useState(true);
  const [metadata, setMetadata] = useState<SongMetadata | null>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const hostRef = useRef<HTMLDivElement>(null);
  const controllerRef = useRef<SoundController | null>(null);
  /** The latest state, for provider callbacks and the imperative handle, which outlive a render. */
  const stateRef = useRef(state);
  const readyRef = useRef(false);
  const { provider, src } = soundtrack;

  // Every event goes through here so `stateRef` is current before React re-renders.
  const send = (event: PlayerEvent) => {
    stateRef.current = playerReducer(stateRef.current, event);
    dispatch(event);
  };
  const sendRef = useRef(send);
  sendRef.current = send;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const title = copy.letter.embedTitle[provider === 'youtube' ? 'youtube' : 'spotify'];
    const controller = mountSoundtrack(host, { provider, src }, title, {
      ready: () => {
        readyRef.current = true;
        sendRef.current({ type: 'ready' });
        if (stateRef.current.phase === 'starting') controller.play();
      },
      playing: () => sendRef.current({ type: 'playing' }),
      paused: () => sendRef.current({ type: 'paused' }),
      blocked: () => sendRef.current({ type: 'blocked' }),
      failed: () => sendRef.current({ type: 'failed' }),
    });
    controllerRef.current = controller;
    return () => {
      controllerRef.current = null;
      readyRef.current = false;
      controller.destroy();
    };
  }, [provider, src]);

  // The title is asked for only once the note is open, so a closed note's page load carries nothing extra.
  useEffect(() => {
    if (!opened) return;
    let live = true;
    void fetchSongMetadata({ provider, src }).then((found) => {
      if (live) setMetadata(found);
    });
    return () => {
      live = false;
    };
  }, [opened, provider, src]);

  useEffect(() => {
    const card = cardRef.current;
    if (!opened || !card || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => setOnScreen(entry.isIntersecting), {
      rootMargin: `${CLEARANCE_PX}px 0px 0px 0px`,
    });
    observer.observe(card);
    return () => observer.disconnect();
  }, [opened]);

  const play = () => {
    sendRef.current({ type: 'playRequested' });
    // Called in the same task as the press, so the gesture still counts when the provider receives it.
    if (readyRef.current && stateRef.current.phase === 'starting') controllerRef.current?.play();
  };

  useImperativeHandle(ref, () => ({ start: play }), []);

  const { phase } = state;
  useEffect(() => {
    if (phase !== 'starting') return;
    const timer = window.setTimeout(() => sendRef.current({ type: 'blocked' }), START_TIMEOUT_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  const sounding = isSounding(state);
  const press = () => {
    if (sounding) {
      send({ type: 'pauseRequested' });
      controllerRef.current?.pause();
      return;
    }
    // A start the browser refused once may be refused again, so the provider's own player is brought back into view too.
    if (phase === 'blocked') {
      const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      cardRef.current?.scrollIntoView({ block: 'nearest', behavior: reduce ? 'auto' : 'smooth' });
    }
    play();
  };

  const floating = opened && phase !== 'failed' && !onScreen;
  const label = sounding ? copy.song.pause : copy.song.play;
  return (
    <>
      <div ref={cardRef} className={`pl-card pl-card--${provider}`} data-waiting={!opened || undefined} inert={!opened}>
        <div ref={hostRef} className="pl-host" />
      </div>
      {opened && phase !== 'failed' && (
        <div
          className="pl-mini"
          role="group"
          aria-label={copy.reader.songPlayerLabel}
          data-shown={floating}
          data-playing={phase === 'playing' || undefined}
          inert={!floating}
        >
          {metadata?.artwork && (
            <img className="pl-mini__art" src={metadata.artwork} alt="" referrerPolicy="no-referrer" />
          )}
          {metadata && (
            <span className="pl-mini__text">
              <span className="pl-mini__title">{metadata.title}</span>
              {metadata.artist && <span className="pl-mini__artist">{metadata.artist}</span>}
            </span>
          )}
          <span className="pl-mini__level" aria-hidden="true">
            <span />
            <span />
            <span />
          </span>
          <button
            type="button"
            className="pl-mini__toggle"
            data-sounding={sounding}
            aria-label={label}
            title={label}
            onClick={press}
          >
            <PauseIcon className="pl-mini__icon pl-mini__pause" size={ICON_SIZE.sm} aria-hidden="true" />
            <PlayIcon className="pl-mini__icon pl-mini__play" size={ICON_SIZE.sm} aria-hidden="true" />
          </button>
        </div>
      )}
    </>
  );
}
