import { EMBED_PROVIDERS, type EmbedAttrs, type EmbedProvider, type SoundtrackAttrs } from '../core/model.js';
import { isPreviewSong } from './previewSong.js';

/**
 * Song, video and post links that become players and cards in a letter.
 *
 * `toEmbed` turns a link the writer pasted into the provider's canonical embed
 * URL, and `isAllowedEmbed` is the gate every iframe passes through before it
 * is rendered or accepted by the server. Only the exact origins and path shapes
 * below are allowed, so a stored letter can never make a reader's browser load
 * an arbitrary page. This module is pure so the server can import it.
 */

const SPOTIFY_TYPES = ['track', 'album', 'playlist', 'episode', 'show', 'artist'] as const;
type SpotifyType = (typeof SPOTIFY_TYPES)[number];

const SPOTIFY_ID = /^[A-Za-z0-9]{22}$/;
const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;
const APPLE_STOREFRONT = /^[a-z]{2}$/;
const APPLE_SLUG = /^[A-Za-z0-9%._~-]{1,200}$/;
const APPLE_ID = /^(\d{1,20}|pl\.[A-Za-z0-9-]{1,100})$/;
const APPLE_TRACK = /^\d{1,20}$/;
/** Longest start offset a YouTube embed may carry: a little under a day. */
const MAX_START_SECONDS = 86_399;
const MAX_URL_LENGTH = 2048;
const X_ID = /^\d{1,20}$/;
const INSTAGRAM_CODE = /^[A-Za-z0-9_-]{5,40}$/;
const TIKTOK_ID = /^\d{8,25}$/;

const ALLOWED: Record<EmbedProvider, RegExp> = {
  spotify: /^https:\/\/open\.spotify\.com\/embed\/(track|album|playlist|episode|show|artist)\/[A-Za-z0-9]{22}$/,
  youtube: /^https:\/\/www\.youtube-nocookie\.com\/embed\/[A-Za-z0-9_-]{11}(\?start=\d{1,5})?$/,
  appleMusic:
    /^https:\/\/embed\.music\.apple\.com\/[a-z]{2}\/(album|playlist|song)(\/[A-Za-z0-9%._~-]{1,200})?\/(\d{1,20}|pl\.[A-Za-z0-9-]{1,100})(\?i=\d{1,20})?$/,
  // `dnt=true` asks X not to use the visit for personalisation.
  x: /^https:\/\/platform\.twitter\.com\/embed\/Tweet\.html\?id=\d{1,20}&dnt=true$/,
  instagram: /^https:\/\/www\.instagram\.com\/(p|reel)\/[A-Za-z0-9_-]{5,40}\/embed$/,
  tiktok: /^https:\/\/www\.tiktok\.com\/embed\/v2\/\d{8,25}$/,
};

function isProvider(value: unknown): value is EmbedProvider {
  return typeof value === 'string' && (EMBED_PROVIDERS as readonly string[]).includes(value);
}

/** True when `attrs` names a known provider and `src` is one of that provider's embed URLs. */
export function isAllowedEmbed(attrs: unknown): attrs is EmbedAttrs {
  if (typeof attrs !== 'object' || attrs === null) return false;
  const { provider, src } = attrs as Record<string, unknown>;
  if (!isProvider(provider) || typeof src !== 'string' || src.length > MAX_URL_LENGTH) return false;
  return ALLOWED[provider].test(src);
}

/** Parses a pasted link, accepting a missing scheme. Null for anything that is not an http(s) URL. */
function parseLink(raw: string): URL | null {
  const text = raw.trim();
  if (!text || text.length > MAX_URL_LENGTH || /\s/.test(text)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
    if (url.username || url.password || url.port) return null;
    return url;
  } catch {
    return null;
  }
}

function segments(url: URL): string[] {
  return url.pathname.split('/').filter(Boolean);
}

function spotify(type: string, id: string): EmbedAttrs | null {
  if (!(SPOTIFY_TYPES as readonly string[]).includes(type) || !SPOTIFY_ID.test(id)) return null;
  return { provider: 'spotify', src: `https://open.spotify.com/embed/${type as SpotifyType}/${id}` };
}

function fromSpotify(url: URL): EmbedAttrs | null {
  let parts = segments(url);
  // Localised links carry a prefix such as `intl-de`; embed links carry `embed`.
  if (parts[0]?.startsWith('intl-')) parts = parts.slice(1);
  if (parts[0] === 'embed') parts = parts.slice(1);
  if (parts.length !== 2) return null;
  return spotify(parts[0], parts[1]);
}

/** Reads YouTube's `t` or `start` values, such as `90`, `90s` or `1h2m3s`, as whole seconds. */
function startSeconds(value: string | null): number {
  if (!value) return 0;
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(value);
  if (!match || match[0] === '') return 0;
  const [, h = '0', m = '0', s = '0'] = match;
  const total = Number(h) * 3600 + Number(m) * 60 + Number(s);
  return Number.isFinite(total) && total > 0 && total <= MAX_START_SECONDS ? total : 0;
}

function youtube(id: string | undefined, url: URL): EmbedAttrs | null {
  if (!id || !YOUTUBE_ID.test(id)) return null;
  const start = startSeconds(url.searchParams.get('t') ?? url.searchParams.get('start'));
  const query = start > 0 ? `?start=${start}` : '';
  return { provider: 'youtube', src: `https://www.youtube-nocookie.com/embed/${id}${query}` };
}

function fromYouTube(url: URL, host: string): EmbedAttrs | null {
  const parts = segments(url);
  if (host === 'youtu.be') return parts.length === 1 ? youtube(parts[0], url) : null;
  if (parts.length === 1 && parts[0] === 'watch') return youtube(url.searchParams.get('v') ?? undefined, url);
  if (parts.length === 2 && ['embed', 'shorts', 'live', 'v'].includes(parts[0])) return youtube(parts[1], url);
  return null;
}

function fromAppleMusic(url: URL): EmbedAttrs | null {
  const parts = segments(url);
  const [storefront, kind] = parts;
  if (!storefront || !APPLE_STOREFRONT.test(storefront)) return null;
  if (kind !== 'album' && kind !== 'playlist' && kind !== 'song') return null;
  // `/us/album/name/123` and the shorter `/us/album/123` both appear in shared links.
  let slug: string | undefined;
  let id: string | undefined;
  if (parts.length === 4) [, , slug, id] = parts;
  else if (parts.length === 3) [, , id] = parts;
  else return null;
  if (!id || !APPLE_ID.test(id) || (slug !== undefined && !APPLE_SLUG.test(slug))) return null;
  if (kind !== 'playlist' && !/^\d+$/.test(id)) return null;
  const track = kind === 'album' ? url.searchParams.get('i') : null;
  const query = track && APPLE_TRACK.test(track) ? `?i=${track}` : '';
  const path = slug ? `${kind}/${slug}/${id}` : `${kind}/${id}`;
  return { provider: 'appleMusic', src: `https://embed.music.apple.com/${storefront}/${path}${query}` };
}

/** A post's link: `/name/status/123`, or X's own `/i/status/123` and `/i/web/status/123`. */
function fromX(url: URL): EmbedAttrs | null {
  const parts = segments(url);
  const at = parts.indexOf('status');
  if (at < 1 || at > 2 || parts.length < at + 2) return null;
  const id = parts[at + 1];
  if (!X_ID.test(id)) return null;
  return { provider: 'x', src: `https://platform.twitter.com/embed/Tweet.html?id=${id}&dnt=true` };
}

/** A post or reel: `/p/code`, `/reel/code` or `/reels/code`, with or without the account's name in front. */
function fromInstagram(url: URL): EmbedAttrs | null {
  let parts = segments(url);
  if (parts.length >= 3 && !['p', 'reel', 'reels'].includes(parts[0])) parts = parts.slice(1);
  const [kind, code] = parts;
  if (!code || !INSTAGRAM_CODE.test(code)) return null;
  if (kind === 'p') return { provider: 'instagram', src: `https://www.instagram.com/p/${code}/embed` };
  if (kind === 'reel' || kind === 'reels') return { provider: 'instagram', src: `https://www.instagram.com/reel/${code}/embed` };
  return null;
}

/** A video's full link, `/@name/video/123`. Short share links hide the id, so they cannot be read. */
function fromTikTok(url: URL): EmbedAttrs | null {
  const parts = segments(url);
  if (parts.length < 3 || !parts[0].startsWith('@') || parts[1] !== 'video') return null;
  if (!TIKTOK_ID.test(parts[2])) return null;
  return { provider: 'tiktok', src: `https://www.tiktok.com/embed/v2/${parts[2]}` };
}

/**
 * The player or card for a pasted link from one of the providers above, or
 * null when the text is not a link to something they can show.
 */
export function toEmbed(input: string): EmbedAttrs | null {
  const text = input.trim();
  const uri = /^spotify:([a-z]+):([A-Za-z0-9]+)$/.exec(text);
  if (uri) return spotify(uri[1], uri[2]);

  const url = parseLink(text);
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  let result: EmbedAttrs | null = null;
  if (host === 'open.spotify.com') result = fromSpotify(url);
  else if (
    host === 'youtube.com' ||
    host === 'www.youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtu.be' ||
    host === 'www.youtube-nocookie.com'
  ) {
    result = fromYouTube(url, host);
  } else if (host === 'music.apple.com' || host === 'embed.music.apple.com') result = fromAppleMusic(url);
  else if (host === 'x.com' || host === 'www.x.com' || host === 'twitter.com' || host === 'www.twitter.com' || host === 'mobile.twitter.com') {
    result = fromX(url);
  } else if (host === 'instagram.com' || host === 'www.instagram.com') result = fromInstagram(url);
  else if (host === 'tiktok.com' || host === 'www.tiktok.com' || host === 'm.tiktok.com') result = fromTikTok(url);
  return result && isAllowedEmbed(result) ? result : null;
}

/**
 * How a player or card is drawn. YouTube keeps a 16:9 frame; the rest have a
 * height. A frame with `maxWidth` is drawn no wider than that and centred,
 * since posts are cards, not full-width players. A frame that `resizes` is
 * drawn at `px` until its page reports its real height (see `reportedHeight`).
 */
export type EmbedFrame =
  | { kind: 'height'; px: number; maxWidth?: number; resizes?: boolean }
  | { kind: 'aspect'; ratio: string; maxWidth?: number };

/**
 * The frame for an allowed embed: the compact player for a single track or
 * episode, the taller list player for albums, playlists, shows and artists,
 * and a card for a post.
 */
export function embedFrame(attrs: EmbedAttrs): EmbedFrame {
  if (attrs.provider === 'youtube') return { kind: 'aspect', ratio: '16 / 9' };
  if (attrs.provider === 'x') return { kind: 'height', px: 260, maxWidth: 480, resizes: true };
  if (attrs.provider === 'instagram') return { kind: 'height', px: 560, maxWidth: 400, resizes: true };
  // TikTok's player is a 9:16 video at its own fixed width.
  if (attrs.provider === 'tiktok') return { kind: 'aspect', ratio: '325 / 578', maxWidth: 325 };
  if (attrs.provider === 'spotify') {
    const single = /\/embed\/(track|episode)\//.test(attrs.src);
    return { kind: 'height', px: single ? 152 : 352 };
  }
  const single = /\/song\//.test(attrs.src) || /\?i=\d+$/.test(attrs.src);
  return { kind: 'height', px: single ? 175 : 450 };
}

/** The shortest and tallest a self-sizing card may make itself, in px. */
const REPORTED_HEIGHT = { min: 80, max: 2400 } as const;

/**
 * The height an embedded post says it needs, read from a message its frame
 * posted, or null when the message is anything else. X posts a JSON-RPC
 * `twttr.private.resize` call and Instagram a `MEASURE` message, as an object
 * or as its JSON text. The caller checks the message came from the frame.
 */
export function reportedHeight(provider: EmbedProvider, origin: string, data: unknown): number | null {
  let message: unknown = data;
  if (typeof message === 'string') {
    if (message.length > 4096) return null;
    try {
      message = JSON.parse(message);
    } catch {
      return null;
    }
  }
  if (typeof message !== 'object' || message === null) return null;
  let height: unknown;
  if (provider === 'x' && origin === 'https://platform.twitter.com') {
    const call = (message as Record<string, unknown>)['twttr.embed'];
    if (typeof call !== 'object' || call === null) return null;
    const { method, params } = call as Record<string, unknown>;
    if (method !== 'twttr.private.resize' || !Array.isArray(params)) return null;
    height = (params[0] as Record<string, unknown> | undefined)?.height;
  } else if (provider === 'instagram' && origin === 'https://www.instagram.com') {
    const { type, details } = message as Record<string, unknown>;
    if (type !== 'MEASURE' || typeof details !== 'object' || details === null) return null;
    height = (details as Record<string, unknown>).height;
  } else {
    return null;
  }
  if (typeof height !== 'number' || !Number.isFinite(height)) return null;
  return Math.round(Math.min(REPORTED_HEIGHT.max, Math.max(REPORTED_HEIGHT.min, height)));
}

/** The `allow` list every player iframe gets: playback of protected media and fullscreen, never autoplay. */
export const EMBED_ALLOW = 'encrypted-media; fullscreen; picture-in-picture';

/** The `sandbox` tokens every player iframe gets: enough to run the player and open the provider's own page. */
export const EMBED_SANDBOX =
  'allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-presentation';

/**
 * True when `attrs` is an embed that can be a letter's soundtrack: an allowed
 * embed that is a single Spotify track or a single YouTube video, the two
 * players a reader's page can start and pause. Albums, playlists, episodes and
 * Apple Music embeds stay available as players in the body but cannot be the
 * song that plays on opening.
 */
export function isEmbedSoundtrack(attrs: unknown): attrs is EmbedAttrs {
  if (!isAllowedEmbed(attrs)) return false;
  if (attrs.provider === 'youtube') return true;
  return attrs.provider === 'spotify' && attrs.src.startsWith('https://open.spotify.com/embed/track/');
}

/**
 * True when `attrs` can be a letter's soundtrack: a single Spotify track or
 * YouTube video in the provider's player, or an Apple preview song that
 * `isPreviewSong` accepts, played in the reader's own player.
 */
export function isSoundtrack(attrs: unknown): attrs is SoundtrackAttrs {
  return isPreviewSong(attrs) || isEmbedSoundtrack(attrs);
}

/** The soundtrack for a pasted link, or null when the link is not a Spotify track or a YouTube video. */
export function toSoundtrack(input: string): EmbedAttrs | null {
  const attrs = toEmbed(input);
  return attrs && isEmbedSoundtrack(attrs) ? attrs : null;
}
