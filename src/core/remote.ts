/**
 * Client for the letters API. The server implements this same contract:
 *
 * ```
 * POST   /api/letters                      body { visibility, passcode? }            -> 201 { id, editToken }
 * PUT    /api/letters/:id                  auth edit token; body { snapshot, visibility, passcode? } -> 200 { ok: true }
 *           (finalises a send: every asset in snapshot.assets must already be uploaded; unreferenced assets are deleted;
 *            passcode omitted on an update keeps the existing one)
 * PUT    /api/letters/:id/assets/:hash     auth edit token; raw bytes body, Content-Type = mime -> 200 { ok: true }  (idempotent)
 * DELETE /api/letters/:id                  auth edit token -> 200 { ok: true }
 * GET    /api/letters/:id                  -> 200 { locked: false, snapshot } | 200 { locked: true, from, theme, sentAt }
 * POST   /api/letters/:id/open             body { passcode } -> 200 { snapshot, accessToken }
 * GET    /api/letters/:id/assets/:hash     ?t=accessToken for passcode letters -> image bytes, immutable cache
 * ```
 *
 * Auth for writes is `Authorization: Bearer <editToken>`.
 *
 * Errors are JSON `{ error: { code, message, retryAfterSeconds? } }` with codes:
 * `not_found` (404), `forbidden` (403), `wrong_passcode` (401),
 * `locked_out` (429, with retryAfterSeconds), `too_large` (413), `invalid` (400),
 * and `unavailable` (5xx or network failure, synthesised by the client).
 */

import { getAsset } from './drafts';
import {
  LIMITS,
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
  | 'wrong_passcode'
  | 'locked_out'
  | 'too_large'
  | 'invalid'
  | 'unavailable';

const ERROR_CODES: readonly ErrorCode[] = [
  'not_found',
  'forbidden',
  'wrong_passcode',
  'locked_out',
  'too_large',
  'invalid',
  'unavailable',
];

/** Any failure talking to the API, reduced to one of the contract's error codes. */
export class RemoteError extends Error {
  readonly code: ErrorCode;
  /** Seconds until another passcode attempt is allowed; set only for `locked_out`. */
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
 * is required, only its sender, theme and send time. `sentAt` is null when the
 * server does not say, so the reader can leave the date out.
 */
export type FetchedLetter =
  | { locked: false; snapshot: LetterSnapshot }
  | { locked: true; from: string; theme: ThemeId; sentAt: number | null };

/** Reported by `sendLetter` before each step so the UI can show how far a send has got. */
export interface SendProgress {
  stage: 'creating' | 'uploading' | 'finalizing';
  /** Images uploaded so far. */
  uploaded: number;
  /** Images this send uploads in total. */
  total: number;
}

const API = '/api/letters';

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
  if (retryAfter === undefined && code === 'locked_out') {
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
}): Promise<{ id: string; editToken: string }> {
  return request(API, jsonInit('POST', options), (body) =>
    isRecord(body) && typeof body.id === 'string' && body.id && typeof body.editToken === 'string' && body.editToken
      ? { id: body.id, editToken: body.editToken }
      : null,
  );
}

/** Uploads one image's bytes. Uploading the same hash again is harmless. */
export async function uploadAsset(
  remoteId: string,
  editToken: string,
  asset: Pick<AssetRef, 'hash' | 'mime'>,
  data: Blob,
): Promise<void> {
  await request(
    `${letterPath(remoteId)}/assets/${asset.hash}`,
    {
      method: 'PUT',
      headers: { 'Content-Type': asset.mime, Authorization: `Bearer ${editToken}` },
      body: data,
    },
    parseOk,
  );
}

/**
 * Publishes `snapshot` as the letter's content. Every asset it lists must
 * already be uploaded; the server deletes any it no longer lists. Omitting
 * `passcode` on an update keeps the existing one.
 */
export async function finalizeLetter(
  remoteId: string,
  editToken: string,
  body: { snapshot: LetterSnapshot; visibility: Visibility; passcode?: string },
): Promise<void> {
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

/** Loads a letter for reading, or learns that it needs a passcode first. */
export function fetchLetter(remoteId: string): Promise<FetchedLetter> {
  return request(letterPath(remoteId), { method: 'GET' }, (body): FetchedLetter | null => {
    if (!isRecord(body)) return null;
    if (body.locked === true) {
      if (typeof body.from !== 'string') return null;
      const sentAt =
        typeof body.sentAt === 'number' && Number.isFinite(body.sentAt) && body.sentAt >= 0 ? body.sentAt : null;
      return { locked: true, from: body.from, theme: parseThemeId(body.theme), sentAt };
    }
    if (body.locked !== false) return null;
    const snapshot = parseSnapshot(body.snapshot);
    return snapshot ? { locked: false, snapshot } : null;
  });
}

/**
 * Opens a passcode letter. The returned access token authorises its image
 * URLs through `remoteAssetUrl`. Fails with `wrong_passcode` or, after too
 * many attempts, `locked_out`.
 */
export function openLetter(
  remoteId: string,
  passcode: string,
): Promise<{ snapshot: LetterSnapshot; accessToken: string }> {
  return request(`${letterPath(remoteId)}/open`, jsonInit('POST', { passcode }), (body) => {
    if (!isRecord(body) || typeof body.accessToken !== 'string') return null;
    const snapshot = parseSnapshot(body.snapshot);
    return snapshot ? { snapshot, accessToken: body.accessToken } : null;
  });
}

/** The URL an `<img>` loads for one of a sent letter's images. */
export function remoteAssetUrl(remoteId: string, hash: string, accessToken?: string): string {
  const url = `${letterPath(remoteId)}/assets/${encodeURIComponent(hash)}`;
  return accessToken ? `${url}?t=${encodeURIComponent(accessToken)}` : url;
}

/** The absolute link a writer shares with the friend. */
export function letterUrl(remoteId: string): string {
  return `${window.location.origin}/n/${encodeURIComponent(remoteId)}`;
}

/**
 * Sends a draft: reserves a remote letter on the first send (later sends
 * update the same one), uploads every image from IndexedDB, then finalises the
 * snapshot. Limits are checked before anything is uploaded. Returns the
 * `SentRecord` the caller should store on the letter; for a passcode letter
 * it carries the passcode now in force, when this browser knows it.
 */
export async function sendLetter(
  letter: Letter,
  options: { visibility: Visibility; passcode?: string },
  onProgress?: (progress: SendProgress) => void,
): Promise<SentRecord> {
  const { visibility } = options;
  const passcode = options.passcode === '' ? undefined : options.passcode;
  if (passcode !== undefined && passcode.length < LIMITS.passcodeMinLength) {
    throw new RemoteError('invalid', `A passcode needs at least ${LIMITS.passcodeMinLength} characters.`);
  }
  // An update may keep the existing passcode, but a letter becoming private needs a new one.
  if (visibility === 'passcode' && passcode === undefined && letter.sent?.visibility !== 'passcode') {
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

  let remoteId: string;
  let editToken: string;
  if (letter.sent) {
    ({ remoteId, editToken } = letter.sent);
  } else {
    onProgress?.({ stage: 'creating', uploaded: 0, total });
    const created = await createLetter({ visibility, passcode });
    remoteId = created.id;
    editToken = created.editToken;
  }

  for (let i = 0; i < total; i += 1) {
    onProgress?.({ stage: 'uploading', uploaded: i, total });
    await uploadAsset(remoteId, editToken, snapshot.assets[i], blobs[i]);
  }

  onProgress?.({ stage: 'finalizing', uploaded: total, total });
  await finalizeLetter(remoteId, editToken, { snapshot, visibility, passcode });
  const record: SentRecord = { remoteId, editToken, visibility, sentAt };
  // An update that omits the passcode keeps the server's existing one, so the remembered copy stays valid.
  const kept = passcode ?? (letter.sent?.visibility === 'passcode' ? letter.sent.passcode : undefined);
  if (visibility === 'passcode' && kept !== undefined) record.passcode = kept;
  return record;
}
