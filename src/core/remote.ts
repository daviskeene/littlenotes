/**
 * Client for the letters API. The server implements this same contract:
 *
 * ```
 * POST   /api/letters                      body { visibility, passcode?, encryption?, turnstileToken? } -> 201 { id, editToken }
 * PUT    /api/letters/:id                  auth edit token;
 *           link:     body { visibility: 'link', snapshot } -> 200 { ok: true }
 *           passcode: body { visibility: 'passcode', passcode?, encryption, encryptedSnapshot, encryptedAssets, preview } -> 200 { ok: true }
 * PUT    /api/letters/:id/assets/:hash     auth edit token; raw bytes body, Content-Type = mime or application/octet-stream -> 200 { ok: true }
 * DELETE /api/letters/:id                  auth edit token -> 200 { ok: true }
 * GET    /api/letters/:id                  -> 200 { locked: false, snapshot } | 200 { locked: true, from, theme, sentAt, encryption? }
 * POST   /api/letters/:id/open             body { passcode } -> 200 { snapshot | encryptedSnapshot, accessToken }
 * POST   /api/letters/:id/opens            -> 200 { ok: true }
 * GET    /api/letters/:id/opens            auth edit token -> 200 { opens: number | null }
 * POST   /api/letters/opens                body { letters: [{ id, editToken }] } -> 200 { opens: Record<string, number> | null }
 * GET    /api/letters/:id/assets/:hash     Authorization: Bearer <accessToken> for passcode letters -> bytes, immutable cache
 * ```
 *
 * Auth for writes is `Authorization: Bearer <editToken>`.
 *
 * Errors are JSON `{ error: { code, message, retryAfterSeconds? } }` with codes:
 * `not_found` (404), `forbidden` (403), `challenge_failed` (403),
 * `wrong_passcode` (401), `locked_out` (429), `rate_limited` (429),
 * `too_large` (413), `invalid` (400), and `unavailable` (5xx or network failure).
 */

import { getAsset } from './drafts';
import {
  E2EE_VERSION,
  KDF_ITERATIONS,
  decryptAssetBytes,
  decryptLetterPayload,
  derivePasscodeKeys,
  encryptAssetBytes,
  encryptLetterPayload,
  isEncryptedSnapshot,
  isEncryptionParams,
  newEncryptionSalt,
  sha256HexBytes,
  type EncryptedSnapshot,
  type EncryptionParams,
} from './e2ee';
import {
  LIMITS,
  isAllowedImageType,
  parseSnapshot,
  toSnapshot,
  type AssetRef,
  type Letter,
  type LetterSnapshot,
  type SentRecord,
  type Visibility,
} from './model';
import { parseThemeId, type ThemeId } from '../theme/ids';

export type ErrorCode =
  | 'not_found'
  | 'forbidden'
  | 'challenge_failed'
  | 'wrong_passcode'
  | 'locked_out'
  | 'rate_limited'
  | 'too_large'
  | 'invalid'
  | 'unavailable';

const ERROR_CODES: readonly ErrorCode[] = [
  'not_found',
  'forbidden',
  'challenge_failed',
  'wrong_passcode',
  'locked_out',
  'rate_limited',
  'too_large',
  'invalid',
  'unavailable',
];

/** Any failure talking to the API, reduced to one of the contract's error codes. */
export class RemoteError extends Error {
  readonly code: ErrorCode;
  /** Seconds until another attempt is allowed; set for `locked_out` and `rate_limited`. */
  readonly retryAfterSeconds: number | undefined;

  constructor(code: ErrorCode, message: string, retryAfterSeconds?: number) {
    super(message);
    this.name = 'RemoteError';
    this.code = code;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

/**
 * What `GET /api/letters/:id` returns: the letter itself, or, while a passcode
 * is required, only its sender, theme, send time, and E2EE KDF parameters
 * (`encryption` is null only for legacy plaintext passcode letters).
 */
export type FetchedLetter =
  | { locked: false; snapshot: LetterSnapshot }
  | { locked: true; from: string; theme: ThemeId; sentAt: number | null; encryption: EncryptionParams | null };

/** Result of opening a passcode-protected letter. */
export interface OpenedLetter {
  snapshot: LetterSnapshot;
  accessToken: string;
  /** Present for E2EE letters so images can be decrypted in memory. */
  encKey?: CryptoKey;
  /** Maps plaintext asset hashes in `snapshot.assets` to their encrypted storage hashes. */
  assetMap?: Record<string, string>;
}

/** Reported by `sendLetter` before each step so the UI can show how far a send has got. */
export interface SendProgress {
  stage: 'creating' | 'uploading' | 'finalizing';
  /** Images uploaded so far. */
  uploaded: number;
  /** Images this send uploads in total. */
  total: number;
}

const API = '/api/letters';
const ENCRYPTED_MIME = 'application/octet-stream';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function codeForStatus(status: number): ErrorCode {
  switch (status) {
    case 400:
      return 'invalid';
    case 401:
      return 'wrong_passcode';
    case 403:
      return 'forbidden';
    case 404:
      return 'not_found';
    case 413:
      return 'too_large';
    case 429:
      return 'locked_out';
    default:
      return status >= 500 ? 'unavailable' : 'invalid';
  }
}

async function errorFrom(response: Response): Promise<RemoteError> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    // A body that is not JSON (a proxy's error page, say) still maps by status.
  }
  const error = isRecord(body) && isRecord(body.error) ? body.error : {};
  const fallback = codeForStatus(response.status);
  // A 5xx is always `unavailable`, whatever the body claims, so callers can treat it as retryable.
  const code =
    fallback !== 'unavailable' && ERROR_CODES.includes(error.code as ErrorCode)
      ? (error.code as ErrorCode)
      : fallback;
  const message = typeof error.message === 'string' ? error.message : `Request failed with ${response.status}.`;
  let retryAfter = typeof error.retryAfterSeconds === 'number' ? error.retryAfterSeconds : undefined;
  if (retryAfter === undefined && (code === 'locked_out' || code === 'rate_limited')) {
    const header = Number(response.headers.get('Retry-After'));
    if (Number.isFinite(header) && header > 0) retryAfter = header;
  }
  return new RemoteError(code, message, retryAfter);
}

/**
 * Sends one request and returns its parsed JSON body. Network failures and
 * bodies that do not match `parse` become `unavailable`, so callers only ever
 * see a `RemoteError`.
 */
async function request<T>(
  path: string,
  init: RequestInit,
  parse: (body: unknown) => T | null,
): Promise<T> {
  let response: Response;
  try {
    response = await fetch(path, init);
  } catch {
    throw new RemoteError('unavailable', 'The server could not be reached.');
  }
  if (!response.ok) throw await errorFrom(response);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new RemoteError('unavailable', 'The server sent a response that is not JSON.');
  }
  const parsed = parse(body);
  if (parsed === null) throw new RemoteError('unavailable', 'The server sent an unexpected response.');
  return parsed;
}

function jsonInit(method: string, body: unknown, editToken?: string): RequestInit {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (editToken) headers.Authorization = `Bearer ${editToken}`;
  return { method, headers, body: JSON.stringify(body) };
}

function parseOk(body: unknown): true | null {
  return isRecord(body) && body.ok === true ? true : null;
}

function letterPath(remoteId: string): string {
  return `${API}/${encodeURIComponent(remoteId)}`;
}

/** Reserves a remote letter and returns its id and the secret that authorises later writes. */
export function createLetter(options: {
  visibility: Visibility;
  passcode?: string;
  encryption?: EncryptionParams;
  turnstileToken?: string;
}): Promise<{ id: string; editToken: string }> {
  return request(API, jsonInit('POST', options), (body) =>
    isRecord(body) && typeof body.id === 'string' && body.id && typeof body.editToken === 'string' && body.editToken
      ? { id: body.id, editToken: body.editToken }
      : null,
  );
}

/** Uploads one image or encrypted asset blob. Uploading the same hash again is harmless. */
export async function uploadAsset(
  remoteId: string,
  editToken: string,
  asset: Pick<AssetRef, 'hash' | 'mime'>,
  data: Blob | Uint8Array<ArrayBuffer>,
  options: { resetPending?: boolean } = {},
): Promise<void> {
  const headers: Record<string, string> = {
    'Content-Type': asset.mime,
    Authorization: `Bearer ${editToken}`,
  };
  if (options.resetPending) headers['X-Reset-Pending'] = '1';
  await request(
    `${letterPath(remoteId)}/assets/${asset.hash}`,
    {
      method: 'PUT',
      headers,
      body: data,
    },
    parseOk,
  );
}

export type FinalizeBody =
  | { visibility: 'link'; snapshot: LetterSnapshot }
  | {
      visibility: 'passcode';
      passcode?: string;
      encryption: EncryptionParams;
      encryptedSnapshot: EncryptedSnapshot;
      encryptedAssets: string[];
      preview: { from: string; theme: ThemeId; sentAt: number };
    };

/**
 * Publishes the letter's content. Every asset listed must already be uploaded;
 * the server deletes any it no longer lists. Omitting `passcode` on an update
 * keeps the existing one when encryption parameters are unchanged.
 */
export async function finalizeLetter(remoteId: string, editToken: string, body: FinalizeBody): Promise<void> {
  await request(letterPath(remoteId), jsonInit('PUT', body, editToken), parseOk);
}

/** Deletes the remote letter and its images, so its link stops working. */
export async function deleteRemoteLetter(remoteId: string, editToken: string): Promise<void> {
  await request(
    letterPath(remoteId),
    { method: 'DELETE', headers: { Authorization: `Bearer ${editToken}` } },
    parseOk,
  );
}

const OPENS_BATCH_SIZE = 100;

function isOpenCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

/**
 * Records that a reader opened a link letter's envelope. Best-effort: failures
 * are ignored so telemetry never interrupts reading.
 */
export async function recordLetterOpen(remoteId: string): Promise<void> {
  try {
    await fetch(`${letterPath(remoteId)}/opens`, { method: 'POST', keepalive: true });
  } catch {
    // Best-effort counter; ignore network failures.
  }
}

/**
 * Loads the envelope open count for one sent letter (authenticated with its
 * edit token). Returns null when open tracking is not enabled on the server.
 */
export async function fetchLetterOpens(
  remoteId: string,
  editToken: string,
  signal?: AbortSignal,
): Promise<number | null> {
  const result = await request(
    `${letterPath(remoteId)}/opens`,
    { method: 'GET', headers: { Authorization: `Bearer ${editToken}` }, signal },
    (body) => {
      if (!isRecord(body)) return null;
      if (body.opens === null) return { opens: null as number | null };
      return isOpenCount(body.opens) ? { opens: body.opens as number | null } : null;
    },
  );
  return result.opens;
}

/**
 * Loads envelope open counts for a batch of sent letters (authenticated with
 * each letter's edit token). Returns null when open tracking is not enabled on
 * the server.
 */
export async function fetchLetterOpensBatch(
  letters: readonly { remoteId: string; editToken: string }[],
  signal?: AbortSignal,
): Promise<Record<string, number> | null> {
  if (letters.length === 0) return {};
  const counts: Record<string, number> = {};
  for (let start = 0; start < letters.length; start += OPENS_BATCH_SIZE) {
    const chunk = letters.slice(start, start + OPENS_BATCH_SIZE);
    const result = await request(
      `${API}/opens`,
      {
        ...jsonInit('POST', {
          letters: chunk.map(({ remoteId, editToken }) => ({ id: remoteId, editToken })),
        }),
        signal,
      },
      (body) => {
        if (!isRecord(body)) return null;
        if (body.opens === null) return { opens: null as Record<string, number> | null };
        if (!isRecord(body.opens)) return null;
        const parsed: Record<string, number> = {};
        for (const [id, count] of Object.entries(body.opens)) {
          if (isOpenCount(count)) parsed[id] = count;
        }
        return { opens: parsed as Record<string, number> | null };
      },
    );
    if (result.opens === null) return null;
    Object.assign(counts, result.opens);
  }
  return counts;
}

/** Loads a letter for reading, or learns that it needs a passcode first. */
export function fetchLetter(remoteId: string): Promise<FetchedLetter> {
  return request(letterPath(remoteId), { method: 'GET' }, (body): FetchedLetter | null => {
    if (!isRecord(body)) return null;
    if (body.locked === true) {
      if (typeof body.from !== 'string') return null;
      const sentAt =
        typeof body.sentAt === 'number' && Number.isFinite(body.sentAt) && body.sentAt >= 0 ? body.sentAt : null;
      const encryption =
        body.encryption === undefined || body.encryption === null
          ? null
          : isEncryptionParams(body.encryption)
            ? body.encryption
            : undefined;
      if (encryption === undefined) return null;
      return { locked: true, from: body.from, theme: parseThemeId(body.theme), sentAt, encryption };
    }
    if (body.locked !== false) return null;
    const snapshot = parseSnapshot(body.snapshot);
    return snapshot ? { locked: false, snapshot } : null;
  });
}

/**
 * Opens a passcode letter. For E2EE letters (`encryption` present), derives
 * `authKey` + `encKey` locally, unlocks the ciphertext with `authKey`, and
 * decrypts the snapshot in memory. Legacy plaintext passcode letters
 * (`encryption` null) continue to open directly for backward compatibility.
 */
export async function openLetter(
  remoteId: string,
  passcode: string,
  encryption: EncryptionParams | null = null,
): Promise<OpenedLetter> {
  if (encryption) {
    const { authKey, encKey } = await derivePasscodeKeys(passcode, encryption);
    const response = await request(
      `${letterPath(remoteId)}/open`,
      jsonInit('POST', { passcode: authKey }),
      (body) => {
        if (!isRecord(body) || typeof body.accessToken !== 'string') return null;
        if (!isEncryptedSnapshot(body.encryptedSnapshot)) return null;
        return { encryptedSnapshot: body.encryptedSnapshot, accessToken: body.accessToken };
      },
    );
    const decrypted = await decryptLetterPayload(encKey, remoteId, response.encryptedSnapshot);
    if (!decrypted) {
      throw new RemoteError('wrong_passcode', 'That passcode is not right.');
    }
    return {
      snapshot: decrypted.snapshot,
      accessToken: response.accessToken,
      encKey,
      assetMap: decrypted.assetMap,
    };
  }

  return request(`${letterPath(remoteId)}/open`, jsonInit('POST', { passcode }), (body) => {
    if (!isRecord(body) || typeof body.accessToken !== 'string') return null;
    const snapshot = parseSnapshot(body.snapshot);
    return snapshot ? { snapshot, accessToken: body.accessToken } : null;
  });
}

/** The public URL an `<img>` loads directly for a `link` letter's images. */
export function remoteAssetUrl(remoteId: string, hash: string): string {
  return `${letterPath(remoteId)}/assets/${encodeURIComponent(hash)}`;
}

/**
 * Fetches a private passcode letter's asset using `Authorization: Bearer`
 * (never in the query string), decrypting it in memory for E2EE letters.
 */
export async function fetchRemoteAsset(
  remoteId: string,
  plainHash: string,
  options: {
    accessToken: string;
    mime: string;
    encKey?: CryptoKey;
    cipherHash?: string;
  },
): Promise<Blob> {
  if (!isAllowedImageType(options.mime)) throw new RemoteError('invalid', 'Unsupported image type.');
  const storageHash = options.encKey ? options.cipherHash : plainHash;
  if (!storageHash) throw new RemoteError('not_found', 'This image does not exist.');

  let response: Response;
  try {
    response = await fetch(remoteAssetUrl(remoteId, storageHash), {
      method: 'GET',
      headers: { Authorization: `Bearer ${options.accessToken}` },
    });
  } catch {
    throw new RemoteError('unavailable', 'The server could not be reached.');
  }
  if (!response.ok) throw await errorFrom(response);

  const wireBytes = new Uint8Array(await response.arrayBuffer());
  if (options.encKey) {
    const plain = await decryptAssetBytes(options.encKey, remoteId, plainHash, wireBytes);
    if (!plain) throw new RemoteError('unavailable', 'The image could not be decrypted.');
    return new Blob([plain], { type: options.mime });
  }
  return new Blob([wireBytes], { type: options.mime });
}

/** The absolute link a writer shares with the friend. */
export function letterUrl(remoteId: string): string {
  return `${window.location.origin}/n/${encodeURIComponent(remoteId)}`;
}

/**
 * Sends a draft: reserves a remote letter on the first send (later sends
 * update the same one), uploads every image from IndexedDB, then finalises the
 * snapshot. Passcode letters are end-to-end encrypted in the browser before
 * anything is uploaded.
 */
export async function sendLetter(
  letter: Letter,
  options: { visibility: Visibility; passcode?: string; turnstileToken?: string },
  onProgress?: (progress: SendProgress) => void,
): Promise<SentRecord> {
  const { visibility, turnstileToken } = options;
  const givenPasscode = options.passcode === '' ? undefined : options.passcode;
  if (givenPasscode !== undefined && givenPasscode.length < LIMITS.passcodeMinLength) {
    throw new RemoteError('invalid', `A passcode needs at least ${LIMITS.passcodeMinLength} characters.`);
  }

  // E2EE requires the plaintext passcode locally to encrypt the updated content.
  const effectivePasscode =
    visibility === 'passcode'
      ? givenPasscode ?? (letter.sent?.visibility === 'passcode' ? letter.sent.passcode : undefined)
      : undefined;
  if (visibility === 'passcode' && !effectivePasscode) {
    throw new RemoteError('invalid', 'A passcode is required.');
  }

  const sentAt = Date.now();
  const snapshot = toSnapshot(letter, sentAt);
  const total = snapshot.assets.length;
  if (total > LIMITS.imagesPerLetter) {
    throw new RemoteError('too_large', `A letter can hold at most ${LIMITS.imagesPerLetter} images.`);
  }

  const blobs: Blob[] = [];
  let size = new Blob([JSON.stringify(snapshot)]).size;
  for (const asset of snapshot.assets) {
    const blob = await getAsset(asset.hash);
    if (!blob) throw new RemoteError('invalid', 'An image in this letter is missing from this browser.');
    if (blob.size > LIMITS.imageBytes) throw new RemoteError('too_large', 'An image in this letter is too large.');
    size += blob.size;
    blobs.push(blob);
  }
  if (size > LIMITS.letterBytes) throw new RemoteError('too_large', 'This letter is too large to send.');

  if (visibility === 'passcode' && effectivePasscode) {
    const keepingSameE2eePasscode =
      letter.sent?.visibility === 'passcode' &&
      givenPasscode === undefined &&
      Boolean(letter.sent.kdfSalt) &&
      Boolean(letter.sent.kdfIterations);

    const encryption: EncryptionParams = keepingSameE2eePasscode
      ? {
          version: E2EE_VERSION,
          salt: letter.sent!.kdfSalt!,
          iterations: letter.sent!.kdfIterations!,
        }
      : {
          version: E2EE_VERSION,
          salt: newEncryptionSalt(),
          iterations: KDF_ITERATIONS,
        };

    const { authKey, encKey } = await derivePasscodeKeys(effectivePasscode, encryption);

    let remoteId: string;
    let editToken: string;
    if (letter.sent) {
      ({ remoteId, editToken } = letter.sent);
    } else {
      onProgress?.({ stage: 'creating', uploaded: 0, total });
      const created = await createLetter({
        visibility: 'passcode',
        passcode: authKey,
        encryption,
        ...(turnstileToken ? { turnstileToken } : {}),
      });
      remoteId = created.id;
      editToken = created.editToken;
    }

    const assetMap: Record<string, string> = {};
    const encryptedAssets: string[] = [];
    for (let i = 0; i < total; i += 1) {
      onProgress?.({ stage: 'uploading', uploaded: i, total });
      const plainHash = snapshot.assets[i].hash;
      const plainBytes = new Uint8Array(await blobs[i].arrayBuffer());
      const cipherBytes = await encryptAssetBytes(encKey, remoteId, plainHash, plainBytes);
      const cipherHash = await sha256HexBytes(cipherBytes);
      await uploadAsset(
        remoteId,
        editToken,
        { hash: cipherHash, mime: ENCRYPTED_MIME },
        cipherBytes,
        { resetPending: i === 0 && Boolean(letter.sent) },
      );
      assetMap[plainHash] = cipherHash;
      encryptedAssets.push(cipherHash);
    }

    onProgress?.({ stage: 'finalizing', uploaded: total, total });
    const encryptedSnapshot = await encryptLetterPayload(encKey, remoteId, { snapshot, assetMap });
    await finalizeLetter(remoteId, editToken, {
      visibility: 'passcode',
      ...(!keepingSameE2eePasscode ? { passcode: authKey } : {}),
      encryption,
      encryptedSnapshot,
      encryptedAssets,
      preview: { from: snapshot.from, theme: snapshot.theme, sentAt: snapshot.sentAt },
    });

    return {
      remoteId,
      editToken,
      visibility: 'passcode',
      sentAt,
      passcode: effectivePasscode,
      kdfSalt: encryption.salt,
      kdfIterations: encryption.iterations,
    };
  }

  let remoteId: string;
  let editToken: string;
  if (letter.sent) {
    ({ remoteId, editToken } = letter.sent);
  } else {
    onProgress?.({ stage: 'creating', uploaded: 0, total });
    const created = await createLetter({
      visibility: 'link',
      ...(turnstileToken ? { turnstileToken } : {}),
    });
    remoteId = created.id;
    editToken = created.editToken;
  }

  for (let i = 0; i < total; i += 1) {
    onProgress?.({ stage: 'uploading', uploaded: i, total });
    await uploadAsset(remoteId, editToken, snapshot.assets[i], blobs[i], {
      resetPending: i === 0 && Boolean(letter.sent),
    });
  }

  onProgress?.({ stage: 'finalizing', uploaded: total, total });
  await finalizeLetter(remoteId, editToken, { snapshot, visibility: 'link' });
  return { remoteId, editToken, visibility: 'link', sentAt };
}
