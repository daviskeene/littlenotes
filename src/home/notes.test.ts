import { describe, expect, it } from 'vitest';
import { IMAGE_NODE, TEMPLATE_IDS, type Letter } from '../core/model';
import { copy } from '../copy';
import {
  TEMPLATE_THEMES,
  filterLetters,
  isUntouched,
  letterFromTemplate,
  newestFirst,
} from './notes';

const HASH_A = 'a'.repeat(64);

function paragraph(text?: string) {
  return { type: 'paragraph', ...(text === undefined ? {} : { content: [{ type: 'text', text }] }) };
}

function image(hash: string) {
  return { type: IMAGE_NODE, attrs: { hash, alt: '', width: 1 } };
}

describe('templates', () => {
  it('covers exactly the templates the copy names', () => {
    expect([...TEMPLATE_IDS].sort()).toEqual(Object.keys(copy.templates).sort());
    expect(Object.keys(TEMPLATE_THEMES).sort()).toEqual([...TEMPLATE_IDS].sort());
  });

  it('starts a note with the template and its theme, and a blank one plain', () => {
    const birthday = letterFromTemplate('birthday', 42);
    expect(birthday.template).toBe('birthday');
    expect(birthday.theme).toBe('riso');
    expect(letterFromTemplate('thankYou').theme).toBe('grove');
    expect(letterFromTemplate('thinkingOfYou').theme).toBe('blush');
    expect(letterFromTemplate('justBecause').theme).toBe('pop');
    expect(birthday.createdAt).toBe(42);
    expect(birthday.updatedAt).toBe(42);
    expect(birthday.title).toBe('');
    expect(birthday.sent).toBeNull();
    expect(letterFromTemplate('blank').theme).toBe('plain');
    expect(letterFromTemplate('thankYou').id).not.toBe(letterFromTemplate('thankYou').id);
  });
});

describe('isUntouched', () => {
  const fresh = (): Letter => letterFromTemplate('thinkingOfYou', 1);

  it('is true for a note exactly as its template began it', () => {
    expect(isUntouched(fresh())).toBe(true);
    expect(isUntouched({ ...fresh(), updatedAt: 99 })).toBe(true);
    expect(isUntouched({ ...fresh(), body: { type: 'doc', content: [paragraph('  '), paragraph()] } })).toBe(true);
    expect(isUntouched({ ...letterFromTemplate('blank'), template: undefined })).toBe(true);
  });

  it('keeps a note with only a theme change, an opening change, a photo, a sticker, a song, a title, a name or text', () => {
    expect(isUntouched({ ...fresh(), theme: 'afterhours' })).toBe(false);
    expect(isUntouched({ ...fresh(), opening: 'confetti' })).toBe(false);
    expect(
      isUntouched({
        ...fresh(),
        body: { type: 'doc', content: [image(HASH_A)] },
        assets: [{ hash: HASH_A, mime: 'image/png', bytes: 1, width: 1, height: 1 }],
      }),
    ).toBe(false);
    expect(isUntouched({ ...fresh(), body: { type: 'doc', content: [{ type: 'letterSticker', attrs: {} }] } })).toBe(false);
    expect(isUntouched({ ...fresh(), soundtrack: { provider: 'spotify', src: 'x' } })).toBe(false);
    expect(isUntouched({ ...fresh(), title: 'Hi' })).toBe(false);
    expect(isUntouched({ ...fresh(), from: 'Maya' })).toBe(false);
    expect(isUntouched({ ...fresh(), body: { type: 'doc', content: [paragraph('x')] } })).toBe(false);
  });

  it('never discards a sent note', () => {
    expect(
      isUntouched({ ...fresh(), sent: { remoteId: 'r', editToken: 't', visibility: 'link', sentAt: 1 } }),
    ).toBe(false);
  });
});

describe('filters', () => {
  const draft = { ...letterFromTemplate('blank'), id: 'd' };
  const sent = {
    ...letterFromTemplate('blank'),
    id: 's',
    sent: { remoteId: 'r', editToken: 't', visibility: 'link' as const, sentAt: 1 },
  };

  it('shows everything, only drafts or only sent notes, in order', () => {
    expect(filterLetters([sent, draft], 'all').map((l) => l.id)).toEqual(['s', 'd']);
    expect(filterLetters([sent, draft], 'drafts').map((l) => l.id)).toEqual(['d']);
    expect(filterLetters([sent, draft], 'sent').map((l) => l.id)).toEqual(['s']);
    expect(filterLetters([draft], 'sent')).toEqual([]);
  });

  it('sorts newest first by last edit', () => {
    const older = { ...draft, id: 'o', updatedAt: 1 };
    const newer = { ...draft, id: 'n', updatedAt: 2 };
    expect(newestFirst([older, newer]).map((l) => l.id)).toEqual(['n', 'o']);
  });
});
