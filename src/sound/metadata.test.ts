import { afterEach, describe, expect, it, vi } from 'vitest';
import { clearSongMetadataCache, fetchSongMetadata, oembedUrl, parseOembed } from './metadata';

const spotify = { provider: 'spotify', src: 'https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT' } as const;
const youtube = { provider: 'youtube', src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=30' } as const;

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

afterEach(() => clearSongMetadataCache());

describe('oembedUrl', () => {
  it('asks Spotify about the track page and YouTube about the watch page', () => {
    expect(oembedUrl(spotify)).toBe(
      'https://open.spotify.com/oembed?url=https%3A%2F%2Fopen.spotify.com%2Ftrack%2F4cOdK2wGLETKBW3PvgPWqT',
    );
    expect(oembedUrl(youtube)).toBe(
      'https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3DdQw4w9WgXcQ&format=json',
    );
  });

  it('describes nothing it does not recognise', () => {
    expect(oembedUrl({ provider: 'spotify', src: 'https://open.spotify.com/embed/album/abc' })).toBeNull();
    expect(oembedUrl({ provider: 'youtube', src: 'https://evil.example/embed/dQw4w9WgXcQ' })).toBeNull();
    expect(oembedUrl({ provider: 'appleMusic', src: 'https://embed.music.apple.com/x' })).toBeNull();
  });
});

describe('parseOembed', () => {
  it('reads a Spotify answer, which has no artist', () => {
    expect(
      parseOembed(
        {
          title: 'Dreams',
          thumbnail_url: 'https://image-cdn-fa.spotifycdn.com/image/ab67',
          author_name: 'ignored',
        },
        'spotify',
      ),
    ).toEqual({ title: 'Dreams', artist: null, artwork: 'https://image-cdn-fa.spotifycdn.com/image/ab67' });
  });

  it('reads a YouTube answer with its channel as the artist', () => {
    expect(
      parseOembed(
        { title: ' Dreams ', author_name: 'Fleetwood Mac', thumbnail_url: 'https://i.ytimg.com/vi/x/hqdefault.jpg' },
        'youtube',
      ),
    ).toEqual({ title: 'Dreams', artist: 'Fleetwood Mac', artwork: 'https://i.ytimg.com/vi/x/hqdefault.jpg' });
  });

  it('drops artwork from any other host or scheme', () => {
    expect(parseOembed({ title: 'a', thumbnail_url: 'https://evil.example/x.jpg' }, 'youtube')?.artwork).toBeNull();
    expect(parseOembed({ title: 'a', thumbnail_url: 'http://i.ytimg.com/x.jpg' }, 'youtube')?.artwork).toBeNull();
    expect(parseOembed({ title: 'a', thumbnail_url: 'javascript:alert(1)' }, 'spotify')?.artwork).toBeNull();
  });

  it('needs a title', () => {
    expect(parseOembed({ title: '  ' }, 'spotify')).toBeNull();
    expect(parseOembed({ title: 3 }, 'spotify')).toBeNull();
    expect(parseOembed(null, 'spotify')).toBeNull();
    expect(parseOembed(['x'], 'spotify')).toBeNull();
  });

  it('keeps long text to a sane length', () => {
    expect(parseOembed({ title: 'x'.repeat(5000) }, 'spotify')?.title).toHaveLength(200);
  });
});

describe('fetchSongMetadata', () => {
  it('returns the parsed answer and asks only once per song', async () => {
    const fetchImpl = vi.fn(async () => json(200, { title: 'Dreams', author_name: 'Fleetwood Mac' }));
    expect(await fetchSongMetadata(youtube, fetchImpl)).toEqual({
      title: 'Dreams',
      artist: 'Fleetwood Mac',
      artwork: null,
    });
    await fetchSongMetadata(youtube, fetchImpl);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl).toHaveBeenCalledWith(
      expect.stringContaining('https://www.youtube.com/oembed'),
      expect.objectContaining({ credentials: 'omit', referrerPolicy: 'no-referrer' }),
    );
  });

  it('falls back to null on an error status, a network failure or a body that is not JSON', async () => {
    expect(await fetchSongMetadata(spotify, async () => json(404, { error: 'nope' }))).toBeNull();
    expect(
      await fetchSongMetadata(spotify, async () => {
        throw new TypeError('Failed to fetch');
      }),
    ).toBeNull();
    expect(await fetchSongMetadata(spotify, async () => new Response('<html>', { status: 200 }))).toBeNull();
  });

  it('tries again after a failure instead of remembering it', async () => {
    await fetchSongMetadata(spotify, async () => json(500, {}));
    await Promise.resolve();
    expect(await fetchSongMetadata(spotify, async () => json(200, { title: 'Dreams' }))).toMatchObject({
      title: 'Dreams',
    });
  });

  it('gives up on a request that never answers', async () => {
    vi.useFakeTimers();
    try {
      const hang = (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')));
        });
      const pending = fetchSongMetadata(spotify, hang);
      await vi.advanceTimersByTimeAsync(5000);
      expect(await pending).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks nothing for a song it cannot describe', async () => {
    const fetchImpl = vi.fn(async () => json(200, { title: 'x' }));
    expect(await fetchSongMetadata({ provider: 'appleMusic', src: 'https://x' }, fetchImpl)).toBeNull();
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
