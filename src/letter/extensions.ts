import { Extension, getSchema, Node, type Extensions, type JSONContent } from '@tiptap/core';
import type { Schema } from '@tiptap/pm/model';
import { ReactNodeViewRenderer } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import Underline from '@tiptap/extension-underline';
import Link from '@tiptap/extension-link';
import {
  EMBED_ATTRS,
  EMBED_NODE,
  IMAGE_ATTRS,
  IMAGE_NODE,
  isAssetHash,
  STICKER_ATTRS,
  STICKER_NODE,
  type AssetRef,
  type AssetResolver,
} from '../core/model';
import { isAllowedEmbed } from './embeds';
import { EmbedView } from './EmbedView';
import { ImageView } from './ImageView';
import { clampImageWidth } from './imageWidth';
import { collagePlugin } from './collagePlugin';
import { freeImagesPlugin } from './freeLayout';
import { cleanPlacementAttrs, FLOW_PLACEMENT, readPlacement } from './placement';
import { inferPhotoStickers, readPhotoStickers } from './photoStickers';
import { photoStickerPlugin } from './photoStickerEditing';
import { cleanStickerAttrs } from './stickerPlacement';
import { StickerView } from './StickerView';

export { clampImageWidth, MIN_IMAGE_WIDTH } from './imageWidth';

/**
 * The one schema a letter is written and read in. The editor and the
 * read-only view both build their Tiptap instance from `letterExtensions`, so
 * a letter renders the same way in both, and a body produced by one always
 * loads in the other.
 */

/** Where image nodes find their pixels and their intrinsic size. */
export interface LetterMedia {
  /** Resolves an image hash to a URL the browser can load. */
  resolveAsset: AssetResolver;
  /** The letter's record of an image, used to reserve its aspect ratio before it loads. */
  assetFor: (hash: string) => AssetRef | undefined;
}

export interface LetterImageOptions {
  media: LetterMedia | null;
}

function parseJSON(value: string | null): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

/** The facts decorations hand a node view (its collage, its selected sticker), for telling whether they changed. */
function decorationFacts(decorations: readonly { spec: unknown }[]): string {
  return JSON.stringify(decorations.map((decoration) => decoration.spec));
}

/**
 * Node views here read their decorations (see collagePlugin.ts and
 * photoStickerEditing.ts), so they are drawn again when those change as well
 * as when their node does.
 */
const redrawOnDecorations = {
  update: ({
    oldNode,
    newNode,
    oldDecorations,
    newDecorations,
    updateProps,
  }: {
    oldNode: unknown;
    newNode: unknown;
    oldDecorations: readonly { spec: unknown }[];
    newDecorations: readonly { spec: unknown }[];
    updateProps: () => void;
  }) => {
    if (oldNode !== newNode || decorationFacts(oldDecorations) !== decorationFacts(newDecorations)) updateProps();
    return true;
  },
};

const LetterImage = Node.create<LetterImageOptions>({
  name: IMAGE_NODE,
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addOptions() {
    return { media: null };
  },

  addAttributes() {
    return {
      [IMAGE_ATTRS.hash]: { default: '', rendered: false },
      [IMAGE_ATTRS.alt]: { default: '', rendered: false },
      [IMAGE_ATTRS.width]: { default: 1, rendered: false },
      [IMAGE_ATTRS.placement]: { default: FLOW_PLACEMENT.placement, rendered: false },
      [IMAGE_ATTRS.x]: { default: FLOW_PLACEMENT.x, rendered: false },
      [IMAGE_ATTRS.y]: { default: FLOW_PLACEMENT.y, rendered: false },
      [IMAGE_ATTRS.rotate]: { default: FLOW_PLACEMENT.rotate, rendered: false },
      [IMAGE_ATTRS.z]: { default: FLOW_PLACEMENT.z, rendered: false },
      [IMAGE_ATTRS.stickers]: { default: [], rendered: false },
    };
  },

  addProseMirrorPlugins() {
    const { media } = this.options;
    const photoAspect = (hash: string) => {
      const asset = media?.assetFor(hash);
      return asset && asset.width > 0 ? asset.height / asset.width : undefined;
    };
    return [freeImagesPlugin(), collagePlugin(photoAspect)];
  },

  parseHTML() {
    return [
      {
        tag: 'figure[data-letter-image]',
        // Copying an image within a letter works; an image from elsewhere has
        // no stored bytes or size in this letter, so it is left out. A pasted
        // photo always lands in the text at the cursor, so placement is not
        // read; the stickers on it come with it.
        getAttrs: (element) => {
          const hash = element.getAttribute('data-hash');
          if (!isAssetHash(hash) || !this.options.media?.assetFor(hash)) return false;
          return {
            [IMAGE_ATTRS.hash]: hash,
            [IMAGE_ATTRS.alt]: element.getAttribute('data-alt') ?? '',
            [IMAGE_ATTRS.width]: clampImageWidth(element.getAttribute('data-width')),
            [IMAGE_ATTRS.stickers]: readPhotoStickers(parseJSON(element.getAttribute('data-stickers'))),
          };
        },
      },
    ];
  },

  renderHTML({ node }) {
    return [
      'figure',
      {
        'data-letter-image': '',
        'data-hash': String(node.attrs[IMAGE_ATTRS.hash]),
        'data-alt': String(node.attrs[IMAGE_ATTRS.alt]),
        'data-width': String(node.attrs[IMAGE_ATTRS.width]),
        'data-stickers': JSON.stringify(readPhotoStickers(node.attrs[IMAGE_ATTRS.stickers])),
      },
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ImageView, {
      ...redrawOnDecorations,
      as: 'div',
      className: 'letter-node',
      // The outer element is the photo's place in the flow; the stylesheet gives a free one no height there.
      attrs: ({ node }) => ({ 'data-placement': readPlacement(node.attrs).placement }),
    });
  },
});

/**
 * A sticker: an atom whose place in the document is its anchor, drawn over
 * the text from there. Its attributes have no defaults the server would
 * accept on their own, so `cleanStickerAttrs` fills every one when a sticker
 * is parsed, and the editor always creates stickers with all of them.
 */
const LetterSticker = Node.create({
  name: STICKER_NODE,
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      [STICKER_ATTRS.sticker]: { default: 'stamp', rendered: false },
      [STICKER_ATTRS.width]: { default: 0.15, rendered: false },
      [STICKER_ATTRS.x]: { default: 0, rendered: false },
      [STICKER_ATTRS.y]: { default: 0, rendered: false },
      [STICKER_ATTRS.rotate]: { default: 0, rendered: false },
      [STICKER_ATTRS.z]: { default: 0, rendered: false },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-letter-sticker]',
        // A sticker copied within a note pastes as the same sticker at the same place from its new anchor.
        getAttrs: (element) =>
          cleanStickerAttrs({
            [STICKER_ATTRS.sticker]: element.getAttribute('data-sticker'),
            [STICKER_ATTRS.width]: Number(element.getAttribute('data-width')),
            [STICKER_ATTRS.x]: Number(element.getAttribute('data-x')),
            [STICKER_ATTRS.y]: Number(element.getAttribute('data-y')),
            [STICKER_ATTRS.rotate]: Number(element.getAttribute('data-rotate')),
            [STICKER_ATTRS.z]: Number(element.getAttribute('data-z')),
          }) ?? false,
      },
    ];
  },

  renderHTML({ node }) {
    return [
      'div',
      {
        'data-letter-sticker': '',
        'data-sticker': String(node.attrs[STICKER_ATTRS.sticker]),
        'data-width': String(node.attrs[STICKER_ATTRS.width]),
        'data-x': String(node.attrs[STICKER_ATTRS.x]),
        'data-y': String(node.attrs[STICKER_ATTRS.y]),
        'data-rotate': String(node.attrs[STICKER_ATTRS.rotate]),
        'data-z': String(node.attrs[STICKER_ATTRS.z]),
      },
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(StickerView, {
      ...redrawOnDecorations,
      as: 'div',
      className: 'letter-node',
      // Like a free photo's, the outer element is only the anchor; the stylesheet gives it no height.
      attrs: { 'data-placement': 'free', 'data-kind': 'sticker' },
    });
  },
});

/**
 * Selecting, moving and removing a sticker stuck on a photo. Its keys come
 * before the editor's own, which would otherwise act on the whole photo.
 */
const PhotoStickerEditing = Extension.create({
  name: 'photoStickerEditing',
  priority: 1000,
  addProseMirrorPlugins() {
    return [photoStickerPlugin()];
  },
});

const LetterEmbed = Node.create({
  name: EMBED_NODE,
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      [EMBED_ATTRS.provider]: { default: '', rendered: false },
      [EMBED_ATTRS.src]: { default: '', rendered: false },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-letter-embed]',
        getAttrs: (element) => {
          const attrs = {
            [EMBED_ATTRS.provider]: element.getAttribute('data-provider'),
            [EMBED_ATTRS.src]: element.getAttribute('data-src'),
          };
          return isAllowedEmbed(attrs) ? attrs : false;
        },
      },
    ];
  },

  renderHTML({ node }) {
    return [
      'div',
      {
        'data-letter-embed': '',
        'data-provider': String(node.attrs[EMBED_ATTRS.provider]),
        'data-src': String(node.attrs[EMBED_ATTRS.src]),
      },
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(EmbedView, { as: 'div', className: 'letter-node' });
  },
});

/** The extensions that define a letter's schema and how its nodes render. */
export function letterExtensions(media: LetterMedia | null): Extensions {
  return [
    StarterKit.configure({
      heading: { levels: [1, 2, 3] },
      codeBlock: false,
      link: false,
      underline: false,
      // Drawn by the stylesheet in the note's accent, so it shows on every theme.
      dropcursor: { color: false, width: 2, class: 'ws-dropcursor' },
    }),
    Underline,
    Link.configure({ openOnClick: false, defaultProtocol: 'https' }),
    LetterImage.configure({ media }),
    LetterSticker,
    LetterEmbed,
    PhotoStickerEditing,
  ];
}

let schemaCache: Schema | null = null;

/** The letter schema on its own, for checking content without building an editor. */
export function letterSchema(): Schema {
  if (!schemaCache) schemaCache = getSchema(letterExtensions(null));
  return schemaCache;
}

const EMPTY_DOC: JSONContent = { type: 'doc', content: [{ type: 'paragraph' }] };

function pruneUnknown(node: JSONContent, schema: Schema, depth: number): JSONContent | null {
  if (depth > 64 || !node.type || !schema.nodes[node.type]) return null;
  if (node.type === EMBED_NODE && !isAllowedEmbed(node.attrs)) return null;
  if (node.type === IMAGE_NODE && !isAssetHash(node.attrs?.[IMAGE_ATTRS.hash])) return null;
  const sticker = node.type === STICKER_NODE ? cleanStickerAttrs(node.attrs) : null;
  if (node.type === STICKER_NODE && !sticker) return null;
  const next: JSONContent = { ...node };
  if (node.type === IMAGE_NODE && node.attrs) {
    next.attrs = cleanPlacementAttrs(node.attrs);
    if (IMAGE_ATTRS.stickers in next.attrs) next.attrs[IMAGE_ATTRS.stickers] = readPhotoStickers(next.attrs[IMAGE_ATTRS.stickers]);
  }
  if (sticker) next.attrs = sticker;
  if (node.marks) next.marks = node.marks.filter((mark) => Boolean(schema.marks[mark.type]));
  if (node.content) {
    next.content = node.content
      .map((child) => pruneUnknown(child, schema, depth + 1))
      .filter((child): child is JSONContent => child !== null);
  }
  return next;
}

/**
 * A body that is safe to hand to the editor or the reader. Nodes and marks
 * this schema does not know, embeds outside the allowlist and images without
 * a valid hash and stickers outside the built-in set are dropped, so one bad
 * node cannot blank a whole letter. A body whose structure still does not fit
 * the schema becomes an empty page. A body stored before stickers could be
 * stuck on photos has the stickers that sat on a photo stuck onto it (see
 * `inferPhotoStickers`), which needs the letter's image records for the
 * photos' shapes.
 */
export function letterContent(body: JSONContent, assets: readonly AssetRef[] = []): JSONContent {
  const schema = letterSchema();
  const pruned = body.type === 'doc' ? pruneUnknown(body, schema, 0) : null;
  if (!pruned) return EMPTY_DOC;
  const aspect = (hash: string) => {
    const asset = assets.find((entry) => entry.hash === hash);
    return asset && asset.width > 0 ? asset.height / asset.width : undefined;
  };
  return checked(inferPhotoStickers(pruned, aspect), schema);
}

function checked(pruned: JSONContent, schema: Schema): JSONContent {
  try {
    schema.nodeFromJSON(pruned).check();
    return pruned;
  } catch {
    return EMPTY_DOC;
  }
}
