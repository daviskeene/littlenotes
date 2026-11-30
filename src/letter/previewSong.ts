import { PREVIEW_SONG_KEYS, type PreviewSong } from '../core/model.js';

/**
 * The rules for a song played from Apple's 30-second preview.
 *
 * Every address a stored preview song carries is checked against the exact
 * host and path shape Apple serves it from, so a stored note can never make
 * a reader's browser load audio, images or a link from anywhere else. The
 * reader, the editor and the server all use these checks. This module is
 * pure so the server can import it.
 */

/** Longest title or artist kept; longer names are cut, so an odd catalog entry cannot stretch the player. */
export const PREVIEW_TEXT_MAX = 200;

/** Longest address of any kind a preview song may carry. */
const MAX_URL_LENGTH = 512;

/** The side, in pixels, of the cover art kept with a song: sharp at the sizes it is drawn, on a 3x screen. */
export const ARTWORK_PX = 200;

const TRACK_ID = /^[1-9]\d{0,19}$/;
const STOREFRONT = /^[a-z]{2}$/;
/** A path segment that is never `.` or `..`. */
const SEGMENT = '[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}';

const PREVIEW_URL = new RegExp(`^https://audio-ssl\\.itunes\\.apple\\.com/itunes-assets/(?:${SEGMENT}/){1,12}${SEGMENT}\\.m4a$`);
const ARTWORK_URL = new RegExp(
  `^https://is[1-5]-ssl\\.mzstatic\\.com/image/thumb/(?:${SEGMENT}/){1,16}(\\d{2,4})x(\\d{2,4})bb\\.(?:jpg|png)$`,
);
const LINK_URL = /^https:\/\/music\.apple\.com\/([a-z]{2})\/album\/[A-Za-z0-9%_~-][A-Za-z0-9%._~-]{0,199}\/[1-9]\d{0,19}\?i=([1-9]\d{0,19})$/;

/** Control characters, which a title or artist never needs. */
const CONTROL = /[\u0000-\u001f\u007f]/;

function isText(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.trim() !== '' &&
    value.length <= PREVIEW_TEXT_MAX &&
    !CONTROL.test(value)
  );
}

function matches(value: unknown, pattern: RegExp): value is string {
  return typeof value === 'string' && value.length <= MAX_URL_LENGTH && pattern.test(value);
}

/** True for an https preview file on Apple's audio host. */
export function isPreviewUrl(value: unknown): value is string {
  return matches(value, PREVIEW_URL);
}

/** True for cover art on Apple's image host. */
export function isArtworkUrl(value: unknown): value is string {
  return matches(value, ARTWORK_URL);
}

/** True for a song's page on Apple Music in `storefront`, for the track `id`. */
export function isSongLink(value: unknown, id: string, storefront: string): value is string {
  if (!matches(value, LINK_URL)) return false;
  const [, linkStorefront, track] = LINK_URL.exec(value) ?? [];
  return linkStorefront === storefront && track === id;
}

/**
 * True when `value` is a preview song every reader may be given: the exact
 * fields of `PreviewSong` and no others, each in its allowed form.
 */
export function isPreviewSong(value: unknown): value is PreviewSong {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== PREVIEW_SONG_KEYS.length || !PREVIEW_SONG_KEYS.every((key) => keys.includes(key))) return false;
  const { provider, id, storefront, title, artist, artwork, link, preview } = record;
  if (provider !== 'applePreview') return false;
  if (typeof id !== 'string' || !TRACK_ID.test(id)) return false;
  if (typeof storefront !== 'string' || !STOREFRONT.test(storefront)) return false;
  return (
    isText(title) &&
    isText(artist) &&
    isArtworkUrl(artwork) &&
    isPreviewUrl(preview) &&
    isSongLink(link, id, storefront)
  );
}

/** The same cover art at `px` pixels square. Apple's image host draws any size from one address pattern. */
export function artworkAt(url: string, px: number): string {
  return url.replace(/\/\d{2,4}x\d{2,4}bb\.(jpg|png)$/, `/${px}x${px}bb.$1`);
}

function cut(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim();
  if (!text) return null;
  return text.length > PREVIEW_TEXT_MAX ? `${text.slice(0, PREVIEW_TEXT_MAX - 1).trimEnd()}…` : text;
}

/**
 * The song's page on Apple Music, rebuilt from the catalog's `trackViewUrl`
 * without its tracking parameter. Null when the link is not the album-track
 * form the catalog uses, or names a different track.
 */
function songLink(value: unknown, id: string): string | null {
  if (typeof value !== 'string' || value.length > MAX_URL_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname !== 'music.apple.com' || url.port || url.username) return null;
  if (url.searchParams.get('i') !== id) return null;
  return `https://music.apple.com${url.pathname}?i=${id}`;
}

/**
 * A `PreviewSong` from one result of Apple's Search or Lookup API, or null
 * when the result is not a song with a preview, or anything in it falls
 * outside what `isPreviewSong` allows.
 */
export function previewSongFromResult(result: unknown, storefront: string): PreviewSong | null {
  if (typeof result !== 'object' || result === null || Array.isArray(result)) return null;
  const record = result as Record<string, unknown>;
  if (record.wrapperType !== 'track' || record.kind !== 'song') return null;
  const trackId = record.trackId;
  if (typeof trackId !== 'number' || !Number.isSafeInteger(trackId) || trackId <= 0) return null;
  const id = String(trackId);
  const title = cut(record.trackName);
  const artist = cut(record.artistName);
  const link = songLink(record.trackViewUrl, id);
  const artwork = typeof record.artworkUrl100 === 'string' ? artworkAt(record.artworkUrl100, ARTWORK_PX) : null;
  if (!title || !artist || !link || !artwork) return null;
  const song: PreviewSong = {
    provider: 'applePreview',
    id,
    storefront,
    title,
    artist,
    artwork,
    link,
    preview: typeof record.previewUrl === 'string' ? record.previewUrl : '',
  };
  return isPreviewSong(song) ? song : null;
}

/**
 * The two-letter store to search, from a language tag such as `en-GB`. A tag
 * without a region reads as the United States, Apple's default store.
 */
export function storefrontFor(locale: string | undefined): string {
  const region = locale?.split(/[-_]/)[1];
  return region && /^[A-Za-z]{2}$/.test(region) ? region.toLowerCase() : 'us';
}
