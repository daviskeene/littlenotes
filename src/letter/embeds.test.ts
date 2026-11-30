import { describe, expect, it } from 'vitest';
import { embedFrame, isAllowedEmbed, isSoundtrack, reportedHeight, toEmbed, toSoundtrack } from './embeds';

const TRACK = '4cOdK2wGLETKBW3PvgPWqT';

describe('toEmbed', () => {
  it('recognises Spotify links, URIs and localised paths', () => {
    const expected = { provider: 'spotify', src: `https://open.spotify.com/embed/track/${TRACK}` };
    expect(toEmbed(`https://open.spotify.com/track/${TRACK}?si=abc123`)).toEqual(expected);
    expect(toEmbed(`open.spotify.com/intl-de/track/${TRACK}`)).toEqual(expected);
    expect(toEmbed(`spotify:track:${TRACK}`)).toEqual(expected);
    expect(toEmbed(`https://open.spotify.com/embed/track/${TRACK}`)).toEqual(expected);
    expect(toEmbed(`https://open.spotify.com/playlist/37i9dQZF1DXcBWIGoYBM5M`)?.src).toBe(
      'https://open.spotify.com/embed/playlist/37i9dQZF1DXcBWIGoYBM5M',
    );
  });

  it('rejects Spotify paths it cannot embed', () => {
    expect(toEmbed(`https://open.spotify.com/user/${TRACK}`)).toBeNull();
    expect(toEmbed('https://open.spotify.com/track/short')).toBeNull();
    expect(toEmbed(`https://open.spotify.com.evil.example/track/${TRACK}`)).toBeNull();
    expect(toEmbed(`spotify:user:${TRACK}`)).toBeNull();
  });

  it('recognises YouTube links in their common shapes and keeps the start time', () => {
    const src = 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ';
    expect(toEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ')?.src).toBe(src);
    expect(toEmbed('https://youtu.be/dQw4w9WgXcQ')?.src).toBe(src);
    expect(toEmbed('https://m.youtube.com/watch?v=dQw4w9WgXcQ&feature=share')?.src).toBe(src);
    expect(toEmbed('https://www.youtube.com/shorts/dQw4w9WgXcQ')?.src).toBe(src);
    expect(toEmbed('https://music.youtube.com/watch?v=dQw4w9WgXcQ')?.src).toBe(src);
    expect(toEmbed('https://youtu.be/dQw4w9WgXcQ?t=90')?.src).toBe(`${src}?start=90`);
    expect(toEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=1m30s')?.src).toBe(`${src}?start=90`);
    expect(toEmbed('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=nonsense')?.src).toBe(src);
  });

  it('rejects YouTube pages that are not a single video', () => {
    expect(toEmbed('https://www.youtube.com/watch?v=tooshort')).toBeNull();
    expect(toEmbed('https://www.youtube.com/@someone')).toBeNull();
    expect(toEmbed('https://www.youtube.com/playlist?list=PL123')).toBeNull();
  });

  it('recognises Apple Music albums, songs within albums and playlists', () => {
    expect(toEmbed('https://music.apple.com/us/album/folklore/1528112358')?.src).toBe(
      'https://embed.music.apple.com/us/album/folklore/1528112358',
    );
    expect(toEmbed('https://music.apple.com/gb/album/cardigan/1528112358?i=1528112777')?.src).toBe(
      'https://embed.music.apple.com/gb/album/cardigan/1528112358?i=1528112777',
    );
    expect(toEmbed('https://music.apple.com/us/playlist/todays-hits/pl.f4d106fed2bd41149aaacabb233eb5eb')?.src).toBe(
      'https://embed.music.apple.com/us/playlist/todays-hits/pl.f4d106fed2bd41149aaacabb233eb5eb',
    );
    expect(toEmbed('https://music.apple.com/us/song/1528112777')?.src).toBe(
      'https://embed.music.apple.com/us/song/1528112777',
    );
  });

  it('rejects other Apple Music pages and anything unrelated', () => {
    expect(toEmbed('https://music.apple.com/us/artist/taylor-swift/159260351')).toBeNull();
    expect(toEmbed('https://music.apple.com/us/album/name/pl.abc')).toBeNull();
    expect(toEmbed('https://example.com/track/1')).toBeNull();
    expect(toEmbed('javascript:alert(1)')).toBeNull();
    expect(toEmbed('not a link')).toBeNull();
    expect(toEmbed('')).toBeNull();
    expect(toEmbed(`https://user:pw@open.spotify.com/track/${TRACK}`)).toBeNull();
  });
});

describe('isAllowedEmbed', () => {
  it('accepts every URL toEmbed produces', () => {
    const urls = [
      `https://open.spotify.com/album/${TRACK}`,
      'https://youtu.be/dQw4w9WgXcQ?t=42',
      'https://music.apple.com/us/album/1528112358',
    ];
    for (const url of urls) {
      const attrs = toEmbed(url);
      expect(attrs).not.toBeNull();
      expect(isAllowedEmbed(attrs)).toBe(true);
    }
  });

  it('rejects sources from another origin, another provider or with extra parts', () => {
    expect(isAllowedEmbed({ provider: 'spotify', src: `https://open.spotify.com/track/${TRACK}` })).toBe(false);
    expect(isAllowedEmbed({ provider: 'youtube', src: `https://open.spotify.com/embed/track/${TRACK}` })).toBe(false);
    expect(isAllowedEmbed({ provider: 'youtube', src: 'https://www.youtube.com/embed/dQw4w9WgXcQ' })).toBe(false);
    expect(isAllowedEmbed({ provider: 'youtube', src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?autoplay=1' })).toBe(false);
    expect(isAllowedEmbed({ provider: 'spotify', src: `http://open.spotify.com/embed/track/${TRACK}` })).toBe(false);
    expect(isAllowedEmbed({ provider: 'vimeo', src: 'https://player.vimeo.com/video/1' })).toBe(false);
    expect(isAllowedEmbed({ provider: 'spotify' })).toBe(false);
    expect(isAllowedEmbed(null)).toBe(false);
    expect(isAllowedEmbed('https://open.spotify.com')).toBe(false);
  });
});

describe('embedFrame', () => {
  it('uses the compact player for single tracks and the tall one for collections', () => {
    expect(embedFrame({ provider: 'spotify', src: `https://open.spotify.com/embed/track/${TRACK}` })).toEqual({ kind: 'height', px: 152 });
    expect(embedFrame({ provider: 'spotify', src: `https://open.spotify.com/embed/album/${TRACK}` })).toEqual({ kind: 'height', px: 352 });
    expect(embedFrame({ provider: 'appleMusic', src: 'https://embed.music.apple.com/us/album/x/1?i=2' })).toEqual({ kind: 'height', px: 175 });
    expect(embedFrame({ provider: 'appleMusic', src: 'https://embed.music.apple.com/us/album/x/1' })).toEqual({ kind: 'height', px: 450 });
    expect(embedFrame({ provider: 'youtube', src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ' }).kind).toBe('aspect');
  });
});

describe('toSoundtrack and isSoundtrack', () => {
  it('accepts a single Spotify track or YouTube video', () => {
    expect(toSoundtrack(`https://open.spotify.com/track/${TRACK}?si=x`)).toEqual({
      provider: 'spotify',
      src: `https://open.spotify.com/embed/track/${TRACK}`,
    });
    expect(toSoundtrack(`spotify:track:${TRACK}`)?.provider).toBe('spotify');
    expect(toSoundtrack('https://youtu.be/dQw4w9WgXcQ?t=30')).toEqual({
      provider: 'youtube',
      src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=30',
    });
  });

  it('refuses collections, episodes, Apple Music and anything else', () => {
    expect(toSoundtrack(`https://open.spotify.com/album/${TRACK}`)).toBeNull();
    expect(toSoundtrack(`https://open.spotify.com/playlist/${TRACK}`)).toBeNull();
    expect(toSoundtrack(`https://open.spotify.com/episode/${TRACK}`)).toBeNull();
    expect(toSoundtrack(`https://open.spotify.com/artist/${TRACK}`)).toBeNull();
    expect(toSoundtrack('https://music.apple.com/us/song/1528112777')).toBeNull();
    expect(toSoundtrack('https://example.com/song')).toBeNull();
    expect(toSoundtrack('')).toBeNull();
  });

  it('checks stored values against the same rule', () => {
    expect(isSoundtrack({ provider: 'spotify', src: `https://open.spotify.com/embed/track/${TRACK}` })).toBe(true);
    expect(isSoundtrack({ provider: 'youtube', src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ' })).toBe(true);
    expect(isSoundtrack({ provider: 'spotify', src: `https://open.spotify.com/embed/album/${TRACK}` })).toBe(false);
    expect(isSoundtrack({ provider: 'appleMusic', src: 'https://embed.music.apple.com/us/song/1528112777' })).toBe(false);
    expect(isSoundtrack({ provider: 'spotify', src: `https://open.spotify.com/embed/track/${TRACK}x` })).toBe(false);
    expect(isSoundtrack({ provider: 'youtube', src: 'https://www.youtube.com/embed/dQw4w9WgXcQ' })).toBe(false);
    expect(isSoundtrack(null)).toBe(false);
  });

  it('accepts an Apple preview song as a soundtrack, never as a pasted link or a body embed', () => {
    const song = {
      provider: 'applePreview',
      id: '1469577741',
      storefront: 'us',
      title: 'Upside Down',
      artist: 'Jack Johnson',
      artwork:
        'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/08/11/d2/0811d2b3-b4d5-dc22-1107-3625511844b5/00602537869770.rgb.jpg/200x200bb.jpg',
      link: 'https://music.apple.com/us/album/upside-down/1469577723?i=1469577741',
      preview:
        'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/b6/31/99/b63199f7-4080-00fa-e4db-16eec04494d3/mzaf_7553216459794204219.plus.aac.p.m4a',
    } as const;
    expect(isSoundtrack(song)).toBe(true);
    expect(isSoundtrack({ ...song, preview: 'https://evil.example/a.m4a' })).toBe(false);
    expect(isAllowedEmbed(song)).toBe(false);
    expect(toSoundtrack(song.link)).toBeNull();
  });
});

describe('posts from X, Instagram and TikTok', () => {
  const x = 'https://platform.twitter.com/embed/Tweet.html?id=20&dnt=true';

  it('reads a post on X from any of its hosts and link shapes', () => {
    for (const link of [
      'https://x.com/jack/status/20',
      'https://twitter.com/jack/status/20?s=20&t=abc',
      'mobile.twitter.com/jack/status/20/photo/1',
      'https://x.com/i/status/20',
      'https://x.com/i/web/status/20',
    ]) {
      expect(toEmbed(link)).toEqual({ provider: 'x', src: x });
    }
  });

  it('refuses X links that are not a single post', () => {
    expect(toEmbed('https://x.com/jack')).toBeNull();
    expect(toEmbed('https://x.com/jack/status/abc')).toBeNull();
    expect(toEmbed('https://x.com/status/20')).toBeNull();
    expect(toEmbed('https://x.com.evil.example/jack/status/20')).toBeNull();
  });

  it('reads Instagram posts and reels, with or without the account name', () => {
    expect(toEmbed('https://www.instagram.com/p/CUbHfhpswxt/?igsh=abc')).toEqual({
      provider: 'instagram',
      src: 'https://www.instagram.com/p/CUbHfhpswxt/embed',
    });
    expect(toEmbed('instagram.com/reel/CUbHfhpswxt')?.src).toBe('https://www.instagram.com/reel/CUbHfhpswxt/embed');
    expect(toEmbed('https://www.instagram.com/reels/CUbHfhpswxt/')?.src).toBe('https://www.instagram.com/reel/CUbHfhpswxt/embed');
    expect(toEmbed('https://www.instagram.com/nasa/p/CUbHfhpswxt/')?.src).toBe('https://www.instagram.com/p/CUbHfhpswxt/embed');
    expect(toEmbed('https://www.instagram.com/nasa/')).toBeNull();
    expect(toEmbed('https://www.instagram.com/stories/nasa/123/')).toBeNull();
  });

  it('reads a TikTok video from its full link and refuses short share links', () => {
    expect(toEmbed('https://www.tiktok.com/@scout2015/video/6718335390845095173?lang=en')).toEqual({
      provider: 'tiktok',
      src: 'https://www.tiktok.com/embed/v2/6718335390845095173',
    });
    expect(toEmbed('https://vm.tiktok.com/ZMabc123/')).toBeNull();
    expect(toEmbed('https://www.tiktok.com/@scout2015')).toBeNull();
  });

  it('allows only the exact frame addresses of those posts', () => {
    expect(isAllowedEmbed({ provider: 'x', src: x })).toBe(true);
    expect(isAllowedEmbed({ provider: 'x', src: `${x}&theme=dark` })).toBe(false);
    expect(isAllowedEmbed({ provider: 'x', src: 'https://platform.twitter.com/embed/Tweet.html?id=20&dnt=true#x' })).toBe(false);
    expect(isAllowedEmbed({ provider: 'x', src: 'https://platform.twitter.com/widgets.js' })).toBe(false);
    expect(isAllowedEmbed({ provider: 'instagram', src: 'https://www.instagram.com/p/CUbHfhpswxt/embed' })).toBe(true);
    expect(isAllowedEmbed({ provider: 'instagram', src: 'https://www.instagram.com/p/CUbHfhpswxt/embed/captioned' })).toBe(false);
    expect(isAllowedEmbed({ provider: 'tiktok', src: 'https://www.tiktok.com/embed/v2/6718335390845095173' })).toBe(true);
    expect(isAllowedEmbed({ provider: 'tiktok', src: 'https://www.tiktok.com/embed/v2/6718335390845095173?x=1' })).toBe(false);
    expect(isAllowedEmbed({ provider: 'tiktok', src: x })).toBe(false);
  });

  it('draws posts as centred cards, and none of them can be a note’s song', () => {
    expect(embedFrame({ provider: 'x', src: x })).toMatchObject({ kind: 'height', maxWidth: 480, resizes: true });
    expect(embedFrame({ provider: 'tiktok', src: 'https://www.tiktok.com/embed/v2/6718335390845095173' })).toMatchObject({
      kind: 'aspect',
      maxWidth: 325,
    });
    expect(isSoundtrack({ provider: 'x', src: x })).toBe(false);
    expect(toSoundtrack('https://x.com/jack/status/20')).toBeNull();
  });
});

describe('reportedHeight', () => {
  const resize = (height: unknown) => ({
    'twttr.embed': { jsonrpc: '2.0', method: 'twttr.private.resize', params: [{ width: 340, height }] },
  });

  it('reads the height an X post asks for', () => {
    expect(reportedHeight('x', 'https://platform.twitter.com', resize(209))).toBe(209);
    expect(reportedHeight('x', 'https://platform.twitter.com', JSON.stringify(resize(412.6)))).toBe(413);
  });

  it('reads the height an Instagram post asks for', () => {
    const message = JSON.stringify({ type: 'MEASURE', details: { height: 548 } });
    expect(reportedHeight('instagram', 'https://www.instagram.com', message)).toBe(548);
  });

  it('keeps a reported height within sensible bounds', () => {
    expect(reportedHeight('x', 'https://platform.twitter.com', resize(3))).toBe(80);
    expect(reportedHeight('x', 'https://platform.twitter.com', resize(1e9))).toBe(2400);
  });

  it('ignores other messages, other origins and providers that do not size themselves', () => {
    expect(reportedHeight('x', 'https://evil.example', resize(209))).toBeNull();
    expect(reportedHeight('instagram', 'https://platform.twitter.com', resize(209))).toBeNull();
    expect(reportedHeight('x', 'https://platform.twitter.com', { 'twttr.embed': { method: 'twttr.private.rendered' } })).toBeNull();
    expect(reportedHeight('x', 'https://platform.twitter.com', resize('209'))).toBeNull();
    expect(reportedHeight('x', 'https://platform.twitter.com', 'not json')).toBeNull();
    expect(reportedHeight('tiktok', 'https://www.tiktok.com', '[tea-sdk]ready')).toBeNull();
    expect(reportedHeight('youtube', 'https://www.youtube-nocookie.com', { height: 100 })).toBeNull();
  });
});
