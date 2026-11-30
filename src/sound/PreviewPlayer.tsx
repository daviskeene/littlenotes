import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { ArrowCounterClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowCounterClockwise';
import { PauseIcon } from '@phosphor-icons/react/dist/csr/Pause';
import { PlayIcon } from '@phosphor-icons/react/dist/csr/Play';
import { copy } from '../copy';
import type { PreviewSong } from '../core/model';
import { artworkAt } from '../letter/previewSong';
import { ICON_SIZE } from '../ui/icons';
import { lookupSong } from './itunes';
import { PreviewAudio, sharedAudioElement, type PreviewPhase } from './previewAudio';
import type { SoundtrackHandle } from './Soundtrack';
import badgeUrl from './listen-on-apple-music.svg';
import './sound.css';

export interface PreviewPlayerProps {
  song: PreviewSong;
  /** False while the note is closed: nothing is drawn and nothing is fetched. */
  opened: boolean;
  /** False keeps a player that mounts already open from starting by itself. */
  autoStart?: boolean;
  ref?: Ref<SoundtrackHandle>;
}

/** The progress ring's radius in the 40px button, and its length. */
const RING_R = 18.5;
const RING_LENGTH = 2 * Math.PI * RING_R;

/**
 * A note's song when it is an Apple preview: one small pill of material in
 * the dock at the bottom of the open note, with the cover, title and artist,
 * Apple's "Listen on Apple Music" badge linking to the whole song, and one
 * button that plays and pauses, ringed by how far the preview has played.
 *
 * Nothing loads while the note is closed. The opening press calls `start`,
 * which gives the page's audio element its source and plays it within that
 * press, so the song starts in every browser. The preview fades in, falls
 * away over its last seconds and stops at its end, and the button then offers
 * to play it again; a 30-second excerpt repeating by itself would stop being
 * a song someone chose and become a loop. If the stored preview address no
 * longer works, the song is looked up again by its id and the fresh address
 * is played instead.
 *
 * Apple's terms for previews ask that they be streamed only, shown beside a
 * badge linking to the store, and credited to iTunes; the credit is in the
 * line of colophon that `NoteStage` draws under this player.
 */
export function PreviewPlayer({ song, opened, autoStart = true, ref }: PreviewPlayerProps) {
  const [phase, setPhase] = useState<PreviewPhase>('idle');
  const audioRef = useRef<PreviewAudio | null>(null);
  const ringRef = useRef<SVGCircleElement>(null);
  const songRef = useRef(song);
  songRef.current = song;

  const audio = () => {
    if (!audioRef.current) {
      audioRef.current = new PreviewAudio(sharedAudioElement(), {
        phase: setPhase,
        progress: (fraction) => {
          ringRef.current?.style.setProperty('stroke-dashoffset', String(RING_LENGTH * (1 - fraction)));
        },
      });
    }
    return audioRef.current;
  };

  const play = () => {
    const { preview, id, storefront } = songRef.current;
    audio().play(preview, async () => (await lookupSong(id, storefront))?.preview ?? null);
  };

  useImperativeHandle(ref, () => ({ start: play }), []);

  // A player that first appears with the note already open (a passcode note) starts once it is drawn.
  useEffect(() => {
    if (!opened || !autoStart || audioRef.current) return;
    play();
  }, [opened, autoStart]);

  // A different song (the writer's preview reopened) starts from silence.
  useEffect(() => {
    const current = audioRef.current;
    if (current && current.source() && current.source() !== song.preview) {
      current.pause();
      setPhase('idle');
    }
  }, [song.preview]);

  // Leaving the page, or the note, stops the song.
  useEffect(() => {
    const stop = () => audioRef.current?.pause();
    window.addEventListener('pagehide', stop);
    return () => {
      window.removeEventListener('pagehide', stop);
      audioRef.current?.destroy();
      audioRef.current = null;
    };
  }, []);

  if (!opened) return null;

  const sounding = phase === 'playing' || phase === 'starting';
  const failed = phase === 'failed';
  const label = sounding ? copy.song.pause : phase === 'ended' ? copy.song.playAgain : copy.song.play;
  const press = () => {
    if (sounding) audioRef.current?.pause();
    else play();
  };

  return (
    <div className="pl-song" role="group" aria-label={copy.reader.songPlayerLabel} data-phase={phase}>
      <img
        className="pl-song__art"
        src={artworkAt(song.artwork, 132)}
        alt=""
        width={44}
        height={44}
        referrerPolicy="no-referrer"
      />
      <span className="pl-song__text">
        <span className="pl-song__title">{song.title}</span>
        <span className="pl-song__artist">{song.artist}</span>
      </span>
      <a className="pl-song__badge" href={song.link} target="_blank" rel="noopener noreferrer">
        <img src={badgeUrl} alt={copy.song.badgeAlt} width={103} height={30} />
      </a>
      <button
        type="button"
        className="pl-song__toggle"
        data-icon={sounding ? 'pause' : phase === 'ended' ? 'again' : 'play'}
        aria-label={failed ? copy.song.unavailable : label}
        title={failed ? copy.song.unavailable : label}
        disabled={failed}
        onClick={press}
      >
        <svg className="pl-song__ring" viewBox="0 0 40 40" aria-hidden="true">
          <circle className="pl-song__track" cx="20" cy="20" r={RING_R} />
          <circle
            ref={ringRef}
            className="pl-song__progress"
            cx="20"
            cy="20"
            r={RING_R}
            strokeDasharray={RING_LENGTH}
            strokeDashoffset={RING_LENGTH}
          />
        </svg>
        <PauseIcon className="pl-song__icon pl-song__pause" size={ICON_SIZE.sm} aria-hidden="true" />
        <PlayIcon className="pl-song__icon pl-song__play" size={ICON_SIZE.sm} aria-hidden="true" />
        <ArrowCounterClockwiseIcon className="pl-song__icon pl-song__again" size={ICON_SIZE.sm} aria-hidden="true" />
      </button>
    </div>
  );
}
