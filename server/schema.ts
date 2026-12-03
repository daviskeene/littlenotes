import type { JSONContent } from '@tiptap/core';
import {
  EMBED_ATTRS,
  EMBED_NODE,
  FREE_IMAGE_LIMITS,
  IMAGE_ATTRS,
  IMAGE_NODE,
  IMAGE_PLACEMENTS,
  isAssetHash,
  isStickerId,
  PHOTO_STICKER_KEYS,
  PHOTO_STICKER_LIMITS,
  REPLY_LIMITS,
  REPLY_REF_KEYS,
  STICKER_ATTRS,
  STICKER_LIMITS,
  STICKER_NODE,
} from '../src/core/model.js';
import { isAllowedEmbed, isEmbedSoundtrack } from '../src/letter/embeds.js';
import { isPreviewSong } from '../src/letter/previewSong.js';
import { isOpeningId } from '../src/read/openingIds.js';
import { resolveThemeId } from '../src/theme/ids.js';
import { LETTER_ID_PATTERN } from './crypto.js';

/**
 * Strict validation of a letter body before it is stored, because every
 * reader's browser renders what is stored. `parseSnapshot` has already
 * checked the tree's shape; this walk decides what may appear in it: only the
 * node and mark types the editor produces, only the attributes each one
 * defines, with values of the expected kind, links only to http(s) and mailto,
 * embeds only through `isAllowedEmbed`, and images only by hashes the
 * snapshot lists.
 */

type AttrCheck = (value: unknown) => boolean;

const isNull = (value: unknown): boolean => value === null;
const optional =
  (check: AttrCheck): AttrCheck =>
  (value) =>
    value === null || check(value);
const shortString =
  (max: number): AttrCheck =>
  (value) =>
    typeof value === 'string' && value.length <= max;
const intInRange =
  (min: number, max: number): AttrCheck =>
  (value) =>
    typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
const numberInRange =
  (min: number, max: number): AttrCheck =>
  (value) =>
    typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
const oneOf =
  (...allowed: readonly unknown[]): AttrCheck =>
  (value) =>
    allowed.includes(value);

/**
 * A photo's stickers: an array of at most `PHOTO_STICKER_LIMITS.count`
 * records, each with exactly the fields of a `PhotoSticker`, a built-in
 * sticker id and every number within its range. A sticker stuck on a photo
 * lives inside that photo's node, so it can only ever refer to the photo it
 * is stored in.
 */
function isPhotoStickers(value: unknown): boolean {
  if (!Array.isArray(value) || value.length > PHOTO_STICKER_LIMITS.count) return false;
  const { edge, width, rotate, z } = PHOTO_STICKER_LIMITS;
  return value.every((item) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) return false;
    const keys = Object.keys(item);
    if (keys.length !== PHOTO_STICKER_KEYS.length || !PHOTO_STICKER_KEYS.every((name) => keys.includes(name))) return false;
    const record = item as Record<string, unknown>;
    return (
      isStickerId(record.sticker) &&
      numberInRange(-edge, 1 + edge)(record.x) &&
      numberInRange(-edge, 1 + edge)(record.y) &&
      numberInRange(width.min, width.max)(record.width) &&
      numberInRange(-rotate, rotate)(record.rotate) &&
      intInRange(0, z)(record.z)
    );
  });
}

interface NodeRule {
  attrs: Record<string, AttrCheck>;
  /** Text nodes carry `text` and marks and nothing else. */
  text?: true;
  /** Leaf nodes may not have content. */
  leaf?: true;
}

const NODES: Record<string, NodeRule> = {
  doc: { attrs: {} },
  paragraph: { attrs: { textAlign: optional(oneOf('left', 'center', 'right', 'justify')) } },
  text: { attrs: {}, text: true, leaf: true },
  heading: { attrs: { level: intInRange(1, 6), textAlign: optional(oneOf('left', 'center', 'right', 'justify')) } },
  bulletList: { attrs: {} },
  orderedList: { attrs: { start: intInRange(0, 100_000), type: optional(oneOf('1', 'a', 'A', 'i', 'I')) } },
  listItem: { attrs: {} },
  blockquote: { attrs: {} },
  codeBlock: { attrs: { language: optional((v) => typeof v === 'string' && /^[A-Za-z0-9_+#.-]{1,32}$/.test(v)) } },
  hardBreak: { attrs: {}, leaf: true },
  horizontalRule: { attrs: {}, leaf: true },
  [IMAGE_NODE]: {
    attrs: {
      [IMAGE_ATTRS.hash]: isAssetHash,
      [IMAGE_ATTRS.alt]: optional(shortString(2000)),
      [IMAGE_ATTRS.width]: (v) => typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= 1,
      [IMAGE_ATTRS.placement]: oneOf(...IMAGE_PLACEMENTS),
      [IMAGE_ATTRS.x]: numberInRange(-FREE_IMAGE_LIMITS.overhang, 1 + FREE_IMAGE_LIMITS.overhang),
      [IMAGE_ATTRS.y]: numberInRange(-FREE_IMAGE_LIMITS.y, FREE_IMAGE_LIMITS.y),
      [IMAGE_ATTRS.rotate]: numberInRange(-FREE_IMAGE_LIMITS.rotate, FREE_IMAGE_LIMITS.rotate),
      [IMAGE_ATTRS.z]: intInRange(0, FREE_IMAGE_LIMITS.z),
      [IMAGE_ATTRS.stickers]: isPhotoStickers,
    },
    leaf: true,
  },
  [STICKER_NODE]: {
    attrs: {
      [STICKER_ATTRS.sticker]: isStickerId,
      [STICKER_ATTRS.width]: numberInRange(STICKER_LIMITS.width.min, STICKER_LIMITS.width.max),
      [STICKER_ATTRS.x]: numberInRange(-FREE_IMAGE_LIMITS.overhang, 1 + FREE_IMAGE_LIMITS.overhang),
      [STICKER_ATTRS.y]: numberInRange(-FREE_IMAGE_LIMITS.y, FREE_IMAGE_LIMITS.y),
      [STICKER_ATTRS.rotate]: numberInRange(-FREE_IMAGE_LIMITS.rotate, FREE_IMAGE_LIMITS.rotate),
      [STICKER_ATTRS.z]: intInRange(0, FREE_IMAGE_LIMITS.z),
    },
    leaf: true,
  },
  [EMBED_NODE]: {
    attrs: {
      [EMBED_ATTRS.provider]: (v) => typeof v === 'string',
      [EMBED_ATTRS.src]: (v) => typeof v === 'string',
    },
    leaf: true,
  },
};

const LINK_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

function isSafeHref(value: unknown): boolean {
  if (typeof value !== 'string' || value.length === 0 || value.length > 2048) return false;
  // Control characters and whitespace inside a URL are how scheme filters get bypassed.
  if (/[\u0000- \u007f]/.test(value)) return false;
  try {
    return LINK_PROTOCOLS.has(new URL(value).protocol);
  } catch {
    return false;
  }
}

const MARKS: Record<string, Record<string, AttrCheck>> = {
  bold: {},
  italic: {},
  underline: {},
  strike: {},
  code: {},
  link: {
    href: isSafeHref,
    target: optional(oneOf('_blank')),
    rel: optional((v) => typeof v === 'string' && /^[a-z ]{0,64}$/.test(v)),
    class: isNull,
    title: optional(shortString(500)),
  },
};

/** Attributes every node of a type must carry (others may be omitted or null). */
const REQUIRED_ATTRS: Record<string, readonly string[]> = {
  heading: ['level'],
  [IMAGE_NODE]: [IMAGE_ATTRS.hash],
  [STICKER_NODE]: [
    STICKER_ATTRS.sticker,
    STICKER_ATTRS.width,
    STICKER_ATTRS.x,
    STICKER_ATTRS.y,
    STICKER_ATTRS.rotate,
    STICKER_ATTRS.z,
  ],
  [EMBED_NODE]: [EMBED_ATTRS.provider, EMBED_ATTRS.src],
  link: ['href'],
};

const NODE_KEYS = new Set(['type', 'attrs', 'content', 'marks', 'text']);
const MARK_KEYS = new Set(['type', 'attrs']);
const MAX_NODES = 50_000;

export type BodyProblem = string;

function checkAttrs(
  type: string,
  attrs: Record<string, unknown> | undefined,
  rules: Record<string, AttrCheck>,
): BodyProblem | null {
  const given = attrs ?? {};
  for (const [name, value] of Object.entries(given)) {
    const check = rules[name];
    if (!check) return `Unknown attribute "${name}" on ${type}.`;
    if (!check(value)) return `Invalid value for "${name}" on ${type}.`;
  }
  for (const name of REQUIRED_ATTRS[type] ?? []) {
    if (given[name] === undefined || given[name] === null) return `Missing "${name}" on ${type}.`;
  }
  return null;
}

/**
 * Returns a description of the first thing in `body` that may not be stored,
 * or null when the whole document is acceptable. `assetHashes` are the hashes
 * listed in the snapshot's `assets`.
 */
export function findBodyProblem(body: JSONContent, assetHashes: ReadonlySet<string>): BodyProblem | null {
  if (body.type !== 'doc') return 'The body must be a doc node.';
  let count = 0;

  const visit = (node: JSONContent, isRoot: boolean): BodyProblem | null => {
    count += 1;
    if (count > MAX_NODES) return 'The body has too many nodes.';
    for (const key of Object.keys(node)) {
      if (!NODE_KEYS.has(key)) return `Unknown node field "${key}".`;
    }
    const type = node.type;
    if (typeof type !== 'string') return 'A node has no type.';
    const rule = Object.hasOwn(NODES, type) ? NODES[type] : undefined;
    if (!rule) return `Unknown node type "${type}".`;
    if (type === 'doc' && !isRoot) return 'A doc node may only be the root.';
    if (isRoot && type !== 'doc') return 'The body must be a doc node.';

    const attrProblem = checkAttrs(type, node.attrs, rule.attrs);
    if (attrProblem) return attrProblem;

    if (rule.text) {
      if (typeof node.text !== 'string' || node.text.length === 0) return 'A text node has no text.';
    } else if (node.text !== undefined) {
      return `A ${type} node may not carry text.`;
    }
    if (rule.leaf && node.content !== undefined && node.content.length > 0) return `A ${type} node may not have content.`;

    if (node.marks !== undefined) {
      if (!rule.text) return `Marks are only allowed on text.`;
      const seen = new Set<string>();
      for (const mark of node.marks) {
        for (const key of Object.keys(mark)) {
          if (!MARK_KEYS.has(key)) return `Unknown mark field "${key}".`;
        }
        const markRules = Object.hasOwn(MARKS, mark.type) ? MARKS[mark.type] : undefined;
        if (!markRules) return `Unknown mark type "${mark.type}".`;
        if (seen.has(mark.type)) return `Duplicate ${mark.type} mark.`;
        seen.add(mark.type);
        const markProblem = checkAttrs(mark.type, mark.attrs, markRules);
        if (markProblem) return markProblem;
      }
    }

    if (type === IMAGE_NODE) {
      const hash = node.attrs?.[IMAGE_ATTRS.hash];
      if (typeof hash !== 'string' || !assetHashes.has(hash)) return 'An image refers to an asset the letter does not list.';
    }
    if (type === EMBED_NODE) {
      const attrs = { provider: node.attrs?.[EMBED_ATTRS.provider], src: node.attrs?.[EMBED_ATTRS.src] };
      if (!isAllowedEmbed(attrs)) return 'An embed is not from an allowed player.';
    }

    for (const child of node.content ?? []) {
      const problem = visit(child, false);
      if (problem) return problem;
    }
    return null;
  };

  return visit(body, true);
}

/**
 * Checks the `soundtrack` field of a snapshot as it was sent, before parsing
 * dropped anything: absent or null means no song. An Apple preview song must
 * pass `isPreviewSong`, which allows exactly its fields, each address only on
 * Apple's own hosts and path shapes. Anything else must be exactly
 * `{ provider, src }` for a single Spotify track or YouTube video. Returns a
 * description of the problem, or null when the field is acceptable.
 */
export function findSoundtrackProblem(raw: unknown): BodyProblem | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) return 'The soundtrack is not an object.';
  if ((raw as { provider?: unknown }).provider === 'applePreview') {
    return isPreviewSong(raw) ? null : 'The soundtrack is not a valid Apple preview song.';
  }
  const keys = Object.keys(raw);
  if (keys.length !== 2 || !keys.includes('provider') || !keys.includes('src')) {
    return 'The soundtrack must have exactly a provider and a source.';
  }
  return isEmbedSoundtrack(raw) ? null : 'The soundtrack is not a single Spotify track or YouTube video.';
}

/**
 * Checks the `theme` field of a snapshot as it was sent. Absent means the
 * default theme, because a client from before themes existed sends none.
 * Anything present must be one of `THEME_IDS` or a retired id in
 * `THEME_ALIASES`, so a note written before its theme was retired can still
 * be sent again, and a reader is never asked to draw a theme that does not
 * exist. `parseSnapshot` has already turned an alias into its successor in
 * the snapshot that is stored.
 */
export function findThemeProblem(raw: unknown): BodyProblem | null {
  if (raw === undefined) return null;
  return resolveThemeId(raw) !== null ? null : 'The theme is not one this server knows.';
}

/**
 * Checks the `opening` field of a snapshot as it was sent. Absent means the
 * default opening animation, because older clients send none. Anything present
 * must be one of `OPENING_IDS`.
 */
export function findOpeningProblem(raw: unknown): BodyProblem | null {
  if (raw === undefined) return null;
  return isOpeningId(raw) ? null : 'The opening animation is not one this server knows.';
}

/**
 * Checks the `replyTo` field of a snapshot as it was sent, before parsing
 * dropped anything: absent or null means this note is not a reply. Otherwise
 * it must be an object with exactly `remoteId`, `from`, `title` and `theme`,
 * a valid remote note id, bounded text fields, and a theme this server knows
 * (retired aliases included, which `parseSnapshot` normalises before storing).
 */
export function findReplyToProblem(raw: unknown): BodyProblem | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) return 'The reply reference is not an object.';
  const keys = Object.keys(raw);
  if (keys.length !== REPLY_REF_KEYS.length || !REPLY_REF_KEYS.every((name) => keys.includes(name))) {
    return 'The reply reference must have exactly remoteId, from, title and theme.';
  }
  const record = raw as Record<string, unknown>;
  if (typeof record.remoteId !== 'string' || !LETTER_ID_PATTERN.test(record.remoteId)) {
    return 'The reply reference does not name a valid note.';
  }
  if (typeof record.from !== 'string' || record.from.length > REPLY_LIMITS.from) {
    return 'The reply sender is invalid.';
  }
  if (typeof record.title !== 'string' || record.title.length > REPLY_LIMITS.title) {
    return 'The reply title is invalid.';
  }
  if (resolveThemeId(record.theme) === null) {
    return 'The reply theme is not one this server knows.';
  }
  return null;
}
