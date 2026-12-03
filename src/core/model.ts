import type { JSONContent } from '@tiptap/core';
import { DEFAULT_OPENING_ID, parseOpeningId, type OpeningId } from '../read/openingIds.js';
import { DEFAULT_THEME_ID, parseThemeId, type ThemeId } from '../theme/ids.js';

/**
 * The data contract shared by the editor, the reader, the local draft store
 * and the server. Everything that crosses a boundary (IndexedDB, a backup
 * file, the network) has one of the shapes below, and the `parse*` helpers
 * are the single place where unknown input is checked against them.
 */

/**
 * Who can open a sent letter. `link` means anyone holding the URL; `passcode`
 * means the URL alone shows only a closed envelope until the passcode is given.
 */
export type Visibility = 'link' | 'passcode';

/** An image stored by content hash. `hash` is lowercase hex SHA-256 of the stored bytes. */
export interface AssetRef {
  /** Lowercase hex SHA-256 of the bytes; identical images share one blob locally and remotely. */
  hash: string;
  /** The image's media type, sent as Content-Type when uploading and serving it. */
  mime: string;
  /** Size of the stored bytes, used to enforce `LIMITS` before anything is uploaded. */
  bytes: number;
  /** Intrinsic pixel width, so the reader can reserve space before the image loads. */
  width: number;
  /** Intrinsic pixel height, paired with `width` for the aspect ratio. */
  height: number;
}

/** Where a sent letter lives, kept only in the writer's browser. */
export interface SentRecord {
  /** The server's id for the letter, which is also the `/n/:id` share path. */
  remoteId: string;
  /** Secret that authorises updating or deleting the remote copy; never leaves this browser except as a Bearer token. */
  editToken: string;
  /** Visibility chosen at the most recent send. */
  visibility: Visibility;
  /** When the most recent send was finalised, in epoch milliseconds. */
  sentAt: number;
  /**
   * The passcode a `passcode` letter was last sent with, so the writer can see
   * and pass it on again. Kept only in this browser and its backups, and used
   * locally to derive encryption and authentication keys. Absent for `link`
   * letters and for records whose passcode this browser never saw, such as one
   * restored from an older backup.
   */
  passcode?: string;
  /**
   * Per-letter KDF salt and iteration count for an end-to-end encrypted
   * passcode letter, kept so updates that keep the same passcode derive the
   * same server auth key and avoid invalidating active readers.
   */
  kdfSalt?: string;
  kdfIterations?: number;
}

/** Reference to the sent note that this note is replying to. */
export interface ReplyRef {
  /** Remote id of the note being replied to (`/n/:remoteId`). */
  remoteId: string;
  /** Optional sender name of the note being replied to, '' when none. */
  from: string;
  /** Optional title of the note being replied to, '' when none or omitted for privacy. */
  title: string;
  /** Theme id of the note being replied to, for visual continuity (e.g. swatch accent). */
  theme: ThemeId;
}

/** The fields of a `ReplyRef`, which a stored one must have exactly on the server. */
export const REPLY_REF_KEYS = ['remoteId', 'from', 'title', 'theme'] as const;

/** Length bounds for `ReplyRef` text fields, shared by the client and the server's validator. */
export const REPLY_LIMITS = {
  from: 200,
  title: 300,
} as const;

export interface Letter {
  /** Schema version, bumped only with a migration for stored drafts and backups. */
  version: 1;
  /** Local id, generated in the browser and used as the IndexedDB key and the `/w/:id` path. */
  id: string;
  /** The letter's heading as typed; may be ''. */
  title: string;
  /** Optional sender name, '' when unset; shown to a reader even while a passcode letter is still closed. */
  from: string;
  /** Tiptap document. Images and embeds appear as `IMAGE_NODE` and `EMBED_NODE` nodes. */
  body: JSONContent;
  /** Every image the body references, so assets can be uploaded and pruned without walking the document. */
  assets: AssetRef[];
  /** Creation time in epoch milliseconds. */
  createdAt: number;
  /** Last edit in epoch milliseconds; drafts are listed newest first by it and backup imports keep the larger one. */
  updatedAt: number;
  /** Set once the letter has been sent; later sends update the same remote letter. */
  sent: SentRecord | null;
  /** The one song that starts when the reader opens the letter, or null for none. */
  soundtrack: SoundtrackAttrs | null;
  /** How the letter looks, for the writer and the reader alike; one of `THEME_IDS` in `src/theme/ids.ts`. */
  theme: ThemeId;
  /** How the letter reveals itself when the reader opens it; one of `OPENING_IDS` in `src/read/openingIds.ts`. */
  opening: OpeningId;
  /**
   * The starting point the writer chose for this letter, one of `TEMPLATE_IDS`.
   * Local to the writer and never uploaded; a letter stored without one reads as `blank`.
   */
  template?: TemplateId;
  /** Optional reference to the note this draft is replying to. */
  replyTo?: ReplyRef | null;
}

/** The starting points a writer can begin a letter from; the keys of `copy.templates`. */
export const TEMPLATE_IDS = ['birthday', 'thankYou', 'thinkingOfYou', 'justBecause', 'blank'] as const;

export type TemplateId = (typeof TEMPLATE_IDS)[number];

/** Reads a stored template id, treating a missing or unknown value as `blank`. */
export function parseTemplateId(value: unknown): TemplateId {
  return typeof value === 'string' && (TEMPLATE_IDS as readonly string[]).includes(value)
    ? (value as TemplateId)
    : 'blank';
}

/** What is uploaded and what a reader receives: the letter without local-only fields. */
export interface LetterSnapshot {
  version: 1;
  title: string;
  from: string;
  body: JSONContent;
  assets: AssetRef[];
  /** When this snapshot was sent, in epoch milliseconds. */
  sentAt: number;
  /** The letter's song, or null for none. Readers play it only if `isSoundtrack` accepts it. */
  soundtrack: SoundtrackAttrs | null;
  /** The letter's theme, which the reader draws it in. */
  theme: ThemeId;
  /** The opening animation played when the reader opens the letter. */
  opening: OpeningId;
  /** Optional reference to the note this note is replying to. */
  replyTo?: ReplyRef | null;
}

/**
 * Limits shared by the client, which checks them before uploading, and the
 * server, which enforces them. `letterBytes` covers the snapshot JSON plus all
 * of its images.
 */
export const LIMITS = {
  imageBytes: 2 * 1024 * 1024,
  imagesPerLetter: 20,
  letterBytes: 10 * 1024 * 1024,
  passcodeMinLength: 4,
} as const;

/** Resolves an asset hash to a URL the browser can load (an object URL locally, an API URL when reading). */
export type AssetResolver = (hash: string) => Promise<string>;

/**
 * Tiptap node for an image. The body stores only the asset hash, never a URL,
 * so the same document renders from IndexedDB while writing and from the API
 * while reading.
 */
export const IMAGE_NODE = 'letterImage';

/** Attribute names of `IMAGE_NODE`. */
export const IMAGE_ATTRS = {
  /** `AssetRef.hash` of the image. */
  hash: 'hash',
  /** Alternative text, '' when the writer gave none. */
  alt: 'alt',
  /** Displayed width as a fraction of the text column, from 0 (exclusive) to 1. */
  width: 'width',
  /** One of `IMAGE_PLACEMENTS`; a missing value means `flow`. */
  placement: 'placement',
  /** Free photos only: left edge as a fraction of the column width, within `FREE_IMAGE_LIMITS.overhang` of either edge. */
  x: 'x',
  /** Free photos only: top edge's offset below (positive) or above (negative) its place in the document, in column widths. */
  y: 'y',
  /** Free photos only: clockwise rotation in degrees, at most `FREE_IMAGE_LIMITS.rotate` either way. */
  rotate: 'rotate',
  /** Free photos only: stacking order among free photos, an integer from 0 to `FREE_IMAGE_LIMITS.z`; higher draws on top. */
  z: 'z',
  /**
   * Stickers stuck on the photo, as `PhotoSticker`s, drawn on it wherever and
   * however large it is drawn. Absent on photos stored before stickers could
   * be stuck on photos; see `inferPhotoStickers` for how those are read.
   */
  stickers: 'stickers',
} as const;

/**
 * How a photo sits on the sheet. `flow` is a block in the text column. `free`
 * keeps its place in the document as an anchor but takes no height there and
 * is drawn at `x`/`y` from that anchor, over the text; on phones it falls back
 * to the flow at its anchor.
 */
export const IMAGE_PLACEMENTS = ['flow', 'free'] as const;

export type ImagePlacement = (typeof IMAGE_PLACEMENTS)[number];

/** Ranges of the free placement attributes, shared by the editor and the server's validator. */
export const FREE_IMAGE_LIMITS = {
  /** How far, as a fraction of the column width, a photo may hang into the sheet's side margins. */
  overhang: 0.08,
  /** Largest vertical offset from the anchor, in column widths. */
  y: 4,
  /** Largest rotation either way, in degrees. */
  rotate: 20,
  /** Highest stacking order. */
  z: 999,
} as const;

/**
 * A sticker stuck on a photo, in the photo's own frame: `x` and `y` are its
 * left and top edges as fractions of the photo's width and height, `width` is
 * its width as a fraction of the photo's width, `rotate` its turn relative to
 * the photo's in degrees, and `z` its order among the photo's stickers. A
 * sticker may hang past the photo's edges, within `PHOTO_STICKER_LIMITS.edge`.
 */
export interface PhotoSticker {
  sticker: StickerId;
  x: number;
  y: number;
  width: number;
  rotate: number;
  z: number;
}

/** The fields of a `PhotoSticker`, which a stored one must have exactly. */
export const PHOTO_STICKER_KEYS = ['sticker', 'x', 'y', 'width', 'rotate', 'z'] as const;

/** Ranges of a `PhotoSticker`, shared by the editor and the server's validator. */
export const PHOTO_STICKER_LIMITS = {
  /** Most stickers on one photo. */
  count: 24,
  /** How far past the photo's edges a sticker's left and top edges may be, as fractions of the photo. */
  edge: 0.5,
  width: { min: 0.02, max: 1 },
  /** Largest turn either way, relative to the photo, in degrees. */
  rotate: 45,
  z: 999,
} as const;

export interface ImageAttrs {
  hash: string;
  alt: string;
  width: number;
  placement?: ImagePlacement;
  x?: number;
  y?: number;
  rotate?: number;
  z?: number;
  stickers?: PhotoSticker[];
}

/**
 * Tiptap node for a sticker: one of a small set of drawings built into the
 * app, named by id. Like a free photo it keeps a place in the document as its
 * anchor, takes no height there, and is drawn at `x`/`y` from that anchor,
 * turned and stacked among the free photos. Unlike a free photo it stays
 * placed on phones too.
 */
export const STICKER_NODE = 'letterSticker';

/** Attribute names of `STICKER_NODE`; position, rotation and stacking mean what they mean for a free photo. */
export const STICKER_ATTRS = {
  /** One of `STICKER_IDS`. */
  sticker: 'sticker',
  /** Drawn width as a fraction of the text column, within `STICKER_LIMITS.width`. */
  width: 'width',
  /** Left edge as a fraction of the column width, within `FREE_IMAGE_LIMITS.overhang` of either edge. */
  x: 'x',
  /** Top edge's offset from its anchor, in column widths, at most `FREE_IMAGE_LIMITS.y` either way. */
  y: 'y',
  /** Clockwise rotation in degrees, at most `FREE_IMAGE_LIMITS.rotate` either way. */
  rotate: 'rotate',
  /** Stacking order shared with free photos, an integer from 0 to `FREE_IMAGE_LIMITS.z`. */
  z: 'z',
} as const;

/**
 * The built-in stickers, by id. Ids are stored in notes, so one is never
 * renamed or reused for a different drawing; the drawings themselves live in
 * `src/letter/stickers.tsx`.
 */
export const STICKER_IDS = [
  'stamp',
  'airmail',
  'tape',
  'seal',
  'goldStar',
  'heart',
  'daisy',
  'sun',
  'moon',
  'cake',
  'ribbon',
  'clover',
  'coffee',
  'cassette',
  'envelope',
  'postmark',
  'underline',
  'arrow',
  'circle',
  'burst',
  'exclaim',
  'xo',
  'sparkles',
  'squiggle',
  'hearts',
  'smiley',
] as const;

export type StickerId = (typeof STICKER_IDS)[number];

export function isStickerId(value: unknown): value is StickerId {
  return typeof value === 'string' && (STICKER_IDS as readonly string[]).includes(value);
}

/** Size range of a sticker, as a fraction of the text column. */
export const STICKER_LIMITS = {
  width: { min: 0.05, max: 0.6 },
} as const;

/** Tiptap node for an embedded player made from a pasted song or video link. */
export const EMBED_NODE = 'letterEmbed';

/** Attribute names of `EMBED_NODE`. */
export const EMBED_ATTRS = {
  /** One of `EMBED_PROVIDERS`. */
  provider: 'provider',
  /** The provider's canonical embed URL, the only URL an iframe may load. */
  src: 'src',
} as const;

export const EMBED_PROVIDERS = ['spotify', 'youtube', 'appleMusic', 'x', 'instagram', 'tiktok'] as const;

export type EmbedProvider = (typeof EMBED_PROVIDERS)[number];

export interface EmbedAttrs {
  provider: EmbedProvider;
  src: string;
}

/**
 * A song from Apple's catalog, played from its 30-second preview by the
 * reader's own player rather than a provider's embedded one. Everything the
 * player needs to draw at once is kept with the note; the preview's address
 * can be found again from `id` and `storefront` when the stored one stops
 * working. Which values are accepted is decided by `isPreviewSong` in
 * `src/letter/previewSong.ts`.
 */
export interface PreviewSong {
  provider: 'applePreview';
  /** Apple's track id, digits only. */
  id: string;
  /** The two-letter store the song was found in, which a lookup by id must ask again. */
  storefront: string;
  title: string;
  artist: string;
  /** The cover art, on Apple's image host. */
  artwork: string;
  /** The song's page on Apple Music, which the player links to. */
  link: string;
  /** The 30-second preview, on Apple's audio host. Streamed, never stored. */
  preview: string;
}

/** A note's song: a Spotify track or YouTube video in the provider's player, or an Apple preview in ours. */
export type SoundtrackAttrs = EmbedAttrs | PreviewSong;

/** The fields of a `PreviewSong`, in order, which a stored one must have exactly. */
export const PREVIEW_SONG_KEYS = ['provider', 'id', 'storefront', 'title', 'artist', 'artwork', 'link', 'preview'] as const;

/** A random id suitable for local letter ids. */
export function newId(): string {
  return crypto.randomUUID();
}

/** An empty draft: one blank paragraph, no title, never sent. */
export function newLetter(now: number = Date.now()): Letter {
  return {
    version: 1,
    id: newId(),
    title: '',
    from: '',
    body: { type: 'doc', content: [{ type: 'paragraph' }] },
    assets: [],
    createdAt: now,
    updatedAt: now,
    sent: null,
    soundtrack: null,
    theme: DEFAULT_THEME_ID,
    opening: DEFAULT_OPENING_ID,
  };
}

/** The part of a letter that is uploaded, stamped with the time of this send. */
export function toSnapshot(letter: Letter, sentAt: number): LetterSnapshot {
  const replyTo = letter.replyTo ? { ...letter.replyTo } : null;
  return {
    version: 1,
    title: letter.title,
    from: letter.from,
    body: letter.body,
    assets: letter.assets.map((asset) => ({ ...asset })),
    sentAt,
    soundtrack: letter.soundtrack ? { ...letter.soundtrack } : null,
    theme: letter.theme,
    opening: letter.opening,
    ...(replyTo ? { replyTo } : {}),
  };
}

/** Raster image media types the app accepts locally and remotely. */
export const ALLOWED_IMAGE_TYPES = ['image/webp', 'image/jpeg', 'image/png', 'image/gif', 'image/avif'] as const;

export function isAllowedImageType(value: unknown): value is (typeof ALLOWED_IMAGE_TYPES)[number] {
  return typeof value === 'string' && (ALLOWED_IMAGE_TYPES as readonly string[]).includes(value);
}

const HASH_PATTERN = /^[0-9a-f]{64}$/;
const REMOTE_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;

/** True for a lowercase hex SHA-256 digest, the only form an asset hash may take. */
export function isAssetHash(value: unknown): value is string {
  return typeof value === 'string' && HASH_PATTERN.test(value);
}

/** True for a remote letter id (128-bit base64url without padding, matching `LETTER_ID_PATTERN`). */
export function isRemoteId(value: unknown): value is string {
  return typeof value === 'string' && REMOTE_ID_PATTERN.test(value);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isTime(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

/**
 * Checks the structural shape of a Tiptap node tree: every node is an object,
 * and `type`, `text`, `content`, `marks` and `attrs` have the right kinds when
 * present. It does not check which node types are allowed; the editor schema
 * and the server validator decide that.
 */
function isJSONContent(value: unknown, depth = 0): value is JSONContent {
  if (depth > 64 || !isRecord(value)) return false;
  if (value.type !== undefined && typeof value.type !== 'string') return false;
  if (value.text !== undefined && typeof value.text !== 'string') return false;
  if (value.attrs !== undefined && !isRecord(value.attrs)) return false;
  if (value.marks !== undefined) {
    if (!Array.isArray(value.marks)) return false;
    for (const mark of value.marks) {
      if (!isRecord(mark) || typeof mark.type !== 'string') return false;
      if (mark.attrs !== undefined && !isRecord(mark.attrs)) return false;
    }
  }
  if (value.content !== undefined) {
    if (!Array.isArray(value.content)) return false;
    for (const child of value.content) {
      if (!isJSONContent(child, depth + 1)) return false;
    }
  }
  return true;
}

/** True for a Tiptap document root: a `doc` node with a valid tree beneath it. */
function isDocument(value: unknown): value is JSONContent {
  return isRecord(value) && value.type === 'doc' && isJSONContent(value);
}

/** Returns a clean `AssetRef` copied from `value`, or null when any field is missing or malformed. */
export function parseAssetRef(value: unknown): AssetRef | null {
  if (!isRecord(value)) return null;
  const { hash, mime, bytes, width, height } = value;
  if (!isAssetHash(hash)) return null;
  if (typeof mime !== 'string' || !mime.startsWith('image/')) return null;
  if (!isCount(bytes) || !isCount(width) || !isCount(height)) return null;
  return { hash, mime, bytes, width, height };
}

/** Parses a list of assets, dropping malformed entries and duplicate hashes. Null when `value` is not an array. */
function parseAssets(value: unknown): AssetRef[] | null {
  if (!Array.isArray(value)) return null;
  const seen = new Set<string>();
  const assets: AssetRef[] = [];
  for (const item of value) {
    const asset = parseAssetRef(item);
    if (asset && !seen.has(asset.hash)) {
      seen.add(asset.hash);
      assets.push(asset);
    }
  }
  return assets;
}

/**
 * Reads a stored soundtrack's shape: a known provider and a source string, or
 * an Apple preview's string fields, copied without any other fields. Missing
 * or malformed values become null, so a letter never fails to load over its
 * song; whether the song may actually be played is decided by `isSoundtrack`
 * in the reader and on the server.
 */
function parseSoundtrack(value: unknown): SoundtrackAttrs | null {
  if (!isRecord(value)) return null;
  if (value.provider === 'applePreview') {
    const song: Record<string, string> = {};
    for (const key of PREVIEW_SONG_KEYS) {
      const field = value[key];
      if (typeof field !== 'string') return null;
      song[key] = field;
    }
    return song as unknown as PreviewSong;
  }
  const { provider, src } = value;
  if (typeof provider !== 'string' || !(EMBED_PROVIDERS as readonly string[]).includes(provider)) return null;
  if (typeof src !== 'string') return null;
  return { provider: provider as EmbedProvider, src };
}

function parseVisibility(value: unknown): Visibility | null {
  return value === 'link' || value === 'passcode' ? value : null;
}

function parseSentRecord(value: unknown): SentRecord | null {
  if (!isRecord(value)) return null;
  const visibility = parseVisibility(value.visibility);
  const { remoteId, editToken, sentAt } = value;
  if (!visibility || typeof remoteId !== 'string' || remoteId === '') return null;
  if (typeof editToken !== 'string' || editToken === '' || !isTime(sentAt)) return null;
  const record: SentRecord = { remoteId, editToken, visibility, sentAt };
  // A stray or malformed passcode is dropped rather than failing the record: the
  // remote letter is still reachable with the edit token, and the writer can set a new one.
  if (visibility === 'passcode' && typeof value.passcode === 'string' && value.passcode !== '') {
    record.passcode = value.passcode;
  }
  if (
    visibility === 'passcode' &&
    typeof value.kdfSalt === 'string' &&
    /^[A-Za-z0-9_-]{22}$/.test(value.kdfSalt) &&
    typeof value.kdfIterations === 'number' &&
    Number.isInteger(value.kdfIterations) &&
    value.kdfIterations >= 100_000 &&
    value.kdfIterations <= 2_000_000
  ) {
    record.kdfSalt = value.kdfSalt;
    record.kdfIterations = value.kdfIterations;
  }
  return record;
}

/**
 * Reads a stored reply reference, copying only its known fields and clamping
 * text lengths. Missing or malformed values become null, so a note never fails
 * to load over its reply link; strict validation before storing happens in
 * `findReplyToProblem` on the server.
 */
export function parseReplyRef(value: unknown): ReplyRef | null {
  if (!isRecord(value)) return null;
  const { remoteId, from, title, theme } = value;
  if (!isRemoteId(remoteId)) return null;
  if (typeof from !== 'string' || typeof title !== 'string') return null;
  return {
    remoteId,
    from: from.slice(0, REPLY_LIMITS.from),
    title: title.slice(0, REPLY_LIMITS.title),
    theme: parseThemeId(theme),
  };
}

/**
 * Returns a clean `Letter` copied from `value`, or null when it is not a
 * version 1 letter. Malformed asset entries are dropped rather than failing
 * the whole letter; a malformed `sent` record fails it, because silently
 * forgetting where a letter was sent would orphan the remote copy. A missing
 * or unknown theme reads as the default, so a letter stored without one, or
 * with a theme this version does not know, still opens.
 */
export function parseLetter(value: unknown): Letter | null {
  if (!isRecord(value) || value.version !== 1) return null;
  const { id, title, from, body, createdAt, updatedAt, sent } = value;
  if (typeof id !== 'string' || id === '') return null;
  if (typeof title !== 'string' || typeof from !== 'string') return null;
  if (!isDocument(body) || !isTime(createdAt) || !isTime(updatedAt)) return null;
  const assets = parseAssets(value.assets);
  if (!assets) return null;
  let sentRecord: SentRecord | null = null;
  if (sent !== null && sent !== undefined) {
    sentRecord = parseSentRecord(sent);
    if (!sentRecord) return null;
  }
  const replyTo = parseReplyRef(value.replyTo);
  return {
    version: 1,
    id,
    title,
    from,
    body,
    assets,
    createdAt,
    updatedAt,
    sent: sentRecord,
    soundtrack: parseSoundtrack(value.soundtrack),
    theme: parseThemeId(value.theme),
    opening: parseOpeningId(value.opening),
    template: parseTemplateId(value.template),
    ...(replyTo ? { replyTo } : {}),
  };
}

/** Returns a clean `LetterSnapshot` copied from `value`, or null when it is not a version 1 snapshot. */
export function parseSnapshot(value: unknown): LetterSnapshot | null {
  if (!isRecord(value) || value.version !== 1) return null;
  const { title, from, body, sentAt } = value;
  if (typeof title !== 'string' || typeof from !== 'string') return null;
  if (!isDocument(body) || !isTime(sentAt)) return null;
  const assets = parseAssets(value.assets);
  if (!assets) return null;
  const replyTo = parseReplyRef(value.replyTo);
  return {
    version: 1,
    title,
    from,
    body,
    assets,
    sentAt,
    soundtrack: parseSoundtrack(value.soundtrack),
    theme: parseThemeId(value.theme),
    opening: parseOpeningId(value.opening),
    ...(replyTo ? { replyTo } : {}),
  };
}
