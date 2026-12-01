import { isAssetHash, parseSnapshot, type LetterSnapshot } from './model.js';

/**
 * End-to-end encryption for passcode-protected notes, using WebCrypto alone.
 *
 * A passcode never leaves the browser. Instead, PBKDF2-SHA256 stretches the
 * normalised passcode with a per-letter 16-byte salt, and HKDF-SHA256 splits
 * that secret into two independent 256-bit keys:
 *
 *   - `authKey` (base64url) is sent to the server, which hashes it with scrypt
 *     and enforces online lockout before returning any ciphertext.
 *   - `encKey` (AES-256-GCM) stays in the browser and encrypts both the
 *     snapshot JSON and every uploaded photo.
 *
 * Keeping the server-side gate alongside client-side encryption means a link
 * holder cannot download ciphertext to brute-force offline, while a server or
 * R2 compromise still yields only opaque ciphertext.
 */

export const E2EE_VERSION = 1 as const;
export const KDF_ITERATIONS = 600_000;
export const KDF_MIN_ITERATIONS = 100_000;
export const KDF_MAX_ITERATIONS = 2_000_000;

/** Extra bytes an encrypted asset carries beyond its plaintext: 1 version + 12 IV + 16 GCM tag. */
export const ENCRYPTED_ASSET_OVERHEAD = 1 + 12 + 16;

const SALT_BYTES = 16;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const SALT_PATTERN = /^[A-Za-z0-9_-]{22}$/;
const IV_PATTERN = /^[A-Za-z0-9_-]{16}$/;
const BASE64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

/** Stored in `meta.json` and returned by `GET /api/letters/:id` while a note is sealed. */
export interface EncryptionParams {
  version: 1;
  /** 16 random bytes, base64url without padding (22 chars). */
  salt: string;
  /** PBKDF2-SHA256 iteration count. */
  iterations: number;
}

/** Stored in `snapshot.json` for an encrypted passcode letter. */
export interface EncryptedSnapshot {
  v: 1;
  /** 12-byte AES-GCM IV, base64url without padding (16 chars). */
  iv: string;
  /** AES-GCM ciphertext + 16-byte tag, base64url without padding. */
  ct: string;
}

/** Plaintext JSON sealed inside `EncryptedSnapshot`. */
export interface DecryptedLetterPayload {
  snapshot: LetterSnapshot;
  /** Maps each plaintext asset SHA-256 hash in `snapshot.assets` to its encrypted blob's SHA-256 hash in storage. */
  assetMap: Record<string, string>;
}

export interface DerivedPasscodeKeys {
  /** 256-bit base64url secret sent to the server as the passcode gate. */
  authKey: string;
  /** AES-256-GCM key kept exclusively in the browser. */
  encKey: CryptoKey;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true });

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function fromBase64Url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!text || !BASE64URL_PATTERN.test(text)) return null;
  const pad = (4 - (text.length % 4)) % 4;
  const base64 = text.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(pad);
  try {
    const binary = atob(base64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

export function isEncryptionParams(value: unknown): value is EncryptionParams {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== 3) return false;
  return (
    record.version === E2EE_VERSION &&
    typeof record.salt === 'string' &&
    SALT_PATTERN.test(record.salt) &&
    typeof record.iterations === 'number' &&
    Number.isInteger(record.iterations) &&
    record.iterations >= KDF_MIN_ITERATIONS &&
    record.iterations <= KDF_MAX_ITERATIONS
  );
}

export function isEncryptedSnapshot(value: unknown): value is EncryptedSnapshot {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record);
  if (keys.length !== 3) return false;
  return (
    record.v === E2EE_VERSION &&
    typeof record.iv === 'string' &&
    IV_PATTERN.test(record.iv) &&
    typeof record.ct === 'string' &&
    record.ct.length >= 22 &&
    BASE64URL_PATTERN.test(record.ct)
  );
}

/** Generates a fresh 16-byte base64url salt for a passcode letter. */
export function newEncryptionSalt(): string {
  const bytes = new Uint8Array(SALT_BYTES);
  crypto.getRandomValues(bytes);
  return toBase64Url(bytes);
}

/** Lowercase hex SHA-256 of `bytes`, using WebCrypto. */
export async function sha256HexBytes(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  let hex = '';
  for (const byte of digest) hex += byte.toString(16).padStart(2, '0');
  return hex;
}

/**
 * Derives `authKey` (for server verification) and `encKey` (for local AES-GCM)
 * from the writer or reader's passcode and the letter's KDF parameters.
 */
export async function derivePasscodeKeys(
  passcode: string,
  params: EncryptionParams,
): Promise<DerivedPasscodeKeys> {
  const salt = fromBase64Url(params.salt);
  if (!salt || salt.byteLength !== SALT_BYTES) throw new Error('Invalid encryption salt.');

  const baseKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(passcode.normalize('NFC')),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const masterBits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: params.iterations, hash: 'SHA-256' },
    baseKey,
    256,
  );
  const hkdfKey = await crypto.subtle.importKey('raw', masterBits, 'HKDF', false, ['deriveBits', 'deriveKey']);

  const authBits = await crypto.subtle.deriveBits(
    { name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode('notes:v1:auth') },
    hkdfKey,
    256,
  );
  const encKey = await crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt, info: encoder.encode('notes:v1:enc') },
    hkdfKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
  return { authKey: toBase64Url(new Uint8Array(authBits)), encKey };
}

function snapshotAad(letterId: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(`notes:v1:snapshot:${letterId}`) as Uint8Array<ArrayBuffer>;
}

function assetAad(letterId: string, plainHash: string): Uint8Array<ArrayBuffer> {
  return encoder.encode(`notes:v1:asset:${letterId}:${plainHash}`) as Uint8Array<ArrayBuffer>;
}

/** Encrypts a snapshot and its plaintext-to-ciphertext asset map for `letterId`. */
export async function encryptLetterPayload(
  encKey: CryptoKey,
  letterId: string,
  payload: DecryptedLetterPayload,
): Promise<EncryptedSnapshot> {
  const iv = new Uint8Array(IV_BYTES);
  crypto.getRandomValues(iv);
  const plaintext = encoder.encode(JSON.stringify(payload)) as Uint8Array<ArrayBuffer>;
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: snapshotAad(letterId) },
    encKey,
    plaintext,
  );
  return {
    v: E2EE_VERSION,
    iv: toBase64Url(iv),
    ct: toBase64Url(new Uint8Array(cipherBuffer)),
  };
}

/** Decrypts and validates a snapshot payload for `letterId`. Returns null if decryption or validation fails. */
export async function decryptLetterPayload(
  encKey: CryptoKey,
  letterId: string,
  encrypted: EncryptedSnapshot,
): Promise<DecryptedLetterPayload | null> {
  if (!isEncryptedSnapshot(encrypted)) return null;
  const iv = fromBase64Url(encrypted.iv);
  const ct = fromBase64Url(encrypted.ct);
  if (!iv || iv.byteLength !== IV_BYTES || !ct || ct.byteLength < TAG_BYTES) return null;

  let plainBuffer: ArrayBuffer;
  try {
    plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: snapshotAad(letterId) },
      encKey,
      ct,
    );
  } catch {
    return null;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(decoder.decode(new Uint8Array(plainBuffer)));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
  const record = parsed as Record<string, unknown>;
  const snapshot = parseSnapshot(record.snapshot);
  if (!snapshot) return null;
  if (typeof record.assetMap !== 'object' || record.assetMap === null || Array.isArray(record.assetMap)) return null;

  const assetMap: Record<string, string> = {};
  for (const asset of snapshot.assets) {
    const cipherHash = (record.assetMap as Record<string, unknown>)[asset.hash];
    if (!isAssetHash(cipherHash)) return null;
    assetMap[asset.hash] = cipherHash;
  }
  return { snapshot, assetMap };
}

/**
 * Encrypts one image's raw bytes for `letterId` and its plaintext SHA-256 hash.
 * Wire layout: `[version=1 (1B), iv (12B), ciphertext + GCM tag]`.
 */
export async function encryptAssetBytes(
  encKey: CryptoKey,
  letterId: string,
  plainHash: string,
  plainBytes: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer>> {
  const iv = new Uint8Array(IV_BYTES);
  crypto.getRandomValues(iv);
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: assetAad(letterId, plainHash) },
    encKey,
    plainBytes,
  );
  const cipher = new Uint8Array(cipherBuffer);
  const out = new Uint8Array(1 + IV_BYTES + cipher.byteLength);
  out[0] = E2EE_VERSION;
  out.set(iv, 1);
  out.set(cipher, 1 + IV_BYTES);
  return out;
}

/**
 * Decrypts an asset blob and verifies its decrypted bytes match `plainHash`.
 * Returns null if authentication fails or the decrypted hash does not match.
 */
export async function decryptAssetBytes(
  encKey: CryptoKey,
  letterId: string,
  plainHash: string,
  wireBytes: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array<ArrayBuffer> | null> {
  if (wireBytes.byteLength < ENCRYPTED_ASSET_OVERHEAD || wireBytes[0] !== E2EE_VERSION) return null;
  const iv = wireBytes.slice(1, 1 + IV_BYTES);
  const ct = wireBytes.slice(1 + IV_BYTES);
  let plainBuffer: ArrayBuffer;
  try {
    plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData: assetAad(letterId, plainHash) },
      encKey,
      ct,
    );
  } catch {
    return null;
  }
  const plain = new Uint8Array(plainBuffer);
  if ((await sha256HexBytes(plain)) !== plainHash) return null;
  return plain;
}
