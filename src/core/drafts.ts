import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { parseBackupRecord, recordFor, type BackupRecord } from './backupStatus';
import {
  isAssetHash,
  parseLetter,
  type AssetRef,
  type AssetResolver,
  type Letter,
  type SentRecord,
} from './model';

/**
 * Drafts and their images, stored only in this browser's IndexedDB.
 *
 * Letters live in the `letters` store keyed by `Letter.id`. Image bytes live
 * once each in the `assets` store keyed by their SHA-256 hash, so a photo
 * dropped into two letters is stored once. Everything read back is checked
 * against the model and malformed records are skipped, because the database
 * outlives any one version of this code and may be edited by hand.
 *
 * The `meta` store holds small records about the drafts as a whole, keyed by
 * name: `backup` is the `BackupRecord` of the latest backup saved from here.
 */

interface StoredAsset {
  hash: string;
  blob: Blob;
  mime: string;
}

interface NotesDB extends DBSchema {
  letters: { key: string; value: Letter };
  assets: { key: string; value: StoredAsset };
  meta: { key: string; value: unknown };
}

const DB_NAME = 'notes';
const DB_VERSION = 2;
const BACKUP_KEY = 'backup';

let dbPromise: Promise<IDBPDatabase<NotesDB>> | null = null;

function db(): Promise<IDBPDatabase<NotesDB>> {
  if (!dbPromise) {
    dbPromise = openDB<NotesDB>(DB_NAME, DB_VERSION, {
      upgrade(database) {
        if (!database.objectStoreNames.contains('letters')) {
          database.createObjectStore('letters', { keyPath: 'id' });
        }
        if (!database.objectStoreNames.contains('assets')) {
          database.createObjectStore('assets', { keyPath: 'hash' });
        }
        if (!database.objectStoreNames.contains('meta')) {
          database.createObjectStore('meta');
        }
      },
    });
    // A failed open (private mode, blocked upgrade) should be retried on the next call.
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
}

function parseStoredAsset(value: unknown): StoredAsset | null {
  if (typeof value !== 'object' || value === null) return null;
  const { hash, blob, mime } = value as Record<string, unknown>;
  if (!isAssetHash(hash) || !(blob instanceof Blob)) return null;
  if (typeof mime !== 'string' || !mime.startsWith('image/')) return null;
  return { hash, blob, mime };
}

/** Lowercase hex SHA-256 of `data`. */
async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', data));
  let hex = '';
  for (const byte of digest) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

/** Every valid draft, most recently edited first. */
export async function listLetters(): Promise<Letter[]> {
  const rows = await (await db()).getAll('letters');
  const letters: Letter[] = [];
  for (const row of rows) {
    const letter = parseLetter(row);
    if (letter) letters.push(letter);
  }
  return letters.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** The draft with this id, or undefined when it is missing or malformed. */
export async function getLetter(id: string): Promise<Letter | undefined> {
  const row = await (await db()).get('letters', id);
  return parseLetter(row) ?? undefined;
}

/** Creates or replaces a draft. The caller sets `updatedAt`. */
export async function putLetter(letter: Letter): Promise<void> {
  await (await db()).put('letters', letter);
}

/** Removes a draft. Its images stay until `pruneAssets` runs, so an undo can still find them. */
export async function deleteLetter(id: string): Promise<void> {
  await (await db()).delete('letters', id);
}

/**
 * Stores image bytes under their SHA-256 hash and returns the fields of the
 * `AssetRef` that come from the bytes; the caller adds `width` and `height`.
 * Storing the same bytes twice keeps the one existing record.
 */
export async function putAsset(blob: Blob): Promise<Pick<AssetRef, 'hash' | 'mime' | 'bytes'>> {
  const mime = blob.type;
  if (!mime.startsWith('image/')) {
    throw new TypeError(`Only images can be stored, got "${mime || 'unknown type'}".`);
  }
  const hash = await sha256Hex(await blob.arrayBuffer());
  const database = await db();
  const tx = database.transaction('assets', 'readwrite');
  if ((await tx.store.getKey(hash)) === undefined) {
    await tx.store.put({ hash, blob, mime });
  }
  await tx.done;
  return { hash, mime, bytes: blob.size };
}

/** The stored image bytes for `hash`, or undefined when none are stored. */
export async function getAsset(hash: string): Promise<Blob | undefined> {
  const row = await (await db()).get('assets', hash);
  return parseStoredAsset(row)?.blob;
}

/** Hashes referenced by any stored draft. */
async function referencedHashes(): Promise<Set<string>> {
  const hashes = new Set<string>();
  for (const letter of await listLetters()) {
    for (const asset of letter.assets) hashes.add(asset.hash);
  }
  return hashes;
}

/** Deletes every stored image that no draft references and returns how many were removed. */
export async function pruneAssets(): Promise<number> {
  const keep = await referencedHashes();
  const database = await db();
  const tx = database.transaction('assets', 'readwrite');
  let removed = 0;
  for (const key of await tx.store.getAllKeys()) {
    if (!keep.has(key)) {
      await tx.store.delete(key);
      removed += 1;
      forgetObjectUrl(key);
    }
  }
  await tx.done;
  return removed;
}

const BACKUP_KIND = 'notes-backup';

interface BackupFile {
  kind: typeof BACKUP_KIND;
  version: 1;
  exportedAt: number;
  letters: Letter[];
  assets: { hash: string; mime: string; data: string }[];
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function fromBase64(data: string): Uint8Array<ArrayBuffer> | null {
  try {
    const binary = atob(data);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

/**
 * Every draft and the images they reference, as one JSON file the writer can
 * keep, since drafts otherwise exist only in this browser, with the record of
 * what the file holds. Pass the record to `recordBackup` once the file has
 * been handed to the writer.
 */
export async function createBackup(now: number = Date.now()): Promise<{ blob: Blob; record: BackupRecord }> {
  const letters = await listLetters();
  const hashes = new Set<string>();
  for (const letter of letters) for (const asset of letter.assets) hashes.add(asset.hash);

  const database = await db();
  const assets: BackupFile['assets'] = [];
  for (const hash of hashes) {
    const stored = parseStoredAsset(await database.get('assets', hash));
    if (!stored) continue;
    const bytes = new Uint8Array(await stored.blob.arrayBuffer());
    assets.push({ hash, mime: stored.mime, data: toBase64(bytes) });
  }

  const file: BackupFile = { kind: BACKUP_KIND, version: 1, exportedAt: now, letters, assets };
  return {
    blob: new Blob([JSON.stringify(file)], { type: 'application/json' }),
    record: recordFor(letters, now),
  };
}

/** The backup file alone, as `createBackup` makes it. */
export async function exportBackup(): Promise<Blob> {
  return (await createBackup()).blob;
}

const backupListeners = new Set<() => void>();

/** Calls `listener` whenever a new backup is recorded; returns the unsubscribe. */
export function onBackupRecorded(listener: () => void): () => void {
  backupListeners.add(listener);
  return () => {
    backupListeners.delete(listener);
  };
}

/** Stores `record` as the latest backup saved from this browser. */
export async function recordBackup(record: BackupRecord): Promise<void> {
  await (await db()).put('meta', record, BACKUP_KEY);
  for (const listener of backupListeners) listener();
}

/** The latest backup saved from this browser, or null when none was or the record is unreadable. */
export async function getBackupRecord(): Promise<BackupRecord | null> {
  return parseBackupRecord(await (await db()).get('meta', BACKUP_KEY));
}

/** Thrown by `importBackup` when the file is not a backup this app wrote, so nothing was loaded from it. */
export class BackupFormatError extends Error {
  constructor() {
    super('The file is not a /notes backup.');
    this.name = 'BackupFormatError';
  }
}

/** True when both records authorise the same remote letter with the same edit token. */
function sameSentAccess(a: SentRecord | null, b: SentRecord): boolean {
  return a !== null && a.remoteId === b.remoteId && a.editToken === b.editToken;
}

export interface ImportBackupOptions {
  /**
   * Id of a letter whose local `sent` record the server has refused. The
   * backup's record for that letter replaces the local one however old it is,
   * because the local one can no longer change or take down the sent letter.
   */
  refusedSentId?: string;
}

/**
 * Decides what a backup's copy of a letter does to the local one, returning
 * the letter to write or null to leave the local copy alone.
 *
 * The copy edited last keeps its content. A backup is also how a browser gets
 * back permission to change a sent letter after its own `sent` record was lost
 * or holds a token the server refuses, and that browser has usually kept
 * editing since, so its copy is newer. In that case the local content stays
 * and the backup's `sent` record replaces the local one when the local one is
 * missing, when the backup's is at least as recent by `sentAt`, or when the
 * caller reports the local one as refused. An older record never displaces a
 * newer one on its own, since the newer send may be the only live one and the
 * older may have been taken down since.
 */
function mergeBackupLetter(local: Letter | null, backup: Letter, refused: boolean): Letter | null {
  if (!local || backup.updatedAt > local.updatedAt) return backup;
  const incoming = backup.sent;
  if (!incoming || sameSentAccess(local.sent, incoming)) return null;
  if (!local.sent || refused || incoming.sentAt >= local.sent.sentAt) return { ...local, sent: incoming };
  return null;
}

/**
 * Merges a file made by `exportBackup` into this browser and returns how many
 * letters were written, as described by `mergeBackupLetter`. Images are stored
 * only when their bytes match their hash, and malformed entries are skipped.
 * Throws `BackupFormatError`, before writing anything, when the file is not a
 * backup at all.
 */
export async function importBackup(file: Blob, options: ImportBackupOptions = {}): Promise<number> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(await file.text());
  } catch {
    throw new BackupFormatError();
  }
  if (typeof parsed !== 'object' || parsed === null) throw new BackupFormatError();
  const { kind, version, letters, assets } = parsed as Record<string, unknown>;
  if (kind !== BACKUP_KIND || version !== 1 || !Array.isArray(letters)) throw new BackupFormatError();

  if (Array.isArray(assets)) {
    for (const item of assets) {
      if (typeof item !== 'object' || item === null) continue;
      const { hash, mime, data } = item as Record<string, unknown>;
      if (!isAssetHash(hash) || typeof mime !== 'string' || !mime.startsWith('image/')) continue;
      if (typeof data !== 'string') continue;
      const bytes = fromBase64(data);
      if (!bytes || (await sha256Hex(bytes.buffer)) !== hash) continue;
      await putAsset(new Blob([bytes], { type: mime }));
    }
  }

  const database = await db();
  let written = 0;
  for (const item of letters) {
    const incoming = parseLetter(item);
    if (!incoming) continue;
    const tx = database.transaction('letters', 'readwrite');
    const local = parseLetter(await tx.store.get(incoming.id));
    const merged = mergeBackupLetter(local, incoming, incoming.id === options.refusedSentId);
    if (merged) {
      await tx.store.put(merged);
      written += 1;
    }
    await tx.done;
  }
  return written;
}

const objectUrls = new Map<string, string>();

function forgetObjectUrl(hash: string): void {
  const url = objectUrls.get(hash);
  if (url) {
    URL.revokeObjectURL(url);
    objectUrls.delete(hash);
  }
}

/**
 * Resolves a hash to an object URL for the stored image. URLs are cached for
 * the life of the page so every render of the same image reuses one URL, and
 * revoked when `pruneAssets` removes the image. Rejects when no image is stored.
 */
export const localAssetResolver: AssetResolver = async (hash) => {
  const cached = objectUrls.get(hash);
  if (cached) return cached;
  const blob = await getAsset(hash);
  if (!blob) throw new Error(`No stored image for ${hash}.`);
  const existing = objectUrls.get(hash);
  if (existing) return existing;
  const url = URL.createObjectURL(blob);
  objectUrls.set(hash, url);
  return url;
};
