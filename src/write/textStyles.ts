import type { Editor } from '@tiptap/core';

/**
 * The block styles the Text tray offers, and how each maps onto the note's
 * schema without adding node types: a title-sized heading is heading level
 * 1, a heading is level 2 (level 3, which older notes may hold, reads as a
 * heading too), body is a plain paragraph, a quote is a blockquote around a
 * paragraph, and a list is a bulleted list (a numbered list in an older note
 * reads as a list).
 */
export const TEXT_STYLES = ['title', 'heading', 'body', 'quote', 'list'] as const;

export type TextStyle = (typeof TEXT_STYLES)[number];

/** Where the cursor's block sits: its heading level if it is a heading, and the wrappers around it. */
export interface BlockContext {
  heading: number | null;
  inQuote: boolean;
  inList: boolean;
}

/** The style a block in `context` shows as. A list wins over what is inside it, and a heading over a quote around it. */
export function activeTextStyle(context: BlockContext): TextStyle {
  if (context.inList) return 'list';
  if (context.heading === 1) return 'title';
  if (context.heading !== null) return 'heading';
  if (context.inQuote) return 'quote';
  return 'body';
}

/** What a style turns the block into: its own type, and the wrapper put around it, if any. */
export function textStyleTarget(style: TextStyle): {
  block: { type: 'heading'; level: 1 | 2 } | { type: 'paragraph' };
  wrap: 'blockquote' | 'bulletList' | null;
} {
  switch (style) {
    case 'title':
      return { block: { type: 'heading', level: 1 }, wrap: null };
    case 'heading':
      return { block: { type: 'heading', level: 2 }, wrap: null };
    case 'body':
      return { block: { type: 'paragraph' }, wrap: null };
    case 'quote':
      return { block: { type: 'paragraph' }, wrap: 'blockquote' };
    case 'list':
      return { block: { type: 'paragraph' }, wrap: 'bulletList' };
  }
}

/** Reads the context of the block holding the selection's start. */
export function blockContext(editor: Editor): BlockContext {
  const { $from } = editor.state.selection;
  let inQuote = false;
  let inList = false;
  for (let depth = $from.depth; depth > 0; depth -= 1) {
    const name = $from.node(depth).type.name;
    if (name === 'blockquote') inQuote = true;
    if (name === 'bulletList' || name === 'orderedList') inList = true;
  }
  const parent = $from.parent;
  const heading = parent.type.name === 'heading' ? Number(parent.attrs.level) : null;
  return { heading, inQuote, inList };
}

/**
 * Sets the selected blocks to `style` as one undo step: each is first made a
 * plain paragraph outside any quote or list, then given the style. It does
 * not move focus, so a tray button keeps the keyboard and the text keeps its
 * selection.
 */
export function applyTextStyle(editor: Editor, style: TextStyle): boolean {
  const { block, wrap } = textStyleTarget(style);
  let chain = editor.chain().clearNodes();
  if (block.type === 'heading') chain = chain.setHeading({ level: block.level });
  if (wrap === 'blockquote') chain = chain.setBlockquote();
  if (wrap === 'bulletList') chain = chain.toggleBulletList();
  return chain.run();
}
