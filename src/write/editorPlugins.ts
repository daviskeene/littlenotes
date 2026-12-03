import { Extension } from '@tiptap/core';
import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { STICKER_NODE } from '../core/model';

/**
 * The position of the empty paragraph that shows the note's prompt, or null
 * when the prompt should not show. It shows while the body holds no words
 * and nothing set into the text: only empty paragraphs and stickers, which
 * sit over the page rather than in it. A photo, a player, a rule or a single
 * character hides it.
 */
export function promptPosition(doc: ProseMirrorNode): number | null {
  let target: number | null = null;
  let blank = true;
  doc.forEach((child, offset) => {
    if (!blank) return;
    if (child.type.name === STICKER_NODE) return;
    if (child.type.name !== 'paragraph' || child.content.size > 0) {
      blank = false;
      return;
    }
    if (target === null) target = offset;
  });
  return blank ? target : null;
}

/**
 * Draws `prompt` in the first empty paragraph of a blank body, as the
 * placeholder the stylesheet shows through `data-placeholder`. Accepts a
 * getter when the prompt can change over the editor's life (such as detaching
 * a reply link).
 */
export function promptExtension(prompt: string | (() => string)) {
  const resolvePrompt = typeof prompt === 'function' ? prompt : () => prompt;
  return Extension.create({
    name: 'letterPrompt',
    addProseMirrorPlugins() {
      return [
        new Plugin({
          key: new PluginKey('letterPrompt'),
          props: {
            decorations: (state) => {
              const pos = promptPosition(state.doc);
              const node = pos === null ? null : state.doc.nodeAt(pos);
              if (pos === null || !node) return null;
              return DecorationSet.create(state.doc, [
                Decoration.node(pos, pos + node.nodeSize, { class: 'ws-prompt', 'data-placeholder': resolvePrompt() }),
              ]);
            },
          },
        }),
      ];
    },
  });
}

const heldKey = new PluginKey<boolean>('heldSelection');

/**
 * Keeps selected text visibly marked while focus is elsewhere, such as on a
 * tray that is about to style it; the browser stops drawing the editor's
 * selection once the editor loses focus. Tiptap marks focus changes with the
 * `focus` and `blur` transaction metadata, which this follows.
 */
export const HeldSelection = Extension.create({
  name: 'heldSelection',
  addProseMirrorPlugins() {
    return [
      new Plugin<boolean>({
        key: heldKey,
        state: {
          init: () => false,
          apply(tr, focused) {
            if (tr.getMeta('focus')) return true;
            if (tr.getMeta('blur')) return false;
            return focused;
          },
        },
        props: {
          decorations: (state) => {
            const focused = heldKey.getState(state);
            const { selection } = state;
            if (focused || !(selection instanceof TextSelection) || selection.empty) return null;
            return DecorationSet.create(state.doc, [
              Decoration.inline(selection.from, selection.to, { class: 'ws-held-selection' }),
            ]);
          },
        },
      }),
    ];
  },
});
