import {
  ENCRYPTED_ASSET_OVERHEAD,
  isEncryptedSnapshot,
  isEncryptionParams,
  type EncryptedSnapshot,
  type EncryptionParams,
} from '../src/core/e2ee.js';
import {
  LIMITS,
  isAssetHash,
  parseSnapshot,
  type LetterSnapshot,
  type Visibility,
} from '../src/core/model.js';
import { resolveThemeId } from '../src/theme/ids.js';
import {
  LETTER_ID_PATTERN,
  hashPasscode,
  newEditToken,
  newLetterId,
  safeEqual,
  sha256Hex,
  signAccessToken,
  verifyAccessToken,
  verifyPasscode,
} from './crypto.js';
import { ApiError, BASE_HEADERS, errorResponse, json, readBody, readJson } from './http.js';
import { isImageType, matchesSignature, mediaType, type ImageType } from './images.js';
import {
  ENCRYPTED_ASSET_MIME,
  PREVIEW_FROM_MAX,
  assetKey,
  assetPrefix,
  deleteLetter,
  pendingKey,
  readMeta,
  readMetaWithEtag,
  snapshotKey,
  writeMeta,
  writeMetaIfMatch,
  type LetterMeta,
  type LetterPreview,
  type StoredAssetMime,
} from './letters.js';
import { OPEN_DEBOUNCE_MS, type OpenCounter } from './opens.js';
import { IP_LIMITS, clientIp, clientIpKey, type RateLimiter } from './rate-limit.js';
import { findBodyProblem, findOpeningProblem, findSoundtrackProblem, findThemeProblem } from './schema.js';
import type { Storage } from './storage.js';
import type { TurnstileVerifier } from './turnstile.js';

/**
 * The letters API described at the top of `src/core/remote.ts`, as one
 * framework-free function over web-standard `Request` and `Response`, so the
 * same code runs as a Vercel function and inside the Vite dev server.
 */

export interface Env {
  storage: Storage;
  /** HMAC key for passcode-letter access tokens and hashed rate-limit keys. */
  tokenSecret: string;
  /** Optional Upstash/memory rate limiter for IP throttling and atomic Redis passcode lockout. */
  rateLimiter?: RateLimiter;
  /** Optional Upstash/memory counter for per-letter envelope open counts. */
  openCounter?: OpenCounter;
  /** Optional Cloudflare Turnstile verifier required on `POST /api/letters` when configured. */
  turnstile?: TurnstileVerifier;
  /** Clock in epoch milliseconds; tests replace it. */
  now?: () => number;
}

/** Wrong passcodes allowed within one window before a letter refuses further attempts. */
export const MAX_FAILURES = 5;
export const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
/** How long an access token from a correct passcode keeps a letter's images loadable. */
export const ACCESS_TOKEN_TTL_MS = 6 * 60 * 60 * 1000;
/** Largest plaintext snapshot accepted, measured as its JSON. */
export const SNAPSHOT_JSON_BYTES = 512 * 1024;
/** Largest encrypted snapshot envelope (base64url expansion of 512 KB + asset map). */
const ENCRYPTED_SNAPSHOT_BYTES = Math.ceil(SNAPSHOT_JSON_BYTES * 1.4) + 16 * 1024;
/** Request bodies are capped before parsing: small for create and open, room for a full snapshot on finalise. */
const SMALL_JSON_BYTES = 8 * 1024;
const BATCH_OPENS_JSON_BYTES = 32 * 1024;
const FINALIZE_JSON_BYTES = 1024 * 1024;
const PASSCODE_MAX_LENGTH = 256;
/** Max letters queried in one `POST /api/letters/opens` batch. */
export const MAX_BATCH_OPENS = 100;
const BATCH_OPENS_CONCURRENCY = 10;
const EDIT_TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
/** Max compare-and-swap retries on `meta.json` when reserving a passcode attempt without Redis. */
const LOCKOUT_CAS_RETRIES = 3;

const ok = (): Response => json(200, { ok: true });

export async function handleRequest(request: Request, env: Env): Promise<Response> {
  try {
    return await route(request, env);
  } catch (error) {
    if (error instanceof ApiError) return errorResponse(error);
    console.error('Unhandled API error', error);
    return errorResponse(new ApiError('unavailable', 'Something went wrong. Please try again.', { status: 500 }));
  }
}

/** A known path with an unsupported method: status 405, reported with the contract's `invalid` code. */
function methodNotAllowed(): never {
  throw new ApiError('invalid', 'That method is not supported here.', { status: 405 });
}

async function route(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const parts = url.pathname.split('/');
  // parts[0] is '' (leading slash); every route lives under /api/letters.
  if (parts[1] !== 'api' || parts[2] !== 'letters') throw new ApiError('not_found', 'Not found.');
  const rest = parts.slice(3);
  const method = request.method.toUpperCase();

  if (rest.length === 0) {
    if (method === 'POST') return createLetter(request, env);
    methodNotAllowed();
  }

  if (rest.length === 1 && rest[0] === 'opens') {
    if (method === 'POST') return getOpensBatch(request, env);
    methodNotAllowed();
  }

  const id = rest[0];
  if (!LETTER_ID_PATTERN.test(id)) throw new ApiError('not_found', 'This letter does not exist.');

  if (rest.length === 1) {
    if (method === 'GET') return getLetter(id, env);
    if (method === 'PUT') return finalizeLetter(request, id, env);
    if (method === 'DELETE') return removeLetter(request, id, env);
    methodNotAllowed();
  }

  if (rest.length === 2 && rest[1] === 'open') {
    if (method === 'POST') return openLetter(request, id, env);
    methodNotAllowed();
  }

  if (rest.length === 2 && rest[1] === 'opens') {
    if (method === 'GET') return getLetterOpens(request, id, env);
    if (method === 'POST') return recordLinkOpen(request, id, env);
    methodNotAllowed();
  }

  if (rest.length === 3 && rest[1] === 'assets') {
    const hash = rest[2];
    if (method === 'GET') return getAsset(request, id, hash, env);
    if (method === 'PUT') return uploadAsset(request, id, hash, env);
    methodNotAllowed();
  }

  throw new ApiError('not_found', 'Not found.');
}

const now = (env: Env): number => (env.now ? env.now() : Date.now());

async function loadMeta(env: Env, id: string): Promise<LetterMeta> {
  const meta = await readMeta(env.storage, id);
  if (!meta) throw new ApiError('not_found', 'This letter does not exist.');
  return meta;
}

/** Loads the letter and checks `Authorization: Bearer <editToken>` against its stored hash. */
async function authorize(request: Request, env: Env, id: string): Promise<LetterMeta> {
  const meta = await loadMeta(env, id);
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(request.headers.get('Authorization') ?? '');
  if (!match || !safeEqual(sha256Hex(match[1]), meta.editTokenHash)) {
    throw new ApiError('forbidden', 'This edit token does not match the letter.');
  }
  return meta;
}

function parseVisibility(value: unknown): Visibility {
  if (value === 'link' || value === 'passcode') return value;
  throw new ApiError('invalid', 'Visibility must be "link" or "passcode".');
}

/** The passcode (or derived E2EE authKey) from a body: undefined when absent, otherwise acceptable text. */
function parsePasscode(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new ApiError('invalid', 'The passcode must be text.');
  if (value.length < LIMITS.passcodeMinLength) {
    throw new ApiError('invalid', `A passcode needs at least ${LIMITS.passcodeMinLength} characters.`);
  }
  if (value.length > PASSCODE_MAX_LENGTH) throw new ApiError('invalid', 'That passcode is too long.');
  return value;
}

function parseEncryption(value: unknown): EncryptionParams | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isEncryptionParams(value)) throw new ApiError('invalid', 'Invalid encryption parameters.');
  return value;
}

function parsePreview(value: unknown): LetterPreview & { sentAt: number } {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ApiError('invalid', 'Encrypted letters require preview metadata.');
  }
  const record = value as Record<string, unknown>;
  if (typeof record.from !== 'string') throw new ApiError('invalid', 'Preview sender must be text.');
  const theme = resolveThemeId(record.theme);
  if (!theme) throw new ApiError('invalid', 'The theme is not one this server knows.');
  if (typeof record.sentAt !== 'number' || !Number.isFinite(record.sentAt) || record.sentAt < 0) {
    throw new ApiError('invalid', 'Preview send time is invalid.');
  }
  return { from: record.from.slice(0, PREVIEW_FROM_MAX), theme, sentAt: record.sentAt };
}

async function createLetter(request: Request, env: Env): Promise<Response> {
  if (env.rateLimiter) {
    const ipKey = clientIpKey(request, env.tokenSecret);
    if (ipKey) {
      const limit = await env.rateLimiter.consume(
        `notes:create:${ipKey}`,
        IP_LIMITS.createPerHour,
        IP_LIMITS.createWindowMs,
      );
      if (!limit.allowed) {
        throw new ApiError('rate_limited', 'Too many notes were created from here recently. Try again later.', {
          retryAfterSeconds: limit.retryAfterSeconds,
        });
      }
    }
  }

  const body = await readJson(request, SMALL_JSON_BYTES);

  if (env.turnstile) {
    const token = typeof body.turnstileToken === 'string' ? body.turnstileToken : '';
    const verified = await env.turnstile.verify(token, clientIp(request));
    if (!verified) {
      throw new ApiError('challenge_failed', 'Verification failed. Please try again.');
    }
  }

  const visibility = parseVisibility(body.visibility);
  const passcode = parsePasscode(body.passcode);
  const encryption = parseEncryption(body.encryption);
  if (visibility === 'passcode') {
    if (passcode === undefined) throw new ApiError('invalid', 'A passcode is required.');
    if (!encryption) throw new ApiError('invalid', 'Passcode letters must be encrypted.');
  }

  const id = newLetterId();
  const editToken = newEditToken();
  const time = now(env);
  const meta: LetterMeta = {
    version: 1,
    visibility,
    passcode: visibility === 'passcode' && passcode !== undefined ? await hashPasscode(passcode) : null,
    passcodeVersion: 1,
    ...(visibility === 'passcode' && encryption ? { encryption } : {}),
    editTokenHash: sha256Hex(editToken),
    createdAt: time,
    updatedAt: time,
    finalizedAt: null,
    assets: {},
    referenced: [],
    failures: { count: 0, windowStart: 0 },
  };
  await writeMeta(env.storage, id, meta);
  await env.storage.put(pendingKey(id), String(time), 'text/plain');
  return json(201, { id, editToken });
}

async function uploadAsset(request: Request, id: string, hash: string, env: Env): Promise<Response> {
  if (!isAssetHash(hash)) throw new ApiError('invalid', 'An asset hash is 64 lowercase hex characters.');
  const meta = await authorize(request, env, id);
  const resetPending = request.headers.get('X-Reset-Pending') === '1';

  const existingPending = Object.entries(meta.assets).filter(([key]) => !meta.referenced.includes(key));
  const stalePending = resetPending ? existingPending.filter(([key]) => key !== hash) : [];
  const activePending = resetPending ? existingPending.filter(([key]) => key === hash) : existingPending;

  // Content-addressed: the same hash is the same bytes, so a repeat upload changes nothing
  // unless the caller also asked to discard stale pending blobs from an earlier failed update.
  if (meta.assets[hash] && stalePending.length === 0) return ok();

  const type = mediaType(request.headers.get('Content-Type'));
  const isEncrypted = type === ENCRYPTED_ASSET_MIME;
  if (!meta.assets[hash]) {
    if (!isEncrypted && !isImageType(type)) {
      throw new ApiError('invalid', 'Only WebP, JPEG, PNG, GIF and AVIF images can be uploaded.');
    }
    if (activePending.length >= LIMITS.imagesPerLetter) {
      throw new ApiError('too_large', `A letter can hold at most ${LIMITS.imagesPerLetter} images.`);
    }

    const maxBytes = isEncrypted ? LIMITS.imageBytes + ENCRYPTED_ASSET_OVERHEAD : LIMITS.imageBytes;
    const bytes = await readBody(request, maxBytes);
    if (bytes.byteLength === 0 || (isEncrypted && bytes.byteLength < ENCRYPTED_ASSET_OVERHEAD)) {
      throw new ApiError('invalid', 'The image is empty.');
    }
    if (!isEncrypted && !matchesSignature(type as ImageType, bytes)) {
      throw new ApiError('invalid', 'The file is not the kind of image it claims to be.');
    }
    if (sha256Hex(bytes) !== hash) throw new ApiError('invalid', 'The image does not match its hash.');

    const maxLetterBytes =
      LIMITS.letterBytes + (isEncrypted ? LIMITS.imagesPerLetter * ENCRYPTED_ASSET_OVERHEAD : 0);
    const pendingBytes = activePending.reduce((sum, [, asset]) => sum + asset.bytes, 0);
    if (pendingBytes + bytes.byteLength > maxLetterBytes) {
      throw new ApiError('too_large', 'This letter is too large to send.');
    }

    const mime = type as StoredAssetMime;
    await env.storage.put(assetKey(id, hash), bytes, mime);
    // Remove abandoned pending blobs from earlier failed updates only after the new upload is validated and stored.
    for (const [staleHash] of stalePending) {
      await env.storage.delete(assetKey(id, staleHash));
    }

    // Re-read so an upload that finished meanwhile is not dropped from the list.
    const latest = await readMeta(env.storage, id);
    if (!latest) {
      await env.storage.delete(assetKey(id, hash));
      throw new ApiError('not_found', 'This letter does not exist.');
    }
    for (const [staleHash] of stalePending) {
      if (!latest.referenced.includes(staleHash)) delete latest.assets[staleHash];
    }
    latest.assets[hash] = { mime, bytes: bytes.byteLength };
    latest.updatedAt = now(env);
    await writeMeta(env.storage, id, latest);
    return ok();
  }

  for (const [staleHash] of stalePending) {
    await env.storage.delete(assetKey(id, staleHash));
  }
  const latest = await readMeta(env.storage, id);
  if (!latest) throw new ApiError('not_found', 'This letter does not exist.');
  for (const [staleHash] of stalePending) {
    if (!latest.referenced.includes(staleHash)) delete latest.assets[staleHash];
  }
  latest.updatedAt = now(env);
  await writeMeta(env.storage, id, latest);
  return ok();
}

/**
 * Validates a plaintext link-letter snapshot for publishing. Readers render
 * whatever is stored, so beyond `parseSnapshot`'s shape check every node, mark
 * and attribute is checked against the editor schema, every asset must have
 * been uploaded as a real image with the type and size claimed, and the limits
 * are enforced.
 */
function validateSnapshot(raw: unknown, meta: LetterMeta): { snapshot: LetterSnapshot; serialized: string } {
  const snapshot = parseSnapshot(raw);
  if (!snapshot) throw new ApiError('invalid', 'The letter is not in a format this server accepts.');
  const rawAssets = (raw as { assets: unknown[] }).assets;
  if (rawAssets.length !== snapshot.assets.length) {
    throw new ApiError('invalid', 'The letter lists an image more than once or in an unreadable form.');
  }

  const serialized = JSON.stringify(snapshot);
  if (new TextEncoder().encode(serialized).byteLength > SNAPSHOT_JSON_BYTES) {
    throw new ApiError('too_large', 'This letter is too long to send.');
  }
  if (snapshot.assets.length > LIMITS.imagesPerLetter) {
    throw new ApiError('too_large', `A letter can hold at most ${LIMITS.imagesPerLetter} images.`);
  }

  let total = new TextEncoder().encode(serialized).byteLength;
  for (const asset of snapshot.assets) {
    const stored = meta.assets[asset.hash];
    if (!stored) throw new ApiError('invalid', 'An image in this letter was not uploaded.');
    if (!isImageType(stored.mime) || stored.mime !== asset.mime || stored.bytes !== asset.bytes) {
      throw new ApiError('invalid', 'An image in this letter does not match what was uploaded.');
    }
    total += stored.bytes;
  }
  if (total > LIMITS.letterBytes) throw new ApiError('too_large', 'This letter is too large to send.');

  const problem = findBodyProblem(snapshot.body, new Set(snapshot.assets.map((asset) => asset.hash)));
  if (problem) throw new ApiError('invalid', problem);
  const soundtrackProblem = findSoundtrackProblem((raw as { soundtrack?: unknown }).soundtrack);
  if (soundtrackProblem) throw new ApiError('invalid', soundtrackProblem);
  const themeProblem = findThemeProblem((raw as { theme?: unknown }).theme);
  if (themeProblem) throw new ApiError('invalid', themeProblem);
  const openingProblem = findOpeningProblem((raw as { opening?: unknown }).opening);
  if (openingProblem) throw new ApiError('invalid', openingProblem);
  return { snapshot, serialized };
}

/** Validates an encrypted passcode-letter payload and its uploaded cipher-blobs. */
function validateEncryptedFinalize(
  body: Record<string, unknown>,
  meta: LetterMeta,
): { serialized: string; referenced: string[]; preview: LetterPreview & { sentAt: number } } {
  if (!isEncryptedSnapshot(body.encryptedSnapshot)) {
    throw new ApiError('invalid', 'Passcode letters must send an encrypted snapshot.');
  }
  const serialized = JSON.stringify(body.encryptedSnapshot);
  const snapshotBytes = new TextEncoder().encode(serialized).byteLength;
  if (snapshotBytes > ENCRYPTED_SNAPSHOT_BYTES) {
    throw new ApiError('too_large', 'This letter is too long to send.');
  }

  const rawAssets = body.encryptedAssets;
  if (!Array.isArray(rawAssets)) {
    throw new ApiError('invalid', 'Encrypted letters must list their encrypted assets.');
  }
  if (rawAssets.length > LIMITS.imagesPerLetter) {
    throw new ApiError('too_large', `A letter can hold at most ${LIMITS.imagesPerLetter} images.`);
  }

  const seen = new Set<string>();
  const referenced: string[] = [];
  let totalAssets = 0;
  for (const item of rawAssets) {
    if (!isAssetHash(item) || seen.has(item)) {
      throw new ApiError('invalid', 'The letter lists an image more than once or in an unreadable form.');
    }
    const stored = meta.assets[item];
    if (!stored) throw new ApiError('invalid', 'An image in this letter was not uploaded.');
    if (stored.mime !== ENCRYPTED_ASSET_MIME) {
      throw new ApiError('invalid', 'Passcode letter images must be uploaded encrypted.');
    }
    seen.add(item);
    referenced.push(item);
    totalAssets += stored.bytes;
  }

  // Account for base64url overhead on the encrypted JSON + 29-byte AES-GCM envelope per asset.
  const maxTotal =
    LIMITS.letterBytes + LIMITS.imagesPerLetter * ENCRYPTED_ASSET_OVERHEAD + Math.ceil(SNAPSHOT_JSON_BYTES * 0.4) + 16 * 1024;
  if (snapshotBytes + totalAssets > maxTotal) {
    throw new ApiError('too_large', 'This letter is too large to send.');
  }

  const preview = parsePreview(body.preview);
  return { serialized, referenced, preview };
}

async function finalizeLetter(request: Request, id: string, env: Env): Promise<Response> {
  const meta = await authorize(request, env, id);
  const body = await readJson(request, FINALIZE_JSON_BYTES);
  const visibility = parseVisibility(body.visibility);
  const passcode = parsePasscode(body.passcode);
  const encryption = parseEncryption(body.encryption);
  const time = now(env);

  let serialized: string;
  let referenced: string[];
  let preview: LetterPreview;
  let tightening = false;

  if (visibility === 'passcode') {
    const validated = validateEncryptedFinalize(body, meta);
    serialized = validated.serialized;
    referenced = validated.referenced;
    preview = validated.preview;

    const nextEncryption = encryption ?? meta.encryption;
    if (!nextEncryption) {
      throw new ApiError('invalid', 'Passcode letters must include encryption parameters.');
    }

    const encryptionChanged =
      !meta.encryption ||
      meta.encryption.salt !== nextEncryption.salt ||
      meta.encryption.iterations !== nextEncryption.iterations;

    if (passcode !== undefined) {
      meta.passcode = await hashPasscode(passcode);
      meta.encryption = nextEncryption;
      meta.passcodeVersion += 1;
      meta.failures = { count: 0, windowStart: 0 };
      await env.rateLimiter?.resetPasscodeAttempts(id);
    } else if (!meta.passcode || encryptionChanged) {
      throw new ApiError('invalid', 'A passcode is required.');
    }

    tightening = meta.finalizedAt !== null && meta.visibility === 'link';
  } else {
    const validated = validateSnapshot(body.snapshot, meta);
    serialized = validated.serialized;
    referenced = validated.snapshot.assets.map((asset) => asset.hash);
    preview = {
      from: validated.snapshot.from.slice(0, PREVIEW_FROM_MAX),
      theme: validated.snapshot.theme,
      sentAt: validated.snapshot.sentAt,
    };

    if (meta.passcode || meta.encryption) {
      // A passcode sent alongside `link` is ignored: link letters have none.
      meta.passcode = null;
      delete meta.encryption;
      meta.passcodeVersion += 1;
      meta.failures = { count: 0, windowStart: 0 };
      await env.rateLimiter?.resetPasscodeAttempts(id);
    }
  }

  meta.visibility = visibility;
  meta.referenced = referenced;
  meta.assets = Object.fromEntries(referenced.map((hash) => [hash, meta.assets[hash]]));
  meta.finalizedAt = time;
  meta.updatedAt = time;
  meta.preview = preview;

  // When switching an already-published link letter to passcode, lock meta.json first
  // so no reader can observe the updated snapshot before visibility flips to passcode.
  if (tightening) {
    await writeMeta(env.storage, id, meta);
    await env.storage.put(snapshotKey(id), serialized, 'application/json');
  } else {
    await env.storage.put(snapshotKey(id), serialized, 'application/json');
    await writeMeta(env.storage, id, meta);
  }

  await env.storage.delete(pendingKey(id));

  // Remove every stored image the new snapshot does not list, including any left by an earlier interrupted send.
  const keep = new Set(referenced.map((hash) => assetKey(id, hash)));
  for (const key of await env.storage.list(assetPrefix(id))) {
    if (!keep.has(key)) await env.storage.delete(key);
  }
  return ok();
}

async function removeLetter(request: Request, id: string, env: Env): Promise<Response> {
  await authorize(request, env, id);
  await deleteLetter(env.storage, id);
  await env.rateLimiter?.resetPasscodeAttempts(id);
  await env.openCounter?.deleteOpens(id).catch((error) => {
    console.error('Failed to delete open counter', error);
  });
  return ok();
}

/** Records one envelope open, failing open if Redis is temporarily unavailable. */
async function recordOpenSafely(request: Request, id: string, env: Env): Promise<void> {
  if (!env.openCounter) return;
  try {
    await env.openCounter.recordOpen(id, clientIpKey(request, env.tokenSecret), OPEN_DEBOUNCE_MS);
  } catch (error) {
    console.error('Failed to record letter open', error);
  }
}

async function recordLinkOpen(request: Request, id: string, env: Env): Promise<Response> {
  const meta = await loadPublished(env, id);
  if (meta.visibility === 'passcode') {
    throw new ApiError('forbidden', 'Open the letter with its passcode.');
  }
  await recordOpenSafely(request, id, env);
  return ok();
}

async function getLetterOpens(request: Request, id: string, env: Env): Promise<Response> {
  const meta = await authorize(request, env, id);
  if (meta.finalizedAt === null) throw new ApiError('not_found', 'This letter does not exist.');
  if (!env.openCounter) return json(200, { opens: null });
  const opens = await env.openCounter.getOpens(id);
  return json(200, { opens });
}

async function getOpensBatch(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request, BATCH_OPENS_JSON_BYTES);
  if (!Array.isArray(body.letters)) {
    throw new ApiError('invalid', 'Expected a list of letters.');
  }
  if (body.letters.length > MAX_BATCH_OPENS) {
    throw new ApiError('invalid', `At most ${MAX_BATCH_OPENS} letters can be queried at once.`);
  }

  const seen = new Set<string>();
  const entries: { id: string; editToken: string }[] = [];
  for (const item of body.letters) {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      throw new ApiError('invalid', 'Each entry must have an id and editToken.');
    }
    const { id, editToken } = item as Record<string, unknown>;
    if (
      typeof id !== 'string' ||
      !LETTER_ID_PATTERN.test(id) ||
      typeof editToken !== 'string' ||
      !EDIT_TOKEN_PATTERN.test(editToken)
    ) {
      throw new ApiError('invalid', 'Each entry must have a valid id and editToken.');
    }
    if (seen.has(id)) continue;
    seen.add(id);
    entries.push({ id, editToken });
  }

  if (!env.openCounter) return json(200, { opens: null });
  if (entries.length === 0) return json(200, { opens: {} });

  const authorizedIds: string[] = [];
  let cursor = 0;
  const workers = Array.from({ length: Math.min(BATCH_OPENS_CONCURRENCY, entries.length) }, async () => {
    while (cursor < entries.length) {
      const entry = entries[cursor];
      cursor += 1;
      const meta = await readMeta(env.storage, entry.id);
      if (meta && meta.finalizedAt !== null && safeEqual(sha256Hex(entry.editToken), meta.editTokenHash)) {
        authorizedIds.push(entry.id);
      }
    }
  });
  await Promise.all(workers);

  const opens = await env.openCounter.getOpensMany(authorizedIds);
  return json(200, { opens });
}

async function readSnapshot(env: Env, id: string): Promise<LetterSnapshot> {
  const object = await env.storage.get(snapshotKey(id));
  if (!object) throw new ApiError('not_found', 'This letter does not exist.');
  const snapshot = parseSnapshot(JSON.parse(new TextDecoder().decode(object.body)));
  if (!snapshot) throw new Error(`Letter ${id} has a malformed snapshot.`);
  return snapshot;
}

async function readEncryptedSnapshot(env: Env, id: string): Promise<EncryptedSnapshot> {
  const object = await env.storage.get(snapshotKey(id));
  if (!object) throw new ApiError('not_found', 'This letter does not exist.');
  const parsed: unknown = JSON.parse(new TextDecoder().decode(object.body));
  if (!isEncryptedSnapshot(parsed)) throw new Error(`Letter ${id} has a malformed encrypted snapshot.`);
  return parsed;
}

/** A letter readers may see: it exists and has been finalised at least once. */
async function loadPublished(env: Env, id: string): Promise<LetterMeta> {
  const meta = await loadMeta(env, id);
  if (meta.finalizedAt === null) throw new ApiError('not_found', 'This letter does not exist.');
  return meta;
}

async function getLetter(id: string, env: Env): Promise<Response> {
  const meta = await loadPublished(env, id);
  // The sender's name, theme and send date are shown before the passcode, so a sealed letter already looks like
  // itself and says when it was sent; nothing a reader could read of its content is included.
  if (meta.visibility === 'passcode') {
    if (meta.encryption) {
      return json(200, {
        locked: true,
        from: meta.preview?.from ?? '',
        theme: resolveThemeId(meta.preview?.theme) ?? 'plain',
        sentAt: meta.preview?.sentAt ?? meta.finalizedAt,
        encryption: meta.encryption,
      });
    }
    // Legacy plaintext passcode letter (published before E2EE).
    const snapshot = await readSnapshot(env, id);
    return json(200, { locked: true, from: snapshot.from, theme: snapshot.theme, sentAt: snapshot.sentAt });
  }
  const snapshot = await readSnapshot(env, id);
  return json(200, { locked: false, snapshot });
}

function lockoutDurationMs(strikes: number): number {
  const mult = strikes <= 0 ? 1 : strikes === 1 ? 4 : 24;
  return LOCKOUT_WINDOW_MS * mult;
}

/**
 * Reserves one passcode attempt atomically in `meta.json` using ETag
 * compare-and-swap (`putIfMatch`) *before* running `scrypt`, used when no
 * Redis RateLimiter is configured. Concurrent bursts cannot bypass MAX_FAILURES.
 */
async function reserveStorageAttempt(env: Env, id: string, time: number): Promise<LetterMeta> {
  for (let attempt = 0; attempt < LOCKOUT_CAS_RETRIES; attempt += 1) {
    const loaded = await readMetaWithEtag(env.storage, id);
    if (!loaded || loaded.meta.finalizedAt === null) {
      throw new ApiError('not_found', 'This letter does not exist.');
    }
    const { meta, etag } = loaded;
    if (meta.visibility === 'link' || !meta.passcode) return meta;

    const currentStrikes = meta.failures.strikes ?? 0;
    const windowMs = lockoutDurationMs(currentStrikes);
    const windowEnds = meta.failures.windowStart + windowMs;
    if (meta.failures.count >= MAX_FAILURES && time < windowEnds) {
      throw new ApiError('locked_out', 'Too many wrong passcodes. Try again later.', {
        retryAfterSeconds: Math.max(1, Math.ceil((windowEnds - time) / 1000)),
      });
    }

    const windowExpired = meta.failures.count === 0 || time >= windowEnds;
    if (windowExpired) {
      // Only escalate backoff if the previous window actually hit lockout.
      const nextStrikes = meta.failures.count >= MAX_FAILURES ? currentStrikes + 1 : 0;
      meta.failures = {
        count: 1,
        windowStart: time,
        ...(nextStrikes > 0 ? { strikes: nextStrikes } : {}),
      };
    } else {
      meta.failures = {
        count: meta.failures.count + 1,
        windowStart: meta.failures.windowStart,
        ...(currentStrikes > 0 ? { strikes: currentStrikes } : {}),
      };
    }

    if (!etag) {
      await writeMeta(env.storage, id, meta);
      return meta;
    }
    if (await writeMetaIfMatch(env.storage, id, meta, etag)) {
      return meta;
    }
  }
  // High write contention on the same letter: reject without running scrypt.
  throw new ApiError('locked_out', 'Too many passcode attempts at once. Try again in a moment.', {
    retryAfterSeconds: 60,
  });
}

/**
 * Checks a passcode with atomic lockout before running `scrypt`: backed by
 * Upstash Redis when configured, or by conditional ETag compare-and-swap on
 * `meta.json` otherwise. Both enforce exponential backoff on repeated lockouts.
 */
async function openLetter(request: Request, id: string, env: Env): Promise<Response> {
  if (env.rateLimiter) {
    const ipKey = clientIpKey(request, env.tokenSecret);
    if (ipKey) {
      const ipLimit = await env.rateLimiter.consume(
        `notes:open:${ipKey}`,
        IP_LIMITS.openPerWindow,
        IP_LIMITS.openWindowMs,
      );
      if (!ipLimit.allowed) {
        throw new ApiError('locked_out', 'Too many wrong passcodes. Try again later.', {
          retryAfterSeconds: ipLimit.retryAfterSeconds,
        });
      }
    }
  }

  const body = await readJson(request, SMALL_JSON_BYTES);
  const time = now(env);

  let meta: LetterMeta;
  if (env.rateLimiter) {
    meta = await loadPublished(env, id);
    if (meta.visibility === 'link' || !meta.passcode) {
      return json(200, { snapshot: await readSnapshot(env, id), accessToken: '' });
    }
    const reserved = await env.rateLimiter.reservePasscodeAttempt(id, MAX_FAILURES, LOCKOUT_WINDOW_MS);
    if (!reserved.allowed) {
      throw new ApiError('locked_out', 'Too many wrong passcodes. Try again later.', {
        retryAfterSeconds: reserved.retryAfterSeconds,
      });
    }
  } else {
    meta = await reserveStorageAttempt(env, id, time);
    if (meta.visibility === 'link' || !meta.passcode) {
      return json(200, { snapshot: await readSnapshot(env, id), accessToken: '' });
    }
  }

  const passcode = body.passcode;
  const correct =
    typeof passcode === 'string' &&
    passcode.length <= PASSCODE_MAX_LENGTH &&
    (await verifyPasscode(passcode, meta.passcode));

  if (!correct) {
    throw new ApiError('wrong_passcode', 'That passcode is not right.');
  }

  if (env.rateLimiter) {
    await env.rateLimiter.resetPasscodeAttempts(id);
  } else {
    // Re-read before clearing so we don't clobber a concurrent metadata update.
    const latest = await readMeta(env.storage, id);
    if (latest && (latest.failures.count > 0 || (latest.failures.strikes ?? 0) > 0)) {
      latest.failures = { count: 0, windowStart: 0 };
      await writeMeta(env.storage, id, latest);
    }
  }

  await recordOpenSafely(request, id, env);

  const accessToken = signAccessToken(env.tokenSecret, id, meta.passcodeVersion, time + ACCESS_TOKEN_TTL_MS);
  if (meta.encryption) {
    return json(200, { encryptedSnapshot: await readEncryptedSnapshot(env, id), accessToken });
  }
  return json(200, { snapshot: await readSnapshot(env, id), accessToken });
}

async function getAsset(request: Request, id: string, hash: string, env: Env): Promise<Response> {
  if (!isAssetHash(hash)) throw new ApiError('not_found', 'This image does not exist.');
  const meta = await loadPublished(env, id);
  const stored = meta.assets[hash];
  if (!stored || !meta.referenced.includes(hash)) throw new ApiError('not_found', 'This image does not exist.');

  const isPrivate = meta.visibility === 'passcode';
  if (isPrivate) {
    const match = /^Bearer (\S+)$/.exec(request.headers.get('Authorization') ?? '');
    if (!match || !verifyAccessToken(env.tokenSecret, match[1], id, meta.passcodeVersion, now(env))) {
      throw new ApiError('forbidden', 'Open the letter with its passcode to see this image.');
    }
  }

  const object = await env.storage.get(assetKey(id, hash));
  if (!object) throw new ApiError('not_found', 'This image does not exist.');
  return new Response(object.body, {
    status: 200,
    headers: {
      ...BASE_HEADERS,
      'Content-Type': stored.mime,
      'Content-Length': String(object.body.byteLength),
      'Cache-Control': `${isPrivate ? 'private' : 'public'}, max-age=31536000, immutable`,
      ...(isPrivate ? { Vary: 'Authorization' } : {}),
      // An uploaded file must never run as a page, even if opened directly.
      'Content-Security-Policy': "default-src 'none'",
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
}
