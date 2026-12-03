import type { JSONContent } from '@tiptap/core';
import {
  TEMPLATE_IDS,
  newLetter,
  type Letter,
  type TemplateId,
} from '../core/model';
import { DEFAULT_OPENING_ID } from '../read/openingIds';
import type { ThemeId } from '../theme/ids';

/**
 * The theme each template starts in, matched to its mood: a bright print for
 * a birthday, an album page for thanks, soft rose for thinking of someone, a
 * joke for no reason at all, and the plain page for a blank start.
 */
export const TEMPLATE_THEMES: Record<TemplateId, ThemeId> = {
  birthday: 'riso',
  thankYou: 'grove',
  thinkingOfYou: 'blush',
  justBecause: 'pop',
  blank: 'plain',
};

/** Every template, in the order the picker shows them. */
export const TEMPLATES: readonly TemplateId[] = TEMPLATE_IDS;

/** A new, empty note begun from `template`, in that template's theme. */
export function letterFromTemplate(template: TemplateId, now: number = Date.now()): Letter {
  return { ...newLetter(now), template, theme: TEMPLATE_THEMES[template] };
}

/** True when a node holds nothing a writer put there: no text, no photo, sticker or player. */
function isBlankNode(node: JSONContent): boolean {
  if (node.type === 'text') return (node.text ?? '').trim() === '';
  if (node.type !== 'paragraph' && node.type !== 'doc') return false;
  return (node.content ?? []).every(isBlankNode);
}

/**
 * True for a note that was started and then left exactly as it began: never
 * sent, with no title, name, text, photo, sticker or song, and still in its
 * template's theme. Such a note says nothing, so home removes it rather than
 * keep an empty card. Changing the theme, or adding anything at all, keeps it.
 */
export function isUntouched(letter: Letter): boolean {
  if (letter.sent) return false;
  if (letter.title.trim() !== '' || letter.from.trim() !== '') return false;
  if (letter.assets.length > 0 || letter.soundtrack) return false;
  if (letter.theme !== TEMPLATE_THEMES[letter.template ?? 'blank']) return false;
  if (letter.opening !== DEFAULT_OPENING_ID) return false;
  return isBlankNode(letter.body);
}

export type NoteFilter = 'all' | 'drafts' | 'sent';

/** The notes a filter shows, keeping their order. */
export function filterLetters(letters: readonly Letter[], filter: NoteFilter): Letter[] {
  switch (filter) {
    case 'all':
      return [...letters];
    case 'drafts':
      return letters.filter((letter) => !letter.sent);
    case 'sent':
      return letters.filter((letter) => letter.sent !== null);
  }
}

/** Newest first: a sent note by its latest send or edit, a draft by its latest edit. */
export function newestFirst(letters: readonly Letter[]): Letter[] {
  return [...letters].sort((a, b) => b.updatedAt - a.updatedAt);
}
