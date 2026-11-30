import { beforeEach, describe, expect, it, vi } from 'vitest';
import { CatalogError, RateLimiter, clearCatalogMemory, lookupSong, searchKey, searchSongs, songsFromAnswer } from './itunes';

const RESULT = {
  wrapperType: 'track',
  kind: 'song',
  trackId: 1469577741,
  artistName: 'Jack Johnson',
  trackName: 'Upside Down',
  trackViewUrl: 'https://music.apple.com/us/album/upside-down/1469577723?i=1469577741&uo=4',
  previewUrl:
    'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/b6/31/99/b63199f7-4080-00fa-e4db-16eec04494d3/mzaf_7553216459794204219.plus.aac.p.m4a',
  artworkUrl100: 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/08/11/d2/a.rgb.jpg/100x100bb.jpg',
};

function answer(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'text/javascript' } });
}

beforeEach(() => clearCatalogMemory());

describe('RateLimiter', () => {
  it('lets calls through until the window is full, then waits for the oldest to age out', () => {
    let now = 0;
    const limiter = new RateLimiter(2, 1000, () => now);
    expect(limiter.wait()).toBe(0);
    limiter.record();
    now = 100;
    limiter.record();
    expect(limiter.wait()).toBe(900);
    now = 1000;
    expect(limiter.wait()).toBe(0);
  });

  it('stops waiting when cancelled', async () => {
    const limiter = new RateLimiter(1, 60_000);
    await limiter.take();
    const controller = new AbortController();
    const waiting = limiter.take(controller.signal);
    controller.abort();
    await expect(waiting).rejects.toMatchObject({ name: 'AbortError' });
  });
});

describe('songsFromAnswer', () => {
  it('keeps songs with previews once each and drops everything else', () => {
    const songs = songsFromAnswer({ results: [RESULT, RESULT, { ...RESULT, trackId: 2, previewUrl: undefined }, 'x'] }, 'us');
    expect(songs.map((song) => song.id)).toEqual(['1469577741']);
    expect(songsFromAnswer(null, 'us')).toEqual([]);
    expect(songsFromAnswer({ results: 'none' }, 'us')).toEqual([]);
  });
});

describe('searchSongs', () => {
  it('asks for songs in the given store without credentials or a referrer, and remembers the answer', async () => {
    const fetchImpl = vi.fn(async () => answer({ resultCount: 1, results: [RESULT] }));
    const songs = await searchSongs('  Upside   DOWN ', { storefront: 'us', fetchImpl });
    expect(songs).toHaveLength(1);
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    const parsed = new URL(url);
    expect(parsed.origin + parsed.pathname).toBe('https://itunes.apple.com/search');
    expect(parsed.searchParams.get('term')).toBe('upside down');
    expect(parsed.searchParams.get('entity')).toBe('song');
    expect(parsed.searchParams.get('country')).toBe('us');
    expect(init.credentials).toBe('omit');
    expect(init.referrerPolicy).toBe('no-referrer');
    await searchSongs('upside down', { storefront: 'us', fetchImpl });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('reports Apple turning requests away as busy, and other failures as failed', async () => {
    await expect(searchSongs('a song', { storefront: 'us', fetchImpl: async () => answer({}, 429) })).rejects.toEqual(
      new CatalogError('busy'),
    );
    await expect(
      searchSongs('another song', {
        storefront: 'us',
        fetchImpl: async () => {
          throw new TypeError('offline');
        },
      }),
    ).rejects.toMatchObject({ reason: 'failed' });
  });

  it('keys searches by their words, not their spacing or case', () => {
    expect(searchKey('  Upside \n Down ')).toBe('upside down');
  });
});

describe('lookupSong', () => {
  it('finds the song by id, or null when the store no longer has it', async () => {
    expect((await lookupSong('1469577741', 'us', { fetchImpl: async () => answer({ results: [RESULT] }) }))?.title).toBe(
      'Upside Down',
    );
    expect(await lookupSong('1469577741', 'us', { fetchImpl: async () => answer({ results: [] }) })).toBeNull();
    expect(await lookupSong('1469577741', 'us', { fetchImpl: async () => answer({}, 500) })).toBeNull();
  });
});
