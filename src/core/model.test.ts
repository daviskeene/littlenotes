import { describe, expect, it } from 'vitest';
import { OPENING_IDS } from '../read/openingIds';
import {
  REPLY_LIMITS,
  TEMPLATE_IDS,
  newLetter,
  parseLetter,
  parseReplyRef,
  parseSnapshot,
  toSnapshot,
  type Letter,
  type ReplyRef,
} from './model';

const sent = { remoteId: 'r1', editToken: 'tok', sentAt: 5 };

function roundTrip(letter: Letter): Letter | null {
  // Backups and IndexedDB both store the letter as plain JSON-compatible data.
  return parseLetter(JSON.parse(JSON.stringify(letter)));
}

describe('parseLetter sent records', () => {
  it('keeps the passcode of a passcode letter', () => {
    const letter: Letter = { ...newLetter(), sent: { ...sent, visibility: 'passcode', passcode: 'open sesame' } };
    expect(roundTrip(letter)?.sent).toEqual({ ...sent, visibility: 'passcode', passcode: 'open sesame' });
  });

  it('accepts records without a passcode', () => {
    const letter: Letter = { ...newLetter(), sent: { ...sent, visibility: 'passcode' } };
    expect(roundTrip(letter)?.sent).toEqual({ ...sent, visibility: 'passcode' });
  });

  it('drops a passcode on a link letter or one that is not a string', () => {
    const link = parseLetter({ ...newLetter(), sent: { ...sent, visibility: 'link', passcode: 'x1234' } });
    expect(link?.sent).toEqual({ ...sent, visibility: 'link' });
    const bad = parseLetter({ ...newLetter(), sent: { ...sent, visibility: 'passcode', passcode: 42 } });
    expect(bad?.sent).toEqual({ ...sent, visibility: 'passcode' });
  });
});

describe('soundtrack', () => {
  const song = { provider: 'spotify', src: 'https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT' } as const;

  it('starts as none and travels from the letter to its snapshot', () => {
    expect(newLetter().soundtrack).toBeNull();
    const letter: Letter = { ...newLetter(), soundtrack: song };
    expect(roundTrip(letter)?.soundtrack).toEqual(song);
    expect(toSnapshot(letter, 1).soundtrack).toEqual(song);
    expect(parseSnapshot(toSnapshot(letter, 1))?.soundtrack).toEqual(song);
  });

  it('reads letters and snapshots stored without the field as having none', () => {
    const { soundtrack: _omit, ...stored } = newLetter();
    expect(parseLetter(stored)?.soundtrack).toBeNull();
    const { soundtrack: _none, ...snapshot } = toSnapshot(newLetter(), 1);
    expect(parseSnapshot(snapshot)?.soundtrack).toBeNull();
  });

  it('drops a malformed soundtrack without failing the letter, and copies only its fields', () => {
    expect(parseLetter({ ...newLetter(), soundtrack: 'spotify' })?.soundtrack).toBeNull();
    expect(parseLetter({ ...newLetter(), soundtrack: { provider: 'vimeo', src: 'x' } })?.soundtrack).toBeNull();
    expect(parseSnapshot({ ...toSnapshot(newLetter(), 1), soundtrack: { provider: 'youtube' } })?.soundtrack).toBeNull();
    expect(parseSnapshot({ ...toSnapshot(newLetter(), 1), soundtrack: { ...song, extra: 1 } })?.soundtrack).toEqual(song);
  });

  it('keeps an Apple preview song through drafts, backups and snapshots, copying only its fields', () => {
    const preview = {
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
    const letter: Letter = { ...newLetter(), soundtrack: preview };
    expect(roundTrip(letter)?.soundtrack).toEqual(preview);
    expect(parseSnapshot(toSnapshot(letter, 1))?.soundtrack).toEqual(preview);
    expect(parseLetter({ ...letter, soundtrack: { ...preview, extra: 1 } })?.soundtrack).toEqual(preview);
    expect(parseLetter({ ...letter, soundtrack: { ...preview, title: 7 } })?.soundtrack).toBeNull();
  });
});

describe('theme', () => {
  it('starts as plain and travels from the letter to its snapshot', () => {
    expect(newLetter().theme).toBe('plain');
    const letter: Letter = { ...newLetter(), theme: 'afterhours' };
    expect(roundTrip(letter)?.theme).toBe('afterhours');
    expect(toSnapshot(letter, 1).theme).toBe('afterhours');
    expect(parseSnapshot(toSnapshot(letter, 1))?.theme).toBe('afterhours');
  });

  it('reads every retired theme id as its successor, so an old note opens and is written back in it', () => {
    const successors = {
      fizz: 'riso',
      goof: 'pop',
      petal: 'blush',
      sunfade: 'grove',
      marmalade: 'grove',
      night: 'afterhours',
    } as const;
    for (const [old, successor] of Object.entries(successors)) {
      const stored = { ...newLetter(), theme: old };
      const letter = parseLetter(stored);
      expect(letter?.theme, old).toBe(successor);
      // A draft saved again, a backup written and a snapshot sent all carry the current id.
      expect(JSON.parse(JSON.stringify(letter)).theme, old).toBe(successor);
      expect(toSnapshot(letter as Letter, 1).theme, old).toBe(successor);
      expect(parseSnapshot({ ...toSnapshot(newLetter(), 1), theme: old })?.theme, old).toBe(successor);
    }
  });

  it('reads letters and snapshots stored without a theme, or with an unknown one, as plain', () => {
    const { theme: _omit, ...stored } = newLetter();
    expect(parseLetter(stored)?.theme).toBe('plain');
    const { theme: _none, ...snapshot } = toSnapshot(newLetter(), 1);
    expect(parseSnapshot(snapshot)?.theme).toBe('plain');
    expect(parseLetter({ ...newLetter(), theme: 'neon' })?.theme).toBe('plain');
    expect(parseLetter({ ...newLetter(), theme: 'constructor' })?.theme).toBe('plain');
    expect(parseSnapshot({ ...toSnapshot(newLetter(), 1), theme: 7 })?.theme).toBe('plain');
  });
});

describe('template', () => {
  it('round-trips every template id and stays out of the snapshot', () => {
    for (const template of TEMPLATE_IDS) {
      const letter: Letter = { ...newLetter(), template };
      expect(roundTrip(letter)?.template).toBe(template);
      expect('template' in toSnapshot(letter, 1)).toBe(false);
    }
  });

  it('reads a letter stored without a template, or with an unknown one, as blank', () => {
    expect(parseLetter(newLetter())?.template).toBe('blank');
    expect(parseLetter({ ...newLetter(), template: 'wedding' })?.template).toBe('blank');
    expect(parseLetter({ ...newLetter(), template: 3 })?.template).toBe('blank');
  });
});

describe('opening', () => {
  it('starts as bloom and travels from the letter to its snapshot for every opening id', () => {
    expect(newLetter().opening).toBe('bloom');
    for (const opening of OPENING_IDS) {
      const letter: Letter = { ...newLetter(), opening };
      expect(roundTrip(letter)?.opening, opening).toBe(opening);
      expect(toSnapshot(letter, 1).opening, opening).toBe(opening);
      expect(parseSnapshot(toSnapshot(letter, 1))?.opening, opening).toBe(opening);
    }
  });

  it('reads letters and snapshots stored without an opening, or with an unknown one, as bloom', () => {
    const { opening: _omit, ...stored } = newLetter();
    expect(parseLetter(stored)?.opening).toBe('bloom');
    const { opening: _none, ...snapshot } = toSnapshot(newLetter(), 1);
    expect(parseSnapshot(snapshot)?.opening).toBe('bloom');
    expect(parseLetter({ ...newLetter(), opening: 'fireworks' })?.opening).toBe('bloom');
    expect(parseSnapshot({ ...toSnapshot(newLetter(), 1), opening: 7 })?.opening).toBe('bloom');
  });
});

describe('replyTo', () => {
  const ref: ReplyRef = {
    remoteId: 'A'.repeat(22),
    from: 'Ana',
    title: 'Summer in Lisbon',
    theme: 'grove',
  };

  it('is omitted on a fresh letter and travels from a reply letter to its snapshot', () => {
    expect(newLetter().replyTo).toBeUndefined();
    expect('replyTo' in toSnapshot(newLetter(), 1)).toBe(false);

    const letter: Letter = { ...newLetter(), replyTo: ref };
    expect(roundTrip(letter)?.replyTo).toEqual(ref);
    expect(toSnapshot(letter, 1).replyTo).toEqual(ref);
    expect(parseSnapshot(toSnapshot(letter, 1))?.replyTo).toEqual(ref);
  });

  it('reads letters and snapshots stored without replyTo or with null cleanly', () => {
    expect(parseLetter({ ...newLetter(), replyTo: null })?.replyTo).toBeUndefined();
    expect(parseSnapshot({ ...toSnapshot(newLetter(), 1), replyTo: null })?.replyTo).toBeUndefined();
    expect('replyTo' in toSnapshot({ ...newLetter(), replyTo: null }, 1)).toBe(false);
  });

  it('normalises retired theme aliases, strips extra fields, and clamps oversized strings', () => {
    const parsed = parseReplyRef({
      ...ref,
      theme: 'night',
      from: 'a'.repeat(REPLY_LIMITS.from + 20),
      title: 'b'.repeat(REPLY_LIMITS.title + 20),
      extra: 'ignored',
    });
    expect(parsed).toEqual({
      remoteId: ref.remoteId,
      from: 'a'.repeat(REPLY_LIMITS.from),
      title: 'b'.repeat(REPLY_LIMITS.title),
      theme: 'afterhours',
    });
    expect(parseReplyRef({ ...ref, theme: 'unknown' })?.theme).toBe('plain');
  });

  it('drops a malformed replyTo without failing the letter or snapshot', () => {
    for (const bad of [
      'not-an-object',
      [],
      { ...ref, remoteId: 'too-short' },
      { ...ref, remoteId: '../evil-path-123456789' },
      { ...ref, from: 42 },
      { ...ref, title: null },
    ]) {
      expect(parseLetter({ ...newLetter(), replyTo: bad })?.replyTo).toBeUndefined();
      expect(parseSnapshot({ ...toSnapshot(newLetter(), 1), replyTo: bad })?.replyTo).toBeUndefined();
    }
  });
});
