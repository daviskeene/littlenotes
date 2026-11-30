import {
  LIMITS,
  isAssetHash,
  parseSnapshot,
  type LetterSnapshot,
  type Visibility,
} from '../src/core/model.js';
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
import { isImageType, matchesSignature, mediaType } from './images.js';
import {
  assetKey,
  assetPrefix,
  deleteLetter,
  PREVIEW_FROM_MAX,
  readMeta,
  snapshotKey,
  writeMeta,
  type LetterMeta,
} from './letters.js';
import { findBodyProblem, findSoundtrackProblem, findThemeProblem } from './schema.js';
import type { Storage } from './storage.js';

/**
 * The letters API described at the top of `src/core/remote.ts`, as one
 * framework-free function over web-standard `Request` and `Response`, so the
 * same code runs as a Vercel function and inside the Vite dev server.
 */

export interface Env {
  storage: Storage;
  /** HMAC key for passcode-letter access tokens. */
  tokenSecret: string;
  /** Clock in epoch milliseconds; tests replace it. */
  now?: () => number;
}

/** Wrong passcodes allowed within one window before a letter refuses further attempts. */
export const MAX_FAILURES = 5;
export const LOCKOUT_WINDOW_MS = 15 * 60 * 1000;
/** How long an access token from a correct passcode keeps a letter's images loadable. */
export const ACCESS_TOKEN_TTL_MS = 6 * 60 * 60 * 1000;
/** Largest snapshot accepted, measured as its JSON. */
export const SNAPSHOT_JSON_BYTES = 512 * 1024;
/** Request bodies are capped before parsing: small for create and open, room for a full snapshot on finalise. */
const SMALL_JSON_BYTES = 4 * 1024;
const FINALIZE_JSON_BYTES = 1024 * 1024;
const PASSCODE_MAX_LENGTH = 256;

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

  if (rest.length === 3 && rest[1] === 'assets') {
    const hash = rest[2];
    if (method === 'GET') return getAsset(url, id, hash, env);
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

/** The passcode from a body: undefined when absent, otherwise a string of acceptable length. */
function parsePasscode(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw new ApiError('invalid', 'The passcode must be text.');
  if (value.length < LIMITS.passcodeMinLength) {
    throw new ApiError('invalid', `A passcode needs at least ${LIMITS.passcodeMinLength} characters.`);
  }
  if (value.length > PASSCODE_MAX_LENGTH) throw new ApiError('invalid', 'That passcode is too long.');
  return value;
}

async function createLetter(request: Request, env: Env): Promise<Response> {
  const body = await readJson(request, SMALL_JSON_BYTES);
  const visibility = parseVisibility(body.visibility);
  const passcode = parsePasscode(body.passcode);
  if (visibility === 'passcode' && passcode === undefined) throw new ApiError('invalid', 'A passcode is required.');

  const id = newLetterId();
  const editToken = newEditToken();
  const time = now(env);
  const meta: LetterMeta = {
    version: 1,
    visibility,
    passcode: visibility === 'passcode' && passcode !== undefined ? await hashPasscode(passcode) : null,
    passcodeVersion: 1,
    editTokenHash: sha256Hex(editToken),
    createdAt: time,
    updatedAt: time,
    finalizedAt: null,
    assets: {},
    referenced: [],
    failures: { count: 0, windowStart: 0 },
  };
  await writeMeta(env.storage, id, meta);
  return json(201, { id, editToken });
}

async function uploadAsset(request: Request, id: string, hash: string, env: Env): Promise<Response> {
  if (!isAssetHash(hash)) throw new ApiError('invalid', 'An asset hash is 64 lowercase hex characters.');
  const meta = await authorize(request, env, id);
  // Content-addressed: the same hash is the same bytes, so a repeat upload changes nothing.
  if (meta.assets[hash]) return ok();

  const type = mediaType(request.headers.get('Content-Type'));
  if (!isImageType(type)) throw new ApiError('invalid', 'Only WebP, JPEG, PNG, GIF and AVIF images can be uploaded.');

  const pending = Object.entries(meta.assets).filter(([key]) => !meta.referenced.includes(key));
  if (pending.length >= LIMITS.imagesPerLetter) {
    throw new ApiError('too_large', `A letter can hold at most ${LIMITS.imagesPerLetter} images.`);
  }

  const bytes = await readBody(request, LIMITS.imageBytes);
  if (bytes.byteLength === 0) throw new ApiError('invalid', 'The image is empty.');
  if (!matchesSignature(type, bytes)) throw new ApiError('invalid', 'The file is not the kind of image it claims to be.');
  if (sha256Hex(bytes) !== hash) throw new ApiError('invalid', 'The image does not match its hash.');

  const pendingBytes = pending.reduce((sum, [, asset]) => sum + asset.bytes, 0);
  if (pendingBytes + bytes.byteLength > LIMITS.letterBytes) {
    throw new ApiError('too_large', 'This letter is too large to send.');
  }

  await env.storage.put(assetKey(id, hash), bytes, type);
  // Re-read so an upload that finished meanwhile is not dropped from the list.
  const latest = await readMeta(env.storage, id);
  if (!latest) {
    await env.storage.delete(assetKey(id, hash));
    throw new ApiError('not_found', 'This letter does not exist.');
  }
  latest.assets[hash] = { mime: type, bytes: bytes.byteLength };
  latest.updatedAt = now(env);
  await writeMeta(env.storage, id, latest);
  return ok();
}

/**
 * Validates a snapshot for publishing. Readers render whatever is stored, so
 * beyond `parseSnapshot`'s shape check every node, mark and attribute is
 * checked against the editor schema, every asset must have been uploaded
 * with the type and size the snapshot claims, and the limits are enforced.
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
    if (stored.mime !== asset.mime || stored.bytes !== asset.bytes) {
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
  return { snapshot, serialized };
}

async function finalizeLetter(request: Request, id: string, env: Env): Promise<Response> {
  const meta = await authorize(request, env, id);
  const body = await readJson(request, FINALIZE_JSON_BYTES);
  const visibility = parseVisibility(body.visibility);
  const passcode = parsePasscode(body.passcode);
  const { snapshot, serialized } = validateSnapshot(body.snapshot, meta);

  if (visibility === 'passcode') {
    if (passcode !== undefined) {
      meta.passcode = await hashPasscode(passcode);
      meta.passcodeVersion += 1;
      meta.failures = { count: 0, windowStart: 0 };
    } else if (!meta.passcode) {
      throw new ApiError('invalid', 'A passcode is required.');
    }
  } else if (meta.passcode) {
    // A passcode sent alongside `link` is ignored: link letters have none.
    meta.passcode = null;
    meta.passcodeVersion += 1;
    meta.failures = { count: 0, windowStart: 0 };
  }

  const referenced = snapshot.assets.map((asset) => asset.hash);
  const time = now(env);
  meta.visibility = visibility;
  meta.referenced = referenced;
  meta.assets = Object.fromEntries(referenced.map((hash) => [hash, meta.assets[hash]]));
  meta.finalizedAt = time;
  meta.updatedAt = time;
  meta.preview = { from: snapshot.from.slice(0, PREVIEW_FROM_MAX), theme: snapshot.theme };

  await env.storage.put(snapshotKey(id), serialized, 'application/json');
  await writeMeta(env.storage, id, meta);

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
  return ok();
}

async function readSnapshot(env: Env, id: string): Promise<LetterSnapshot> {
  const object = await env.storage.get(snapshotKey(id));
  if (!object) throw new ApiError('not_found', 'This letter does not exist.');
  const snapshot = parseSnapshot(JSON.parse(new TextDecoder().decode(object.body)));
  if (!snapshot) throw new Error(`Letter ${id} has a malformed snapshot.`);
  return snapshot;
}

/** A letter readers may see: it exists and has been finalised at least once. */
async function loadPublished(env: Env, id: string): Promise<LetterMeta> {
  const meta = await loadMeta(env, id);
  if (meta.finalizedAt === null) throw new ApiError('not_found', 'This letter does not exist.');
  return meta;
}

async function getLetter(id: string, env: Env): Promise<Response> {
  const meta = await loadPublished(env, id);
  const snapshot = await readSnapshot(env, id);
  // The sender's name, theme and send date are shown before the passcode, so a sealed letter already looks like
  // itself and says when it was sent; nothing a reader could read of its content is included.
  if (meta.visibility === 'passcode') {
    return json(200, { locked: true, from: snapshot.from, theme: snapshot.theme, sentAt: snapshot.sentAt });
  }
  return json(200, { locked: false, snapshot });
}

/**
 * Checks a passcode, with a lockout of MAX_FAILURES wrong attempts per
 * LOCKOUT_WINDOW_MS counted in `meta.json`. Concurrent attempts read and
 * write that file without a lock, so a burst of parallel guesses can each see
 * the same count and slip a few extra tries past the limit. That is
 * acceptable here: each guess still costs a full scrypt, the window bounds
 * the total, and passcodes are not the only secret (the 128-bit id is too).
 */
async function openLetter(request: Request, id: string, env: Env): Promise<Response> {
  const body = await readJson(request, SMALL_JSON_BYTES);
  const meta = await loadPublished(env, id);
  const time = now(env);

  if (meta.visibility === 'link' || !meta.passcode) {
    // Nothing to unlock; the letter is readable as it is and its images need no token.
    return json(200, { snapshot: await readSnapshot(env, id), accessToken: '' });
  }

  const windowEnds = meta.failures.windowStart + LOCKOUT_WINDOW_MS;
  if (meta.failures.count >= MAX_FAILURES && time < windowEnds) {
    throw new ApiError('locked_out', 'Too many wrong passcodes. Try again later.', {
      retryAfterSeconds: Math.max(1, Math.ceil((windowEnds - time) / 1000)),
    });
  }

  const passcode = body.passcode;
  const correct =
    typeof passcode === 'string' &&
    passcode.length <= PASSCODE_MAX_LENGTH &&
    (await verifyPasscode(passcode, meta.passcode));

  if (!correct) {
    meta.failures =
      time >= windowEnds || meta.failures.count === 0
        ? { count: 1, windowStart: time }
        : { count: meta.failures.count + 1, windowStart: meta.failures.windowStart };
    await writeMeta(env.storage, id, meta);
    throw new ApiError('wrong_passcode', 'That passcode is not right.');
  }

  if (meta.failures.count > 0) {
    meta.failures = { count: 0, windowStart: 0 };
    await writeMeta(env.storage, id, meta);
  }
  const accessToken = signAccessToken(env.tokenSecret, id, meta.passcodeVersion, time + ACCESS_TOKEN_TTL_MS);
  return json(200, { snapshot: await readSnapshot(env, id), accessToken });
}

async function getAsset(url: URL, id: string, hash: string, env: Env): Promise<Response> {
  if (!isAssetHash(hash)) throw new ApiError('not_found', 'This image does not exist.');
  const meta = await loadPublished(env, id);
  const stored = meta.assets[hash];
  if (!stored || !meta.referenced.includes(hash)) throw new ApiError('not_found', 'This image does not exist.');

  const isPrivate = meta.visibility === 'passcode';
  if (isPrivate) {
    const token = url.searchParams.get('t') ?? '';
    if (!verifyAccessToken(env.tokenSecret, token, id, meta.passcodeVersion, now(env))) {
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
      // An uploaded file must never run as a page, even if opened directly.
      'Content-Security-Policy': "default-src 'none'",
      'Cross-Origin-Resource-Policy': 'same-origin',
    },
  });
}
