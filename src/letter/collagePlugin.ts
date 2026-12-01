import type { Node as ProseMirrorNode } from '@tiptap/pm/model';
import { Plugin, PluginKey, type EditorState } from '@tiptap/pm/state';
import { Decoration, DecorationSet } from '@tiptap/pm/view';
import { collageBlock, collageLayout, type CollagePlace } from './collage';
import { FREE_LAYOUT_QUERY } from './freeLayout';

/**
 * Draws collages (see `collage.ts`) on a phone, in the editor and the reader
 * alike. Below the phone breakpoint every block of a collage is given
 * `data-collage` and its scale and left edge as `--ck` and `--cx`, which the
 * stylesheet draws it by; at wider screens nothing is added, so the wide
 * layout is exactly as written. The node views read the same facts from
 * their decorations through `collageOf`.
 */

interface CollageState {
  narrow: boolean;
  decorations: DecorationSet;
}

export const collageKey = new PluginKey<CollageState>('letterCollage');

/** The collage facts a decoration carries, for node views to read. */
interface CollageSpec {
  collage: CollagePlace;
}

function narrowNow(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && !window.matchMedia(FREE_LAYOUT_QUERY).matches;
}

function build(doc: ProseMirrorNode, narrow: boolean, photoAspect: (hash: string) => number | undefined): DecorationSet {
  if (!narrow) return DecorationSet.empty;
  const nodes: { node: ProseMirrorNode; pos: number }[] = [];
  doc.forEach((node, pos) => nodes.push({ node, pos }));
  const places = collageLayout(
    nodes.map(({ node }) => collageBlock(node.type.name, node.attrs, node.type.name === 'paragraph' && node.content.size === 0, photoAspect)),
  );
  const decorations: Decoration[] = [];
  places.forEach((place, i) => {
    if (!place) return;
    const { node, pos } = nodes[i];
    const spec: CollageSpec = { collage: place };
    decorations.push(
      Decoration.node(pos, pos + node.nodeSize, { 'data-collage': '', style: `--ck: ${place.scale}; --cx: ${place.left}` }, spec),
    );
  });
  return DecorationSet.create(doc, decorations);
}

export function collagePlugin(photoAspect: (hash: string) => number | undefined): Plugin<CollageState> {
  return new Plugin<CollageState>({
    key: collageKey,
    state: {
      init: (_, state) => {
        const narrow = narrowNow();
        return { narrow, decorations: build(state.doc, narrow, photoAspect) };
      },
      apply: (tr, value) => {
        const meta = tr.getMeta(collageKey) as boolean | undefined;
        const narrow = meta ?? value.narrow;
        if (!tr.docChanged && narrow === value.narrow) return value;
        return { narrow, decorations: build(tr.doc, narrow, photoAspect) };
      },
    },
    view: (view) => {
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return {};
      const list = window.matchMedia(FREE_LAYOUT_QUERY);
      const onChange = () => {
        if (!view.isDestroyed) view.dispatch(view.state.tr.setMeta(collageKey, !list.matches).setMeta('addToHistory', false));
      };
      list.addEventListener('change', onChange);
      return { destroy: () => list.removeEventListener('change', onChange) };
    },
    props: {
      decorations: (state) => collageKey.getState(state)?.decorations,
    },
  });
}

/** The collage a node view's node is drawn in on a phone, from the decorations it was given, or null. */
export function collageOf(decorations: readonly { spec: unknown }[] | undefined): CollagePlace | null {
  for (const decoration of decorations ?? []) {
    const spec = decoration.spec as Partial<CollageSpec> | undefined;
    if (spec?.collage) return spec.collage;
  }
  return null;
}

/** The collage the top-level node at `pos` is drawn in on a phone, or null. */
export function collageAt(state: EditorState, pos: number): CollagePlace | null {
  const set = collageKey.getState(state)?.decorations;
  if (!set) return null;
  const node = state.doc.nodeAt(pos);
  if (!node) return null;
  return collageOf(set.find(pos, pos + node.nodeSize, (spec) => Boolean((spec as Partial<CollageSpec>).collage)));
}
