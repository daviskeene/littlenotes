import type { PreviewSong } from '../core/model';
import { previewSongFromResult, storefrontFor } from '../letter/previewSong';

/**
 * Apple's public Search and Lookup APIs, called straight from the browser.
 *
 * Both answer cross-origin requests (`Access-Control-Allow-Origin: *`) without
 * a key, so nothing passes through our server: searching shows only the
 * writer's browser to Apple, and finding a song again shows only the reader's,
 * which is already fetching the preview from Apple. Requests carry no
 * credentials and no referrer.
 *
 * Apple asks for no more than about 20 calls a minute from one client, so
 * every call waits for a place in `RateLimiter`, and answers are remembered
 * for the page's life so a query typed again costs nothing.
 */

export const SEARCH_URL = 'https://itunes.apple.com/search';
export const LOOKUP_URL = 'https://itunes.apple.com/lookup';

/** Results asked for per search: enough to find a song by a few words, few enough to scan. */
export const SEARCH_LIMIT = 25;
/** How long one request may take before it counts as failed. */
const REQUEST_TIMEOUT_MS = 8000;
/** Calls allowed in any minute, kept a little under Apple's guidance of about 20. */
const CALLS_PER_WINDOW = 18;
const WINDOW_MS = 60_000;
/** Searches remembered for the page's life. */
const MAX_REMEMBERED = 60;

/** Why a catalog call failed: `busy` when Apple turned it away for being too frequent, `failed` otherwise. */
export class CatalogError extends Error {
  constructor(readonly reason: 'busy' | 'failed') {
    super(reason === 'busy' ? 'The song catalog is busy.' : 'The song catalog could not be reached.');
  }
}

function abortError(): DOMException {
  return new DOMException('The request was cancelled.', 'AbortError');
}

/**
 * A sliding window of call times. `take` resolves when a call may be made,
 * waiting for the oldest call in the window to age out when it is full.
 */
export class RateLimiter {
  private readonly times: number[] = [];

  constructor(
    private readonly limit: number = CALLS_PER_WINDOW,
    private readonly windowMs: number = WINDOW_MS,
    private readonly now: () => number = () => Date.now(),
  ) {}

  /** Milliseconds until a call may be made: 0 when there is room now. */
  wait(): number {
    const now = this.now();
    while (this.times.length > 0 && now - this.times[0] >= this.windowMs) this.times.shift();
    if (this.times.length < this.limit) return 0;
    return this.times[0] + this.windowMs - now;
  }

  /** Records a call made now. */
  record(): void {
    this.times.push(this.now());
  }

  async take(signal?: AbortSignal): Promise<void> {
    for (;;) {
      if (signal?.aborted) throw abortError();
      const delay = this.wait();
      if (delay === 0) {
        this.record();
        return;
      }
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, delay);
        signal?.addEventListener(
          'abort',
          () => {
            clearTimeout(timer);
            reject(abortError());
          },
          { once: true },
        );
      });
    }
  }
}

const limiter = new RateLimiter();
const remembered = new Map<string, PreviewSong[]>();

/** The store to search in, from the browser's language. */
export function browserStorefront(): string {
  return storefrontFor(typeof navigator === 'undefined' ? undefined : navigator.language);
}

/** Reads an API answer's `results` into preview songs, dropping anything without a usable preview. */
export function songsFromAnswer(body: unknown, storefront: string): PreviewSong[] {
  if (typeof body !== 'object' || body === null) return [];
  const results = (body as { results?: unknown }).results;
  if (!Array.isArray(results)) return [];
  const songs: PreviewSong[] = [];
  const seen = new Set<string>();
  for (const result of results) {
    const song = previewSongFromResult(result, storefront);
    if (song && !seen.has(song.id)) {
      seen.add(song.id);
      songs.push(song);
    }
  }
  return songs;
}

async function call(url: string, signal: AbortSignal | undefined, fetchImpl: typeof fetch): Promise<unknown> {
  await limiter.take(signal);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, {
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      signal: controller.signal,
    });
    if (response.status === 403 || response.status === 429) throw new CatalogError('busy');
    if (!response.ok) throw new CatalogError('failed');
    return await response.json();
  } catch (error) {
    if (signal?.aborted) throw abortError();
    if (error instanceof CatalogError) throw error;
    throw new CatalogError('failed');
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
}

/** The text a search is keyed by: trimmed, lower case, single spaces. */
export function searchKey(term: string): string {
  return term.trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Songs matching `term` by title or artist, in Apple's order. Rejects with an
 * `AbortError` when `signal` aborts, and with `CatalogError` otherwise.
 */
export async function searchSongs(
  term: string,
  options: { signal?: AbortSignal; storefront?: string; fetchImpl?: typeof fetch } = {},
): Promise<PreviewSong[]> {
  const storefront = options.storefront ?? browserStorefront();
  const key = `${storefront}:${searchKey(term)}`;
  const known = remembered.get(key);
  if (known) return known;
  const query = new URLSearchParams({
    term: searchKey(term),
    media: 'music',
    entity: 'song',
    limit: String(SEARCH_LIMIT),
    country: storefront,
  });
  const body = await call(`${SEARCH_URL}?${query}`, options.signal, options.fetchImpl ?? fetch.bind(globalThis));
  const songs = songsFromAnswer(body, storefront);
  remembered.set(key, songs);
  if (remembered.size > MAX_REMEMBERED) remembered.delete(remembered.keys().next().value as string);
  return songs;
}

/**
 * The song with Apple's track `id` as the catalog describes it now, or null
 * when it is gone from that store or has no preview. Never rejects except
 * with an `AbortError`.
 */
export async function lookupSong(
  id: string,
  storefront: string,
  options: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {},
): Promise<PreviewSong | null> {
  const query = new URLSearchParams({ id, entity: 'song', country: storefront });
  try {
    const body = await call(`${LOOKUP_URL}?${query}`, options.signal, options.fetchImpl ?? fetch.bind(globalThis));
    return songsFromAnswer(body, storefront).find((song) => song.id === id) ?? null;
  } catch (error) {
    if (options.signal?.aborted) throw error;
    return null;
  }
}

/** Forgets remembered searches, for tests. */
export function clearCatalogMemory(): void {
  remembered.clear();
}
