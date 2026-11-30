import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check';
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass';
import { PauseIcon } from '@phosphor-icons/react/dist/csr/Pause';
import { PlayIcon } from '@phosphor-icons/react/dist/csr/Play';
import { XIcon } from '@phosphor-icons/react/dist/csr/X';
import { copy } from '../copy';
import type { EmbedAttrs, PreviewSong, SoundtrackAttrs } from '../core/model';
import { EMBED_SANDBOX, isEmbedSoundtrack, toSoundtrack } from '../letter/embeds';
import { artworkAt, isPreviewSong } from '../letter/previewSong';
import { ICON_SIZE } from '../ui/icons';
import { IconButton } from '../ui/IconButton';
import { CatalogError, lookupSong, searchSongs } from './itunes';
import { PreviewAudio, type PreviewPhase } from './previewAudio';
import badgeUrl from './listen-on-apple-music.svg';
import './sound.css';

export interface SoundtrackChooserProps {
  soundtrack: SoundtrackAttrs | null;
  /** Sets the letter's song, or removes it with null. */
  onChange: (soundtrack: SoundtrackAttrs | null) => void;
  /** Puts the cursor in the search field when the chooser appears, for a writer with a keyboard at hand. */
  autoFocus?: boolean;
}

/** How long typing must pause before a search is sent, so a word typed quickly costs one request. */
const SEARCH_DELAY_MS = 320;
/** Shortest search sent: one letter matches too much to be worth a request. */
const MIN_SEARCH = 2;

type SearchStatus = 'idle' | 'loading' | 'done' | 'failed' | 'busy';

/** True for text that is meant as a link rather than words to search for. */
function looksLikeLink(text: string): boolean {
  const value = text.trim();
  return /^(https?:\/\/|spotify:)/i.test(value) || /^(www\.|m\.)?(open\.spotify\.com|youtube\.com|youtu\.be|music\.youtube\.com)\//i.test(value);
}

/** One audition at a time in the tray, on its own audio element, started by the writer's press. */
function useAudition() {
  const audioRef = useRef<PreviewAudio | null>(null);
  const ringRef = useRef<SVGCircleElement | null>(null);
  const [state, setState] = useState<{ id: string | null; phase: PreviewPhase }>({ id: null, phase: 'idle' });

  useEffect(
    () => () => {
      audioRef.current?.destroy();
      audioRef.current = null;
    },
    [],
  );

  const toggle = (song: PreviewSong) => {
    if (!audioRef.current) {
      audioRef.current = new PreviewAudio(new Audio(), {
        phase: (phase) => setState((current) => ({ ...current, phase })),
        progress: (fraction) => {
          ringRef.current?.style.setProperty('stroke-dashoffset', String(RING_LENGTH * (1 - fraction)));
        },
      });
    }
    const audio = audioRef.current;
    const sounding = state.id === song.id && (state.phase === 'playing' || state.phase === 'starting');
    if (sounding) {
      audio.pause();
      return;
    }
    setState({ id: song.id, phase: 'starting' });
    audio.play(song.preview, async () => (await lookupSong(song.id, song.storefront))?.preview ?? null);
  };

  const stop = () => {
    audioRef.current?.pause();
    setState({ id: null, phase: 'idle' });
  };

  const playingId = state.phase === 'playing' || state.phase === 'starting' ? state.id : null;
  return { playingId, phase: state.phase, id: state.id, toggle, stop, ringRef };
}

const RING_R = 15;
const RING_LENGTH = 2 * Math.PI * RING_R;

/** The play and pause mark over a cover, with a ring for how far the audition has played. */
function CoverControl({
  song,
  size,
  playing,
  ringRef,
}: {
  song: PreviewSong;
  size: number;
  playing: boolean;
  ringRef?: (el: SVGCircleElement | null) => void;
}) {
  return (
    <span className="sd-cover" data-playing={playing || undefined} style={{ width: size, height: size }}>
      <img src={artworkAt(song.artwork, size * 3 > 200 ? 200 : 100)} alt="" referrerPolicy="no-referrer" />
      <span className="sd-cover__mark" aria-hidden="true">
        <svg className="sd-cover__ring" viewBox="0 0 34 34">
          {playing && (
            <circle
              ref={ringRef}
              cx="17"
              cy="17"
              r={RING_R}
              strokeDasharray={RING_LENGTH}
              strokeDashoffset={RING_LENGTH}
            />
          )}
        </svg>
        <PauseIcon className="sd-cover__icon sd-cover__pause" size={ICON_SIZE.sm} />
        <PlayIcon className="sd-cover__icon sd-cover__play" size={ICON_SIZE.sm} />
      </span>
    </span>
  );
}

/**
 * Choosing the note's song, as the content of the editor's Song tray.
 *
 * Typing searches Apple's catalog by song or artist; each result shows its
 * cover, title and artist. A press on a cover plays that song's 30-second
 * preview in place, one at a time, and a press anywhere else on the row
 * chooses it. The field is a combobox over a listbox of results: the arrow
 * keys move through them and Enter chooses one, and the chosen song's own
 * row has a play button, so a song can be heard from the keyboard too.
 *
 * Pasting a Spotify track or YouTube video link into the same field chooses
 * it at once, for a writer who wants the whole song in the provider's own
 * player, which is then shown here so it can be heard before sending.
 *
 * Apple's badge sits beside whichever preview is playing, or beside the
 * chosen song when none is, and only one is ever shown.
 */
export function SoundtrackChooser({ soundtrack, onChange, autoFocus = false }: SoundtrackChooserProps) {
  const [value, setValue] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [songs, setSongs] = useState<PreviewSong[]>([]);
  const [status, setStatus] = useState<SearchStatus>('idle');
  const [active, setActive] = useState(-1);
  const [listOpen, setListOpen] = useState(false);
  const ids = useId();
  const fieldRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const searchRef = useRef<AbortController | null>(null);
  const audition = useAudition();

  const preview = isPreviewSong(soundtrack) ? soundtrack : null;
  const embed: EmbedAttrs | null = isEmbedSoundtrack(soundtrack) ? soundtrack : null;
  const term = value.trim();
  const searching = term.length >= MIN_SEARCH && !looksLikeLink(term);

  useEffect(() => {
    if (autoFocus) fieldRef.current?.focus({ preventScroll: true });
  }, [autoFocus]);

  // Search once typing pauses; a newer search cancels the one before it.
  useEffect(() => {
    searchRef.current?.abort();
    if (!searching) {
      setStatus('idle');
      setSongs([]);
      setActive(-1);
      return;
    }
    const controller = new AbortController();
    searchRef.current = controller;
    setStatus('loading');
    const timer = window.setTimeout(() => {
      searchSongs(term, { signal: controller.signal }).then(
        (found) => {
          if (controller.signal.aborted) return;
          setSongs(found);
          setActive(-1);
          setStatus('done');
          setListOpen(true);
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          setStatus(error instanceof CatalogError && error.reason === 'busy' ? 'busy' : 'failed');
        },
      );
    }, SEARCH_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [term, searching]);

  // Cancel any search in flight when the tray closes.
  useEffect(() => () => searchRef.current?.abort(), []);

  // A preview playing for a row that is no longer on screen stops, so no sound plays from nowhere.
  const { id: auditionId, stop } = audition;
  useEffect(() => {
    if (!auditionId) return;
    const shown = (listOpen && songs.some((song) => song.id === auditionId)) || preview?.id === auditionId;
    if (!shown) stop();
  }, [auditionId, listOpen, songs, preview?.id, stop]);

  // Keep the active result in view as the arrow keys move through a list taller than the tray.
  useEffect(() => {
    if (active < 0) return;
    listRef.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const choose = (next: SoundtrackAttrs | null) => {
    setValue('');
    setInvalid(false);
    setListOpen(false);
    onChange(next);
    fieldRef.current?.focus({ preventScroll: true });
  };

  const tryLink = (text: string, explicit: boolean) => {
    const next = toSoundtrack(text);
    if (next) choose(next);
    else setInvalid(explicit && looksLikeLink(text));
  };

  const showList = listOpen && searching && songs.length > 0;
  const listId = `${ids}-results`;
  const hintId = `${ids}-hint`;
  const optionId = (index: number) => `${ids}-song-${index}`;

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (songs.length === 0 || !searching) return;
      event.preventDefault();
      setListOpen(true);
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((index) => (index + step + songs.length) % songs.length);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      if (showList && active >= 0) choose(songs[active]);
      else tryLink(value, true);
      return;
    }
    if (event.key === 'Escape' && (showList || value)) {
      // The first Escape closes the results, or clears the field, before a second one closes the tray.
      event.stopPropagation();
      if (showList) {
        setListOpen(false);
        setActive(-1);
      } else {
        setValue('');
        setInvalid(false);
      }
    }
  };

  // One badge at a time: beside the playing preview when there is one, otherwise beside the chosen song.
  const auditioned =
    audition.playingId && audition.playingId !== preview?.id
      ? songs.find((song) => song.id === audition.playingId) ?? null
      : null;

  let message: string = copy.song.hint;
  let messageKind: 'hint' | 'error' = 'hint';
  if (invalid) [message, messageKind] = [copy.song.unsupported, 'error'];
  else if (searching && status === 'failed') [message, messageKind] = [copy.song.failed, 'error'];
  else if (searching && status === 'busy') [message, messageKind] = [copy.song.busy, 'error'];
  else if (searching && status === 'done' && songs.length === 0) message = copy.song.empty;

  let announcement = '';
  if (searching && status === 'loading') announcement = copy.song.searching;
  else if (searching && status === 'done' && songs.length > 0) announcement = copy.song.found(songs.length);

  return (
    <div className="sd-chooser">
      {preview && (
        <div className="sd-chosen" role="group" aria-label={copy.song.chosenLabel}>
          <button
            type="button"
            className="sd-chosen__play"
            aria-label={
              audition.playingId === preview.id
                ? copy.song.pausePreview(preview.title)
                : copy.song.playPreview(preview.title)
            }
            aria-pressed={audition.playingId === preview.id}
            onClick={() => audition.toggle(preview)}
          >
            <CoverControl
              song={preview}
              size={48}
              playing={audition.playingId === preview.id}
              ringRef={(el) => {
                if (audition.playingId === preview.id) audition.ringRef.current = el;
              }}
            />
          </button>
          <span className="sd-song__text">
            <span className="sd-song__title">{preview.title}</span>
            <span className="sd-song__artist">{preview.artist}</span>
          </span>
          {!auditioned && (
            <a className="sd-badge" href={preview.link} target="_blank" rel="noopener noreferrer">
              <img src={badgeUrl} alt={copy.song.badgeAlt} width={103} height={30} />
            </a>
          )}
          <IconButton
            label={copy.song.remove}
            icon={<XIcon size={ICON_SIZE.sm} />}
            size="md"
            className="sd-chosen__remove"
            onClick={() => choose(null)}
          />
        </div>
      )}

      {embed && (
        <div className={`sd-preview sd-preview--${embed.provider}`}>
          <iframe
            key={embed.src}
            src={embed.src}
            title={copy.letter.embedTitle[embed.provider]}
            sandbox={EMBED_SANDBOX}
            allow="encrypted-media; fullscreen; picture-in-picture"
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>
      )}

      <div className="sd-row">
        <div className="sd-search" data-loading={(searching && status === 'loading') || undefined}>
          <MagnifyingGlassIcon className="sd-search__icon" size={ICON_SIZE.sm} aria-hidden="true" />
          <input
            ref={fieldRef}
            className="input sd-search__field"
            type="text"
            role="combobox"
            aria-label={copy.song.searchLabel}
            aria-expanded={showList}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={showList && active >= 0 ? optionId(active) : undefined}
            aria-invalid={invalid || undefined}
            aria-describedby={hintId}
            value={value}
            placeholder={copy.song.searchPlaceholder}
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            enterKeyHint="search"
            onChange={(event) => {
              const text = event.target.value;
              setValue(text);
              setInvalid(false);
              setListOpen(true);
              if (looksLikeLink(text)) tryLink(text, false);
            }}
            onPaste={(event) => {
              const text = event.clipboardData.getData('text/plain');
              if (!looksLikeLink(text)) return;
              event.preventDefault();
              setValue(text);
              tryLink(text, true);
            }}
            onFocus={() => setListOpen(true)}
            onKeyDown={onKeyDown}
          />
          <span className="sd-search__spinner" aria-hidden="true" />
        </div>
        {embed && (
          <button type="button" className="btn btn-quiet btn-danger sd-remove" onClick={() => choose(null)}>
            {copy.song.remove}
          </button>
        )}
      </div>

      <ul
        ref={listRef}
        id={listId}
        className="sd-results"
        role="listbox"
        aria-label={copy.song.searchLabel}
        hidden={!showList}
        data-stale={(status === 'loading') || undefined}
      >
        {songs.map((song, index) => {
          const playing = audition.playingId === song.id;
          const chosen = preview?.id === song.id;
          return (
            <li
              key={song.id}
              id={optionId(index)}
              className="sd-result"
              role="option"
              aria-selected={chosen}
              data-active={index === active || undefined}
              // The field keeps focus, and with it the keyboard, while a row is pressed.
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                const target = event.target as Element;
                if (target.closest('.sd-cover')) audition.toggle(song);
                else if (target.closest('.sd-result__badge')) window.open(song.link, '_blank', 'noopener,noreferrer');
                else choose(song);
              }}
            >
              <CoverControl
                song={song}
                size={44}
                playing={playing}
                ringRef={(el) => {
                  if (playing) audition.ringRef.current = el;
                }}
              />
              <span className="sd-song__text">
                <span className="sd-song__title">{song.title}</span>
                <span className="sd-song__artist">{song.artist}</span>
              </span>
              {playing && !chosen && (
                // A link inside an option would be a control within a control, so the badge opens the song on a
                // press instead; the same link is a real one on the chosen song's row, for the keyboard.
                <img className="sd-result__badge" src={badgeUrl} alt="" width={103} height={30} />
              )}
              {chosen && <CheckIcon className="sd-result__check" size={ICON_SIZE.sm} aria-hidden="true" />}
            </li>
          );
        })}
      </ul>


      <p id={hintId} className={messageKind === 'error' ? 'error-line' : 'hint'} role={messageKind === 'error' ? 'alert' : undefined}>
        {message}
      </p>
      <p className="sr-only" role="status">
        {announcement}
      </p>
    </div>
  );
}
