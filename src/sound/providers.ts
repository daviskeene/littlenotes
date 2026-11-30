import type { EmbedAttrs } from '../core/model';
import { EMBED_SANDBOX } from '../letter/embeds';

/**
 * The provider players behind a letter's soundtrack: Spotify's iFrame API and
 * YouTube's IFrame Player API, each loaded from the provider's documented
 * script URL only when a letter with a song is opened.
 *
 * `mountSoundtrack` fills a host element that React leaves empty, because
 * Spotify's API replaces the element it is given with its own iframe. The
 * provider's player is always left on the page: if its script fails or is
 * slow, a plain embed takes its place, so the reader can still press play in
 * the provider's own player. Nothing here can delay or break the letter, since
 * every script is injected asynchronously and every failure ends in `failed`.
 */

export const SPOTIFY_API_URL = 'https://open.spotify.com/embed/iframe-api/v1';
export const YOUTUBE_API_URL = 'https://www.youtube.com/iframe_api';

/** How long a provider's script may take before the plain embed is used instead. */
const SCRIPT_TIMEOUT_MS = 10_000;
/** Height of Spotify's compact single-row player. */
export const SPOTIFY_HEIGHT = 80;
/** Permissions for the soundtrack's frames; `autoplay` lets the opening press start the song. */
const SOUNDTRACK_ALLOW = 'autoplay; encrypted-media; fullscreen; picture-in-picture';

export interface SoundEvents {
  ready(): void;
  playing(): void;
  paused(): void;
  blocked(): void;
  failed(): void;
}

export interface SoundController {
  play(): void;
  pause(): void;
  destroy(): void;
}

interface SpotifyPlaybackUpdate {
  data: { isPaused: boolean; isBuffering: boolean; position: number; duration: number };
}

interface SpotifyController {
  resume(): void;
  pause(): void;
  destroy(): void;
  addListener(event: 'ready', listener: () => void): void;
  addListener(event: 'playback_update', listener: (event: SpotifyPlaybackUpdate) => void): void;
}

interface SpotifyIFrameAPI {
  createController(
    element: HTMLElement,
    options: { uri: string; width?: number | string; height?: number | string; theme?: 'dark' },
    callback: (controller: SpotifyController) => void,
  ): void;
}

interface YouTubePlayer {
  playVideo(): void;
  pauseVideo(): void;
}

interface YouTubePlayerOptions {
  events: {
    onReady?: () => void;
    onStateChange?: (event: { data: number }) => void;
    onError?: (event: { data: number }) => void;
    onAutoplayBlocked?: () => void;
  };
}

interface YouTubeNamespace {
  Player: new (element: HTMLIFrameElement, options: YouTubePlayerOptions) => YouTubePlayer;
}

declare global {
  interface Window {
    onSpotifyIframeApiReady?: (api: SpotifyIFrameAPI) => void;
    onYouTubeIframeAPIReady?: () => void;
    YT?: YouTubeNamespace;
  }
}

/** YouTube's player states, from the IFrame Player API reference. */
const YT_ENDED = 0;
const YT_PLAYING = 1;
const YT_PAUSED = 2;

function withTimeout<T>(promise: Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error('The player script took too long.')), SCRIPT_TIMEOUT_MS);
    promise.then(
      (value) => {
        window.clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        window.clearTimeout(timer);
        reject(error);
      },
    );
  });
}

/** Adds an async script tag once per URL; the returned promise rejects if the script fails to load. */
function injectScript(src: string, onError: (error: Error) => void): void {
  if (document.querySelector(`script[src="${src}"]`)) return;
  const script = document.createElement('script');
  script.src = src;
  script.async = true;
  script.addEventListener('error', () => onError(new Error(`Could not load ${src}.`)));
  document.body.append(script);
}

let spotifyApi: Promise<SpotifyIFrameAPI> | null = null;
let youtubeApi: Promise<YouTubeNamespace> | null = null;

function loadSpotify(): Promise<SpotifyIFrameAPI> {
  spotifyApi ??= new Promise<SpotifyIFrameAPI>((resolve, reject) => {
    window.onSpotifyIframeApiReady = resolve;
    injectScript(SPOTIFY_API_URL, reject);
  });
  return withTimeout(spotifyApi);
}

function loadYouTube(): Promise<YouTubeNamespace> {
  youtubeApi ??= new Promise<YouTubeNamespace>((resolve, reject) => {
    if (window.YT?.Player) {
      resolve(window.YT);
      return;
    }
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      if (window.YT?.Player) resolve(window.YT);
      else reject(new Error('The YouTube player API did not start.'));
    };
    injectScript(YOUTUBE_API_URL, reject);
  });
  return withTimeout(youtubeApi);
}

function frame(src: string, title: string, sandboxed: boolean): HTMLIFrameElement {
  const iframe = document.createElement('iframe');
  iframe.src = src;
  iframe.title = title;
  iframe.allow = SOUNDTRACK_ALLOW;
  // Sent so the provider can identify the embedding page even where the page itself sends no referrer.
  iframe.referrerPolicy = 'strict-origin-when-cross-origin';
  if (sandboxed) iframe.setAttribute('sandbox', EMBED_SANDBOX);
  return iframe;
}

/** `spotify:track:<id>` for an allowed Spotify embed URL. */
function spotifyUri(src: string): string {
  const [, type, id] = /\/embed\/([a-z]+)\/([A-Za-z0-9]+)$/.exec(src) ?? [];
  return `spotify:${type}:${id}`;
}

/** The embed URL with the parameters the IFrame Player API needs. */
export function youtubePlayerSrc(src: string, origin: string): string {
  const url = new URL(src);
  url.searchParams.set('enablejsapi', '1');
  url.searchParams.set('origin', origin);
  url.searchParams.set('playsinline', '1');
  url.searchParams.set('rel', '0');
  return url.toString();
}

function mountSpotify(host: HTMLElement, attrs: EmbedAttrs, title: string, events: SoundEvents): SoundController {
  let controller: SpotifyController | null = null;
  let live = true;
  const target = document.createElement('div');
  host.replaceChildren(target);

  const fallBack = () => {
    if (!live) return;
    controller?.destroy();
    controller = null;
    host.replaceChildren(frame(`${attrs.src}?theme=0`, title, true));
    events.failed();
  };

  loadSpotify().then((api) => {
    if (!live) return;
    // `theme: 'dark'` is the API's own option for Spotify's neutral dark player, which sits
    // calmly on every note theme, unlike the default card coloured from the cover art.
    const options = { uri: spotifyUri(attrs.src), width: '100%', height: SPOTIFY_HEIGHT, theme: 'dark' as const };
    api.createController(target, options, (created) => {
      if (!live) {
        created.destroy();
        return;
      }
      controller = created;
      const iframe = host.querySelector('iframe');
      if (iframe) iframe.title = title;
      created.addListener('ready', () => {
        if (live) events.ready();
      });
      created.addListener('playback_update', ({ data }) => {
        if (!live) return;
        // Spotify reports "not paused, buffering" while it tries to start, including
        // when the browser then refuses, so only unbuffered playback counts as sound.
        if (data.isPaused) events.paused();
        else if (!data.isBuffering) events.playing();
      });
    });
  }, fallBack);

  return {
    play: () => controller?.resume(),
    pause: () => controller?.pause(),
    destroy: () => {
      live = false;
      controller?.destroy();
      controller = null;
      host.replaceChildren();
    },
  };
}

function mountYouTube(host: HTMLElement, attrs: EmbedAttrs, title: string, events: SoundEvents): SoundController {
  let player: YouTubePlayer | null = null;
  let live = true;
  // The frame is drawn before the API loads, so the video can be played by hand even if the script never arrives.
  const iframe = frame(youtubePlayerSrc(attrs.src, window.location.origin), title, true);
  host.replaceChildren(iframe);

  loadYouTube().then(
    (YT) => {
      if (!live) return;
      const created = new YT.Player(iframe, {
        events: {
          onReady: () => {
            if (!live) return;
            player = created;
            events.ready();
          },
          onStateChange: ({ data }) => {
            if (!live) return;
            if (data === YT_PLAYING) events.playing();
            else if (data === YT_PAUSED || data === YT_ENDED) events.paused();
          },
          onAutoplayBlocked: () => {
            if (live) events.blocked();
          },
          onError: () => {
            if (live) events.failed();
          },
        },
      });
    },
    () => {
      if (live) events.failed();
    },
  );

  return {
    play: () => player?.playVideo(),
    pause: () => player?.pauseVideo(),
    destroy: () => {
      live = false;
      player = null;
      host.replaceChildren();
    },
  };
}

/** Draws the provider's player for `attrs` inside `host` and returns a way to start and pause it. */
export function mountSoundtrack(
  host: HTMLElement,
  attrs: EmbedAttrs,
  title: string,
  events: SoundEvents,
): SoundController {
  return attrs.provider === 'spotify'
    ? mountSpotify(host, attrs, title, events)
    : mountYouTube(host, attrs, title, events);
}
