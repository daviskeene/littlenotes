import { describe, expect, it } from 'vitest';
import type { PreviewSong } from '../core/model';
import { artworkAt, isPreviewSong, previewSongFromResult, storefrontFor } from './previewSong';

const SONG: PreviewSong = {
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
};

/** One song as Apple's Search API returns it, trimmed to the fields that matter. */
const RESULT = {
  wrapperType: 'track',
  kind: 'song',
  trackId: 1469577741,
  collectionId: 1469577723,
  artistName: 'Jack Johnson',
  trackName: 'Upside Down',
  trackViewUrl: 'https://music.apple.com/us/album/upside-down/1469577723?i=1469577741&uo=4',
  previewUrl: SONG.preview,
  artworkUrl100:
    'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/08/11/d2/0811d2b3-b4d5-dc22-1107-3625511844b5/00602537869770.rgb.jpg/100x100bb.jpg',
};

describe('isPreviewSong', () => {
  it('accepts a song with every field in its allowed form', () => {
    expect(isPreviewSong(SONG)).toBe(true);
    // Older previews live under a different path on the same host.
    expect(
      isPreviewSong({ ...SONG, preview: 'https://audio-ssl.itunes.apple.com/itunes-assets/Music/cd/22/b3/mzm.dmumkbbz.aac.p.m4a' }),
    ).toBe(true);
    expect(isPreviewSong({ ...SONG, artwork: SONG.artwork.replace('is1-ssl', 'is4-ssl') })).toBe(true);
  });

  it('allows audio only from Apple’s audio host, as an m4a, over https', () => {
    for (const preview of [
      'https://evil.example/itunes-assets/a/b.m4a',
      'http://audio-ssl.itunes.apple.com/itunes-assets/a/b.m4a',
      'https://audio-ssl.itunes.apple.com.evil.example/itunes-assets/a/b.m4a',
      'https://audio-ssl.itunes.apple.com/other/a/b.m4a',
      'https://audio-ssl.itunes.apple.com/itunes-assets/a/b.mp3',
      'https://audio-ssl.itunes.apple.com/itunes-assets/../b.m4a',
      'https://audio-ssl.itunes.apple.com/itunes-assets/a/b.m4a?x=1',
      'https://audio-ssl.itunes.apple.com/itunes-assets/a/b.m4a#x',
      'https://user@audio-ssl.itunes.apple.com/itunes-assets/a/b.m4a',
      `https://audio-ssl.itunes.apple.com/itunes-assets/${'a/'.repeat(300)}b.m4a`,
    ]) {
      expect(isPreviewSong({ ...SONG, preview }), preview).toBe(false);
    }
  });

  it('allows artwork only from Apple’s image hosts in the thumbnail shape', () => {
    for (const artwork of [
      'https://is6-ssl.mzstatic.com/image/thumb/a/b.jpg/200x200bb.jpg',
      'https://is1.mzstatic.com/image/thumb/a/b.jpg/200x200bb.jpg',
      'https://is1-ssl.mzstatic.com/image/other/a/200x200bb.jpg',
      'https://is1-ssl.mzstatic.com/image/thumb/a/b.jpg/200x200bb.svg',
      'https://is1-ssl.mzstatic.com/image/thumb/../b.jpg/200x200bb.jpg',
      'javascript:alert(1)',
    ]) {
      expect(isPreviewSong({ ...SONG, artwork }), artwork).toBe(false);
    }
  });

  it('allows a link only to this track’s page on Apple Music in its own store', () => {
    for (const link of [
      'https://music.apple.com/us/album/upside-down/1469577723?i=1',
      'https://music.apple.com/gb/album/upside-down/1469577723?i=1469577741',
      'https://music.apple.com/us/album/upside-down/1469577723?i=1469577741&uo=4',
      'https://music.apple.com/us/album/../1469577723?i=1469577741',
      'https://evil.example/us/album/upside-down/1469577723?i=1469577741',
      'http://music.apple.com/us/album/upside-down/1469577723?i=1469577741',
    ]) {
      expect(isPreviewSong({ ...SONG, link }), link).toBe(false);
    }
  });

  it('rejects a malformed id, store, title or artist, and any field added or missing', () => {
    expect(isPreviewSong({ ...SONG, id: '01469577741' })).toBe(false);
    expect(isPreviewSong({ ...SONG, id: '1e9' })).toBe(false);
    expect(isPreviewSong({ ...SONG, storefront: 'USA' })).toBe(false);
    expect(isPreviewSong({ ...SONG, title: '' })).toBe(false);
    expect(isPreviewSong({ ...SONG, title: '   ' })).toBe(false);
    expect(isPreviewSong({ ...SONG, title: 'x'.repeat(201) })).toBe(false);
    expect(isPreviewSong({ ...SONG, artist: 'a\u0000b' })).toBe(false);
    expect(isPreviewSong({ ...SONG, artist: 42 })).toBe(false);
    expect(isPreviewSong({ ...SONG, autoplay: true })).toBe(false);
    const { artist: _artist, ...missing } = SONG;
    expect(isPreviewSong(missing)).toBe(false);
    expect(isPreviewSong({ ...SONG, provider: 'spotify' })).toBe(false);
    expect(isPreviewSong(null)).toBe(false);
  });
});

describe('previewSongFromResult', () => {
  it('reads a catalog result, dropping the tracking parameter and keeping larger artwork', () => {
    expect(previewSongFromResult(RESULT, 'us')).toEqual(SONG);
  });

  it('cuts an overlong title rather than dropping the song', () => {
    const song = previewSongFromResult({ ...RESULT, trackName: 'a'.repeat(400) }, 'us');
    expect(song?.title.length).toBe(200);
    expect(song?.title.endsWith('…')).toBe(true);
  });

  it('skips results without a preview, that are not songs, or that point elsewhere', () => {
    const { previewUrl: _preview, ...noPreview } = RESULT;
    expect(previewSongFromResult(noPreview, 'us')).toBeNull();
    expect(previewSongFromResult({ ...RESULT, kind: 'music-video' }, 'us')).toBeNull();
    expect(previewSongFromResult({ ...RESULT, previewUrl: 'https://evil.example/a.m4a' }, 'us')).toBeNull();
    expect(previewSongFromResult({ ...RESULT, trackId: '1469577741' }, 'us')).toBeNull();
    expect(previewSongFromResult(RESULT, 'gb')).toBeNull();
    expect(previewSongFromResult('song', 'us')).toBeNull();
  });
});

describe('artworkAt and storefrontFor', () => {
  it('asks Apple’s image host for another size', () => {
    expect(artworkAt(SONG.artwork, 120)).toMatch(/\/120x120bb\.jpg$/);
  });

  it('reads the store from a language tag, defaulting to the United States', () => {
    expect(storefrontFor('en-GB')).toBe('gb');
    expect(storefrontFor('pt_BR')).toBe('br');
    expect(storefrontFor('en')).toBe('us');
    expect(storefrontFor('zh-Hant-TW')).toBe('us');
    expect(storefrontFor(undefined)).toBe('us');
  });
});
