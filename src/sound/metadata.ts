import type { EmbedAttrs } from '../core/model';

/**
 * The title, artist and artwork of a note's song, read from the provider's
 * public oEmbed endpoint. Both endpoints answer cross-origin requests from the
 * browser without a key, so nothing passes through our server. Everything
 * here is best effort: any failure, slow answer or unexpected shape yields
 * null, and the player then shows its controls without a title.
 *
 * Spotify's oEmbed gives the track title and cover art but no artist;
 * YouTube's gives the video title, the channel name and a thumbnail.
 */

export interface SongMetadata {
  title: string;
  /** The artist or channel, when the provider says. */
  artist: string | null;
  /** An https image on the provider's own image host, when there is one. */
  artwork: string | null;
}

export const SPOTIFY_OEMBED_URL = 'https://open.spotify.com/oembed';
export const YOUTUBE_OEMBED_URL = 'https://www.youtube.com/oembed';

/** How long the metadata request may take before the player gives up on it. */
const METADATA_TIMEOUT_MS = 5000;
/** Longest title or artist kept, so an odd answer cannot stretch the player. */
const MAX_TEXT = 200;

/** Image hosts each provider serves artwork from; artwork anywhere else is ignored. */
const ARTWORK_HOSTS: Record<'spotify' | 'youtube', (host: string) => boolean> = {
  spotify: (host) => host === 'i.scdn.co' || /^image-cdn-[a-z0-9-]+\.spotifycdn\.com$/.test(host),
  youtube: (host) => host === 'i.ytimg.com',
};

/** The oEmbed request URL for a soundtrack's embed `src`, or null for a source it cannot describe. */
export function oembedUrl(attrs: EmbedAttrs): string | null {
  if (attrs.provider === 'spotify') {
    const match = /^https:\/\/open\.spotify\.com\/embed\/track\/([A-Za-z0-9]+)$/.exec(attrs.src);
    if (!match) return null;
    const page = `https://open.spotify.com/track/${match[1]}`;
    return `${SPOTIFY_OEMBED_URL}?url=${encodeURIComponent(page)}`;
  }
  if (attrs.provider === 'youtube') {
    const match = /^https:\/\/www\.youtube-nocookie\.com\/embed\/([A-Za-z0-9_-]{11})(?:\?|$)/.exec(attrs.src);
    if (!match) return null;
    const page = `https://www.youtube.com/watch?v=${match[1]}`;
    return `${YOUTUBE_OEMBED_URL}?url=${encodeURIComponent(page)}&format=json`;
  }
  return null;
}

function text(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, MAX_TEXT) : null;
}

function artworkUrl(value: unknown, provider: 'spotify' | 'youtube'): string | null {
  if (typeof value !== 'string') return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && ARTWORK_HOSTS[provider](url.hostname) ? url.toString() : null;
  } catch {
    return null;
  }
}

/** Reads an oEmbed answer into `SongMetadata`, or null when it has no usable title. */
export function parseOembed(body: unknown, provider: EmbedAttrs['provider']): SongMetadata | null {
  if (provider !== 'spotify' && provider !== 'youtube') return null;
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return null;
  const record = body as Record<string, unknown>;
  const title = text(record.title);
  if (!title) return null;
  return {
    title,
    artist: provider === 'youtube' ? text(record.author_name) : null,
    artwork: artworkUrl(record.thumbnail_url, provider),
  };
}

const cache = new Map<string, Promise<SongMetadata | null>>();

/**
 * Fetches the song's metadata once per source per page. Never rejects. The
 * request sends no credentials and no referrer, so the provider learns only
 * which song was asked for.
 */
export function fetchSongMetadata(
  attrs: EmbedAttrs,
  fetchImpl: typeof fetch = (input, init) => fetch(input, init),
): Promise<SongMetadata | null> {
  const url = oembedUrl(attrs);
  if (!url) return Promise.resolve(null);
  const cached = cache.get(url);
  if (cached) return cached;
  const result = (async () => {
    const controller = typeof AbortController === 'undefined' ? null : new AbortController();
    const timer = setTimeout(() => controller?.abort(), METADATA_TIMEOUT_MS);
    try {
      const response = await fetchImpl(url, {
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        signal: controller?.signal,
      });
      if (!response.ok) return null;
      return parseOembed(await response.json(), attrs.provider);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  })();
  cache.set(url, result);
  // A failure is not remembered, so a later mount can try again.
  void result.then((value) => {
    if (value === null) cache.delete(url);
  });
  return result;
}

/** Forgets every remembered answer, for tests. */
export function clearSongMetadataCache(): void {
  cache.clear();
}
