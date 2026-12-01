import { isEncryptionParams, type EncryptionParams } from '../src/core/e2ee.js';
import type { Visibility } from '../src/core/model.js';
import type { PasscodeHash } from './crypto.js';
import { isImageType, type ImageType } from './images.js';
import type { Storage } from './storage.js';

/** Media type used for client-encrypted image blobs in storage. */
export const ENCRYPTED_ASSET_MIME = 'application/octet-stream';

export type StoredAssetMime = ImageType | typeof ENCRYPTED_ASSET_MIME;

export function isStoredAssetMime(value: string): value is StoredAssetMime {
  return isImageType(value) || value === ENCRYPTED_ASSET_MIME;
}

/**
 * What the server keeps about a letter besides its snapshot, stored as
 * `letters/{id}/meta.json`. Secrets are kept only as hashes.
 */
export interface LetterMeta {
  version: 1;
  visibility: Visibility;
  /** scrypt hash and salt of the passcode (or derived authKey for E2EE letters); null for link letters. */
  passcode: PasscodeHash | null;
  /** Bumped whenever the passcode is set, replaced or cleared, so older access tokens stop working. */
  passcodeVersion: number;
  /**
   * Client-side E2EE parameters for a passcode letter. Present on all new
   * passcode letters; absent on link letters and legacy plaintext passcode
   * letters published before E2EE was introduced.
   */
  encryption?: EncryptionParams;
  /** Lowercase hex SHA-256 of the edit token. */
  editTokenHash: string;
  createdAt: number;
  updatedAt: number;
  /** When the current snapshot was published; null until the first finalise, and such a letter cannot be read. */
  finalizedAt: number | null;
  /** Every uploaded image (or encrypted blob), by hash, with the type and size actually received. */
  assets: Record<string, StoredAsset>;
  /** Hashes the published snapshot lists; uploads outside this set are pending the next finalise. */
  referenced: string[];
  /** Wrong passcodes in the current lockout window (used as fallback when Redis is not configured). */
  failures: { count: number; windowStart: number; strikes?: number };
  /**
   * The published snapshot's sender name, theme, and send date, the only parts
   * a link preview or sealed envelope shows, so they can be served without
   * reading or decrypting the snapshot.
   */
  preview?: LetterPreview;
}

export interface LetterPreview {
  /** The sender's name as written, cut to PREVIEW_FROM_MAX characters. */
  from: string;
  theme: string;
  /** When the letter was sent, in epoch milliseconds. */
  sentAt?: number;
}

/** Longest sender name kept in `preview`; a preview shows far fewer characters than this. */
export const PREVIEW_FROM_MAX = 500;

export interface StoredAsset {
  mime: StoredAssetMime;
  bytes: number;
}

export const metaKey = (id: string): string => `letters/${id}/meta.json`;
export const snapshotKey = (id: string): string => `letters/${id}/snapshot.json`;
export const assetKey = (id: string, hash: string): string => `letters/${id}/assets/${hash}`;
export const letterPrefix = (id: string): string => `letters/${id}/`;
export const assetPrefix = (id: string): string => `letters/${id}/assets/`;
export const PENDING_PREFIX = 'pending/';
export const pendingKey = (id: string): string => `${PENDING_PREFIX}${id}`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Checks a stored meta document. A malformed one is treated as corrupt rather than trusted. */
export function parseMeta(value: unknown): LetterMeta | null {
  if (!isRecord(value) || value.version !== 1) return null;
  const { visibility, passcode, passcodeVersion, editTokenHash, createdAt, updatedAt, finalizedAt } = value;
  if (visibility !== 'link' && visibility !== 'passcode') return null;
  if (passcode !== null && !(isRecord(passcode) && typeof passcode.hash === 'string' && typeof passcode.salt === 'string')) {
    return null;
  }
  if (!isNumber(passcodeVersion) || typeof editTokenHash !== 'string') return null;
  if (!isNumber(createdAt) || !isNumber(updatedAt) || !(finalizedAt === null || isNumber(finalizedAt))) return null;
  if (!isRecord(value.assets) || !Array.isArray(value.referenced) || !isRecord(value.failures)) return null;
  const assets: Record<string, StoredAsset> = {};
  for (const [hash, asset] of Object.entries(value.assets)) {
    if (!isRecord(asset) || typeof asset.mime !== 'string' || !isStoredAssetMime(asset.mime) || !isNumber(asset.bytes)) {
      return null;
    }
    assets[hash] = { mime: asset.mime, bytes: asset.bytes };
  }
  const referenced = value.referenced.filter((hash): hash is string => typeof hash === 'string');
  const { count, windowStart, strikes } = value.failures;
  if (!isNumber(count) || !isNumber(windowStart)) return null;
  const parsedStrikes = isNumber(strikes) && strikes >= 0 ? Math.floor(strikes) : undefined;
  const encryption = value.encryption === undefined || value.encryption === null ? undefined : value.encryption;
  if (encryption !== undefined && !isEncryptionParams(encryption)) return null;
  // A malformed preview is dropped rather than failing the letter: it is only a copy of snapshot fields.
  let preview: LetterPreview | undefined;
  if (isRecord(value.preview) && typeof value.preview.from === 'string' && typeof value.preview.theme === 'string') {
    preview = { from: value.preview.from.slice(0, PREVIEW_FROM_MAX), theme: value.preview.theme };
    if (isNumber(value.preview.sentAt) && value.preview.sentAt >= 0) preview.sentAt = value.preview.sentAt;
  }
  return {
    version: 1,
    visibility,
    passcode: passcode === null ? null : { hash: passcode.hash as string, salt: passcode.salt as string },
    passcodeVersion,
    ...(encryption ? { encryption } : {}),
    editTokenHash,
    createdAt,
    updatedAt,
    finalizedAt,
    assets,
    referenced,
    failures: { count, windowStart, ...(parsedStrikes !== undefined ? { strikes: parsedStrikes } : {}) },
    ...(preview ? { preview } : {}),
  };
}

export async function readMetaWithEtag(
  storage: Storage,
  id: string,
): Promise<{ meta: LetterMeta; etag: string | undefined } | null> {
  const object = await storage.get(metaKey(id));
  if (!object) return null;
  let value: unknown;
  try {
    value = JSON.parse(new TextDecoder().decode(object.body));
  } catch {
    throw new Error(`Letter ${id} has unreadable metadata.`);
  }
  const meta = parseMeta(value);
  if (!meta) throw new Error(`Letter ${id} has malformed metadata.`);
  return { meta, etag: object.etag };
}

export async function readMeta(storage: Storage, id: string): Promise<LetterMeta | null> {
  const loaded = await readMetaWithEtag(storage, id);
  return loaded ? loaded.meta : null;
}

export function writeMeta(storage: Storage, id: string, meta: LetterMeta): Promise<void> {
  return storage.put(metaKey(id), JSON.stringify(meta), 'application/json');
}

export function writeMetaIfMatch(storage: Storage, id: string, meta: LetterMeta, etag: string): Promise<boolean> {
  return storage.putIfMatch(metaKey(id), JSON.stringify(meta), 'application/json', etag);
}

/** Deletes every object under the letter, its metadata last so an interrupted delete can be retried with the same token. */
export async function deleteLetter(storage: Storage, id: string): Promise<void> {
  const keys = await storage.list(letterPrefix(id));
  const meta = metaKey(id);
  for (const key of keys) {
    if (key !== meta) await storage.delete(key);
  }
  await storage.delete(meta);
  await storage.delete(pendingKey(id));
}
