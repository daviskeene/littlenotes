import { describe, expect, it } from 'vitest';
import { notePath, parseRoute, writePath } from './route';

function at(url: string) {
  const { pathname, search } = new URL(url, 'https://notes.test');
  return parseRoute({ pathname, search });
}

describe('parseRoute', () => {
  it('treats the root as home', () => {
    expect(at('/')).toEqual({ name: 'home' });
  });

  it('edits a note at /w/:id', () => {
    expect(at('/w/abc')).toEqual({ name: 'write', letterId: 'abc' });
    expect(at('/w/abc/')).toEqual({ name: 'write', letterId: 'abc' });
  });

  it('sends /w without an id home', () => {
    expect(at('/w')).toEqual({ name: 'home' });
    expect(at('/w/')).toEqual({ name: 'home' });
  });

  it('builds editor paths that parse back to the same id', () => {
    for (const id of ['abc', 'a b', 'ü/é?#']) {
      const { pathname, search } = new URL(writePath(id), 'https://notes.test');
      expect(parseRoute({ pathname, search })).toEqual({ name: 'write', letterId: id });
    }
  });

  it('reads a sent letter at /n/:id', () => {
    expect(at('/n/xyz')).toEqual({ name: 'read', remoteId: 'xyz' });
    expect(at('/n/a%20b')).toEqual({ name: 'read', remoteId: 'a b' });
    for (const id of ['xyz', 'a b', 'A_b-123']) {
      const { pathname, search } = new URL(notePath(id), 'https://notes.test');
      expect(parseRoute({ pathname, search })).toEqual({ name: 'read', remoteId: id });
    }
  });

  it('shows old share links and ignores their theme', () => {
    expect(at('/?text=hello%20there%0Afriend&theme=dark')).toEqual({
      name: 'legacy',
      text: 'hello there\nfriend',
    });
  });

  it('shows the about page at /about', () => {
    expect(at('/about')).toEqual({ name: 'about' });
    expect(at('/about/')).toEqual({ name: 'about' });
    expect(at('/about?text=hi')).toEqual({ name: 'about' });
    expect(at('/about/x')).toEqual({ name: 'home' });
  });

  it('shows the styleguide at /styleguide in development builds', () => {
    // Vitest runs as a development build; production builds replace the check with false.
    expect(at('/styleguide')).toEqual({ name: 'styleguide' });
    expect(at('/styleguide/x')).toEqual({ name: 'home' });
  });

  it('falls back to home for anything else', () => {
    expect(at('/?text=')).toEqual({ name: 'home' });
    expect(at('/?theme=dark')).toEqual({ name: 'home' });
    expect(at('/l/xyz')).toEqual({ name: 'home' });
    expect(at('/n/a/b')).toEqual({ name: 'home' });
    expect(at('/w/%E0%A4%A')).toEqual({ name: 'home' });
    expect(at('/somewhere')).toEqual({ name: 'home' });
  });
});
