import type { Visibility } from '../src/core/model.js';
import type { PasscodeHash } from './crypto.js';
import { isImageType, type ImageType } from './images.js';
import type { Storage } from './storage.js';

/**
 * What the server keeps about a letter besides its snapshot, stored as
 * `letters/{id}/meta.json`. Secrets are kept only as hashes.
 */
export interface LetterMeta {
  version: 1;
  visibility: Visibility;
  /** scrypt hash and salt of the passcode; null for link letters. */
  passcode: PasscodeHash | null;
  /** Bumped whenever the passcode is set, replaced or cleared, so older access tokens stop working. */
  passcodeVersion: number;
  /** Lowercase hex SHA-256 of the edit token. */
  editTokenHash: string;
  createdAt: number;
  updatedAt: number;
  /** When the current snapshot was published; null until the first finalise, and such a letter cannot be read. */
  finalizedAt: number | null;
  /** Every uploaded image, by hash, with the type and size actually received. */
  assets: Record<string, StoredAsset>;
  /** Hashes the published snapshot lists; uploads outside this set are pending the next finalise. */
  referenced: string[];
  /** Wrong passcodes in the current lockout window. */
  failures: { count: number; windowStart: number };
  /**
   * The published snapshot's sender name and theme, the only parts a link
   * preview shows, so it reads this small file rather than the snapshot.
   * Missing on letters last published by a server that did not write it,
   * whose previews read the snapshot instead.
   */
  preview?: LetterPreview;
}

export interface LetterPreview {
  /** The sender's name as written, cut to PREVIEW_FROM_MAX characters. */
  from: string;
  theme: string;
}

/** Longest sender name kept in `preview`; a preview shows far fewer characters than this. */
export const PREVIEW_FROM_MAX = 500;

export interface StoredAsset {
  mime: ImageType;
  bytes: number;
}

export const metaKey = (id: string): string => `letters/${id}/meta.json`;
export const snapshotKey = (id: string): string => `letters/${id}/snapshot.json`;
export const assetKey = (id: string, hash: string): string => `letters/${id}/assets/${hash}`;
export const letterPrefix = (id: string): string => `letters/${id}/`;
export const assetPrefix = (id: string): string => `letters/${id}/assets/`;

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
    if (!isRecord(asset) || typeof asset.mime !== 'string' || !isImageType(asset.mime) || !isNumber(asset.bytes)) {
      return null;
    }
    assets[hash] = { mime: asset.mime, bytes: asset.bytes };
  }
  const referenced = value.referenced.filter((hash): hash is string => typeof hash === 'string');
  const { count, windowStart } = value.failures;
  if (!isNumber(count) || !isNumber(windowStart)) return null;
  // A malformed preview is dropped rather than failing the letter: it is only a copy of snapshot fields.
  const preview =
    isRecord(value.preview) && typeof value.preview.from === 'string' && typeof value.preview.theme === 'string'
      ? { from: value.preview.from.slice(0, PREVIEW_FROM_MAX), theme: value.preview.theme }
      : undefined;
  return {
    version: 1,
    visibility,
    passcode: passcode === null ? null : { hash: passcode.hash as string, salt: passcode.salt as string },
    passcodeVersion,
    editTokenHash,
    createdAt,
    updatedAt,
    finalizedAt,
    assets,
    referenced,
    failures: { count, windowStart },
    ...(preview ? { preview } : {}),
  };
}

export async function readMeta(storage: Storage, id: string): Promise<LetterMeta | null> {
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
  return meta;
}

export function writeMeta(storage: Storage, id: string, meta: LetterMeta): Promise<void> {
  return storage.put(metaKey(id), JSON.stringify(meta), 'application/json');
}

/** Deletes every object under the letter, its metadata last so an interrupted delete can be retried with the same token. */
export async function deleteLetter(storage: Storage, id: string): Promise<void> {
  const keys = await storage.list(letterPrefix(id));
  const meta = metaKey(id);
  for (const key of keys) {
    if (key !== meta) await storage.delete(key);
  }
  await storage.delete(meta);
}
