import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  E2EE_VERSION,
  KDF_MIN_ITERATIONS,
  decryptAssetBytes,
  decryptLetterPayload,
  derivePasscodeKeys,
  encryptAssetBytes,
  encryptLetterPayload,
  newEncryptionSalt,
  type EncryptedSnapshot,
  type EncryptionParams,
} from '../src/core/e2ee.js';
import { LIMITS, type LetterSnapshot } from '../src/core/model.js';
import { OPENING_IDS } from '../src/read/openingIds.js';
import { hashPasscode, sha256Hex } from './crypto.js';
import {
  ACCESS_TOKEN_TTL_MS,
  LOCKOUT_WINDOW_MS,
  MAX_BATCH_OPENS,
  MAX_FAILURES,
  handleRequest,
} from './handler.js';
import { ENCRYPTED_ASSET_MIME, assetKey, metaKey, snapshotKey, writeMeta } from './letters.js';
import { MemoryOpenCounter, OPEN_DEBOUNCE_MS, type OpenCounter } from './opens.js';
import { MemoryRateLimiter } from './rate-limit.js';
import { assetFor, makeEnv, pngBytes, sha256, snapshotWith, type TestEnv } from './test-helpers.js';
import { restorePath } from './vercel.js';

let env: TestEnv;

beforeEach(async () => {
  env = await makeEnv();
});

afterEach(async () => {
  await env.cleanup();
});

interface Call {
  json?: unknown;
  raw?: Uint8Array<ArrayBuffer> | string;
  token?: string;
  contentType?: string;
  headers?: Record<string, string>;
}

async function call(method: string, path: string, options: Call = {}): Promise<Response> {
  const headers: Record<string, string> = { ...options.headers };
  let body: BodyInit | undefined;
  if (options.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(options.json);
  } else if (options.raw !== undefined) {
    body = options.raw;
  }
  if (options.contentType) headers['Content-Type'] = options.contentType;
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  return handleRequest(new Request(`http://notes.test${path}`, { method, headers, body }), env);
}

async function errorCode(response: Response): Promise<string> {
  const body = (await response.json()) as { error: { code: string } };
  return body.error.code;
}

function testEncryption(): EncryptionParams {
  return { version: E2EE_VERSION, salt: newEncryptionSalt(), iterations: KDF_MIN_ITERATIONS };
}

async function create(
  visibility: 'link' | 'passcode' = 'link',
  passcode?: string,
  encryption?: EncryptionParams,
  turnstileToken?: string,
) {
  const response = await call('POST', '/api/letters', {
    json: { visibility, passcode, encryption, ...(turnstileToken ? { turnstileToken } : {}) },
  });
  expect(response.status).toBe(201);
  return (await response.json()) as { id: string; editToken: string };
}

function upload(id: string, token: string, bytes: Uint8Array<ArrayBuffer>, mime = 'image/png', hash = sha256(bytes)) {
  return call('PUT', `/api/letters/${id}/assets/${hash}`, { raw: bytes, token, contentType: mime });
}

function finalize(id: string, token: string, snapshot: unknown, visibility = 'link', passcode?: string) {
  return call('PUT', `/api/letters/${id}`, { json: { snapshot, visibility, passcode }, token });
}

function open(id: string, passcode: string) {
  return call('POST', `/api/letters/${id}/open`, { json: { passcode } });
}

describe('link letters', () => {
  it('runs the whole send and read flow', async () => {
    const { id, editToken } = await create('link');
    expect(id).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(editToken).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const image = pngBytes();
    const asset = assetFor(image);
    expect((await upload(id, editToken, image)).status).toBe(200);
    const snapshot = snapshotWith([asset]);
    const done = await finalize(id, editToken, snapshot);
    expect(done.status).toBe(200);
    expect(await done.json()).toEqual({ ok: true });

    const read = await call('GET', `/api/letters/${id}`);
    expect(read.status).toBe(200);
    expect(read.headers.get('Cache-Control')).toBe('no-store');
    expect(read.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(read.headers.get('X-Robots-Tag')).toBe('noindex');
    expect(await read.json()).toEqual({ locked: false, snapshot });

    const img = await call('GET', `/api/letters/${id}/assets/${asset.hash}`);
    expect(img.status).toBe(200);
    expect(img.headers.get('Content-Type')).toBe('image/png');
    expect(img.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(img.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(img.headers.get('Content-Security-Policy')).toBe("default-src 'none'");
    expect(new Uint8Array(await img.arrayBuffer())).toEqual(image);

    expect((await call('DELETE', `/api/letters/${id}`, { token: editToken })).status).toBe(200);
    expect(await errorCode(await call('GET', `/api/letters/${id}`))).toBe('not_found');
    expect(await env.storage.list(`letters/${id}/`)).toEqual([]);
  });

  it('treats a repeat upload of the same hash as a no-op', async () => {
    const { id, editToken } = await create();
    const image = pngBytes();
    expect((await upload(id, editToken, image)).status).toBe(200);
    expect((await upload(id, editToken, image)).status).toBe(200);
    // Even a body that would fail validation is ignored once the hash is stored.
    expect((await upload(id, editToken, new Uint8Array(0), 'image/png', sha256(image))).status).toBe(200);
  });

  it('answers open on a link letter with the snapshot and no token', async () => {
    const { id, editToken } = await create();
    await finalize(id, editToken, snapshotWith());
    const response = await open(id, 'anything');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ accessToken: '' });
  });
});

describe('passcode letters (E2EE)', () => {
  async function sentPasscodeLetter(passcode = 'open sesame') {
    const encryption = testEncryption();
    const { authKey, encKey } = await derivePasscodeKeys(passcode, encryption);
    const { id, editToken } = await create('passcode', authKey, encryption);

    const image = pngBytes();
    const asset = assetFor(image);
    const cipherBytes = await encryptAssetBytes(encKey, id, asset.hash, image);
    const cipherHash = sha256(cipherBytes);
    expect((await upload(id, editToken, cipherBytes, ENCRYPTED_ASSET_MIME, cipherHash)).status).toBe(200);

    const snapshot = snapshotWith([asset]);
    const encryptedSnapshot = await encryptLetterPayload(encKey, id, {
      snapshot,
      assetMap: { [asset.hash]: cipherHash },
    });
    const done = await call('PUT', `/api/letters/${id}`, {
      token: editToken,
      json: {
        visibility: 'passcode',
        encryption,
        encryptedSnapshot,
        encryptedAssets: [cipherHash],
        preview: { from: snapshot.from, theme: snapshot.theme, sentAt: snapshot.sentAt },
      },
    });
    expect(done.status).toBe(200);
    return { id, editToken, asset, image, cipherHash, cipherBytes, snapshot, encryption, authKey, encKey };
  }

  it('stores only ciphertext in storage, shows sealed metadata, and decrypts via Bearer header', async () => {
    const { id, asset, image, cipherHash, snapshot, encryption, authKey, encKey } = await sentPasscodeLetter();

    // Server storage holds no plaintext note text or plaintext PNG signature.
    const storedSnap = new TextDecoder().decode((await env.storage.get(snapshotKey(id)))!.body);
    expect(storedSnap).not.toContain('Dear friend');
    expect(storedSnap).not.toContain('Hello');
    const storedAsset = (await env.storage.get(assetKey(id, cipherHash)))!.body;
    expect(storedAsset.subarray(0, 8)).not.toEqual(image.subarray(0, 8));

    const locked = await call('GET', `/api/letters/${id}`);
    const lockedBody = await locked.json();
    expect(lockedBody).toEqual({
      locked: true,
      from: 'Ana',
      theme: 'plain',
      sentAt: snapshot.sentAt,
      encryption,
    });
    expect(JSON.stringify(lockedBody)).not.toContain('Dear friend');

    expect(await errorCode(await call('GET', `/api/letters/${id}/assets/${cipherHash}`))).toBe('forbidden');

    const opened = await open(id, authKey);
    expect(opened.status).toBe(200);
    const { encryptedSnapshot, accessToken } = (await opened.json()) as {
      encryptedSnapshot: EncryptedSnapshot;
      accessToken: string;
    };
    const decrypted = await decryptLetterPayload(encKey, id, encryptedSnapshot);
    expect(decrypted).toEqual({ snapshot, assetMap: { [asset.hash]: cipherHash } });

    // Query-string `?t=` is rejected; only `Authorization: Bearer` grants asset access.
    expect(
      (await call('GET', `/api/letters/${id}/assets/${cipherHash}?t=${encodeURIComponent(accessToken)}`)).status,
    ).toBe(403);

    const img = await call('GET', `/api/letters/${id}/assets/${cipherHash}`, { token: accessToken });
    expect(img.status).toBe(200);
    expect(img.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');
    expect(img.headers.get('Vary')).toBe('Authorization');
    const plainImg = await decryptAssetBytes(encKey, id, asset.hash, new Uint8Array(await img.arrayBuffer()));
    expect(plainImg).toEqual(image);

    const forged = `${accessToken.slice(0, -1)}${accessToken.endsWith('A') ? 'B' : 'A'}`;
    expect((await call('GET', `/api/letters/${id}/assets/${cipherHash}`, { token: forged })).status).toBe(403);
  });

  it('continues to read legacy plaintext passcode letters published before E2EE', async () => {
    const id = 'L'.repeat(22);
    const image = pngBytes();
    const asset = assetFor(image);
    const snapshot = snapshotWith([asset]);
    await env.storage.put(assetKey(id, asset.hash), image, 'image/png');
    await env.storage.put(snapshotKey(id), JSON.stringify(snapshot), 'application/json');
    await writeMeta(env.storage, id, {
      version: 1,
      visibility: 'passcode',
      passcode: await hashPasscode('legacy-secret'),
      passcodeVersion: 1,
      editTokenHash: sha256Hex('e'.repeat(43)),
      createdAt: env.clock.now,
      updatedAt: env.clock.now,
      finalizedAt: env.clock.now,
      assets: { [asset.hash]: { mime: 'image/png', bytes: image.byteLength } },
      referenced: [asset.hash],
      failures: { count: 0, windowStart: 0 },
      preview: { from: snapshot.from, theme: snapshot.theme },
    });

    const locked = await call('GET', `/api/letters/${id}`);
    expect(await locked.json()).toEqual({ locked: true, from: 'Ana', theme: 'plain', sentAt: snapshot.sentAt });

    const opened = await open(id, 'legacy-secret');
    expect(opened.status).toBe(200);
    const { snapshot: received, accessToken } = (await opened.json()) as {
      snapshot: LetterSnapshot;
      accessToken: string;
    };
    expect(received).toEqual(snapshot);

    const img = await call('GET', `/api/letters/${id}/assets/${asset.hash}`, { token: accessToken });
    expect(img.status).toBe(200);
    expect(new Uint8Array(await img.arrayBuffer())).toEqual(image);
  });

  it('rejects a wrong passcode', async () => {
    const { id } = await sentPasscodeLetter();
    const response = await open(id, 'not it');
    expect(response.status).toBe(401);
    expect(await errorCode(response)).toBe('wrong_passcode');
  });

  it('locks out after five wrong passcodes and escalates lockout on repeated windows', async () => {
    const { id, authKey } = await sentPasscodeLetter();
    for (let i = 0; i < MAX_FAILURES; i += 1) {
      expect(await errorCode(await open(id, `wrong ${i}`))).toBe('wrong_passcode');
      env.clock.now += 1000;
    }
    const locked = await open(id, authKey);
    expect(locked.status).toBe(429);
    const body = (await locked.json()) as { error: { code: string; retryAfterSeconds: number } };
    expect(body.error.code).toBe('locked_out');
    const expected = Math.ceil((LOCKOUT_WINDOW_MS - MAX_FAILURES * 1000) / 1000);
    expect(body.error.retryAfterSeconds).toBe(expected);
    expect(locked.headers.get('Retry-After')).toBe(String(expected));

    // After first 15m window expires, a second failed window backs off 4x (60 min).
    env.clock.now += expected * 1000;
    for (let i = 0; i < MAX_FAILURES; i += 1) {
      expect(await errorCode(await open(id, `wrong2 ${i}`))).toBe('wrong_passcode');
    }
    const secondLocked = await open(id, authKey);
    expect(secondLocked.status).toBe(429);
    const secondBody = (await secondLocked.json()) as { error: { retryAfterSeconds: number } };
    expect(secondBody.error.retryAfterSeconds).toBe((LOCKOUT_WINDOW_MS * 4) / 1000);

    env.clock.now += LOCKOUT_WINDOW_MS * 4;
    expect((await open(id, authKey)).status).toBe(200);
  });

  it('prevents concurrent guess bursts from slipping past MAX_FAILURES', async () => {
    const { id } = await sentPasscodeLetter();
    const burst = await Promise.all(Array.from({ length: 12 }, (_, i) => open(id, `guess-${i}`)));
    const wrong = burst.filter((r) => r.status === 401);
    const locked = burst.filter((r) => r.status === 429);
    expect(wrong.length).toBeLessThanOrEqual(MAX_FAILURES);
    expect(locked.length).toBeGreaterThanOrEqual(12 - MAX_FAILURES);
  });

  it('resets the failure count after a correct passcode', async () => {
    const { id, authKey } = await sentPasscodeLetter();
    for (let i = 0; i < MAX_FAILURES - 1; i += 1) await open(id, 'wrong');
    expect((await open(id, authKey)).status).toBe(200);
    for (let i = 0; i < MAX_FAILURES - 1; i += 1) {
      expect(await errorCode(await open(id, 'wrong'))).toBe('wrong_passcode');
    }
    expect((await open(id, authKey)).status).toBe(200);
  });

  it('starts a new window once the old one has passed', async () => {
    const { id, authKey } = await sentPasscodeLetter();
    for (let i = 0; i < MAX_FAILURES - 1; i += 1) await open(id, 'wrong');
    env.clock.now += LOCKOUT_WINDOW_MS;
    for (let i = 0; i < MAX_FAILURES - 1; i += 1) {
      expect(await errorCode(await open(id, 'wrong'))).toBe('wrong_passcode');
    }
    expect((await open(id, authKey)).status).toBe(200);
  });

  it('expires access tokens', async () => {
    const { id, cipherHash, authKey } = await sentPasscodeLetter();
    const { accessToken } = (await (await open(id, authKey)).json()) as { accessToken: string };
    const path = `/api/letters/${id}/assets/${cipherHash}`;
    env.clock.now += ACCESS_TOKEN_TTL_MS - 1;
    expect((await call('GET', path, { token: accessToken })).status).toBe(200);
    env.clock.now += 1;
    expect(await errorCode(await call('GET', path, { token: accessToken }))).toBe('forbidden');
  });

  it('keeps the passcode when an update omits it and replaces it when one is given', async () => {
    const { id, editToken, cipherHash, snapshot, encryption, authKey, encKey } = await sentPasscodeLetter();
    const { accessToken } = (await (await open(id, authKey)).json()) as { accessToken: string };
    const path = `/api/letters/${id}/assets/${cipherHash}`;

    const encryptedSame = await encryptLetterPayload(encKey, id, {
      snapshot,
      assetMap: { [snapshot.assets[0].hash]: cipherHash },
    });
    expect(
      (
        await call('PUT', `/api/letters/${id}`, {
          token: editToken,
          json: {
            visibility: 'passcode',
            encryption,
            encryptedSnapshot: encryptedSame,
            encryptedAssets: [cipherHash],
            preview: { from: snapshot.from, theme: snapshot.theme, sentAt: snapshot.sentAt },
          },
        })
      ).status,
    ).toBe(200);
    expect((await open(id, authKey)).status).toBe(200);
    expect((await call('GET', path, { token: accessToken })).status).toBe(200);

    const newEnc = testEncryption();
    const nextKeys = await derivePasscodeKeys('new secret', newEnc);
    const encryptedNext = await encryptLetterPayload(nextKeys.encKey, id, {
      snapshot: { ...snapshot, assets: [] },
      assetMap: {},
    });
    expect(
      (
        await call('PUT', `/api/letters/${id}`, {
          token: editToken,
          json: {
            visibility: 'passcode',
            passcode: nextKeys.authKey,
            encryption: newEnc,
            encryptedSnapshot: encryptedNext,
            encryptedAssets: [],
            preview: { from: snapshot.from, theme: snapshot.theme, sentAt: snapshot.sentAt },
          },
        })
      ).status,
    ).toBe(200);
    expect(await errorCode(await open(id, authKey))).toBe('wrong_passcode');
    expect((await open(id, nextKeys.authKey)).status).toBe(200);
    // Tokens issued under the old passcode no longer load images.
    expect(await errorCode(await call('GET', path, { token: accessToken }))).toBe('not_found');
  });

  it('clears the passcode and encryption when switched to link', async () => {
    const { id, editToken, image, asset, snapshot } = await sentPasscodeLetter();
    // Re-upload plaintext image when switching to link.
    expect((await upload(id, editToken, image, 'image/png', asset.hash)).status).toBe(200);
    expect((await finalize(id, editToken, snapshot, 'link')).status).toBe(200);
    expect(await (await call('GET', `/api/letters/${id}`)).json()).toEqual({ locked: false, snapshot });
    const meta = JSON.parse(new TextDecoder().decode((await env.storage.get(metaKey(id)))!.body));
    expect(meta.passcode).toBeNull();
    expect(meta.encryption).toBeUndefined();
  });

  it('requires encryption parameters and a minimum-length passcode', async () => {
    const enc = testEncryption();
    const short = await call('POST', '/api/letters', { json: { visibility: 'passcode', passcode: 'abc', encryption: enc } });
    expect(await errorCode(short)).toBe('invalid');
    const missing = await call('POST', '/api/letters', { json: { visibility: 'passcode', encryption: enc } });
    expect(await errorCode(missing)).toBe('invalid');
    const noEnc = await call('POST', '/api/letters', { json: { visibility: 'passcode', passcode: 'abcd' } });
    expect(await errorCode(noEnc)).toBe('invalid');
    expect(LIMITS.passcodeMinLength).toBe(4);
    expect(
      (await call('POST', '/api/letters', { json: { visibility: 'passcode', passcode: 'abcd', encryption: enc } }))
        .status,
    ).toBe(201);
  });

  it('clears abandoned pending blobs on X-Reset-Pending so retried E2EE updates never wedge the quota', async () => {
    const { id, editToken, cipherHash: publishedHash, encKey, asset, image } = await sentPasscodeLetter();

    // Simulate a failed update that uploaded LIMITS.imagesPerLetter fresh ciphertexts without finalising.
    for (let i = 0; i < LIMITS.imagesPerLetter; i += 1) {
      const abandoned = await encryptAssetBytes(encKey, id, asset.hash, image);
      expect((await upload(id, editToken, abandoned, ENCRYPTED_ASSET_MIME, sha256(abandoned))).status).toBe(200);
    }

    // Without X-Reset-Pending, the next upload hits the pending quota.
    const extra = await encryptAssetBytes(encKey, id, asset.hash, image);
    expect(await errorCode(await upload(id, editToken, extra, ENCRYPTED_ASSET_MIME, sha256(extra)))).toBe('too_large');

    // Retrying with X-Reset-Pending: 1 on the first upload evicts abandoned pending blobs while keeping the live image.
    const retryRes = await call('PUT', `/api/letters/${id}/assets/${sha256(extra)}`, {
      raw: extra,
      token: editToken,
      contentType: ENCRYPTED_ASSET_MIME,
      headers: { 'X-Reset-Pending': '1' },
    });
    expect(retryRes.status).toBe(200);
    expect(await env.storage.get(assetKey(id, publishedHash))).not.toBeNull();
    expect(await env.storage.get(assetKey(id, sha256(extra)))).not.toBeNull();
    const keys = await env.storage.list(`letters/${id}/assets/`);
    expect(keys.sort()).toEqual([assetKey(id, publishedHash), assetKey(id, sha256(extra))].sort());
  });

  it('never stores the passcode or edit token in the clear', async () => {
    const enc = testEncryption();
    const { id, editToken } = await create('passcode', 'open sesame', enc);
    const raw = new TextDecoder().decode((await env.storage.get(metaKey(id)))!.body);
    expect(raw).not.toContain('open sesame');
    expect(raw).not.toContain(editToken);
  });
});

describe('rate limiting and Turnstile', () => {
  it('enforces Turnstile on POST /api/letters when configured', async () => {
    env.turnstile = { verify: async (token) => token === 'valid-token' };
    const missing = await call('POST', '/api/letters', { json: { visibility: 'link' } });
    expect(missing.status).toBe(403);
    expect(await errorCode(missing)).toBe('challenge_failed');

    const okRes = await call('POST', '/api/letters', {
      json: { visibility: 'link', turnstileToken: 'valid-token' },
    });
    expect(okRes.status).toBe(201);
  });

  it('rate limits POST /api/letters by IP and uses RateLimiter for atomic passcode lockout', async () => {
    env.rateLimiter = new MemoryRateLimiter(() => env.clock.now);
    const ip = { 'x-real-ip': '198.51.100.10' };
    for (let i = 0; i < 20; i += 1) {
      expect((await call('POST', '/api/letters', { json: { visibility: 'link' }, headers: ip })).status).toBe(201);
    }
    const limited = await call('POST', '/api/letters', { json: { visibility: 'link' }, headers: ip });
    expect(limited.status).toBe(429);
    expect(await errorCode(limited)).toBe('rate_limited');
    expect(limited.headers.get('Retry-After')).toBeTruthy();

    // Another IP is unaffected.
    const enc = testEncryption();
    const keys = await derivePasscodeKeys('pass-phrase', enc);
    const otherRes = await call('POST', '/api/letters', {
      json: { visibility: 'passcode', passcode: keys.authKey, encryption: enc },
      headers: { 'x-real-ip': '198.51.100.11' },
    });
    expect(otherRes.status).toBe(201);
    const { id, editToken } = (await otherRes.json()) as { id: string; editToken: string };
    const snap = snapshotWith();
    const encSnap = await encryptLetterPayload(keys.encKey, id, { snapshot: snap, assetMap: {} });
    expect(
      (
        await call('PUT', `/api/letters/${id}`, {
          token: editToken,
          json: {
            visibility: 'passcode',
            encryption: enc,
            encryptedSnapshot: encSnap,
            encryptedAssets: [],
            preview: { from: snap.from, theme: snap.theme, sentAt: snap.sentAt },
          },
        })
      ).status,
    ).toBe(200);

    for (let i = 0; i < MAX_FAILURES; i += 1) {
      expect(await errorCode(await open(id, `wrong-${i}`))).toBe('wrong_passcode');
    }
    const blocked = await open(id, keys.authKey);
    expect(blocked.status).toBe(429);
    expect(await errorCode(blocked)).toBe('locked_out');
  });
});

describe('errors', () => {
  it('returns not_found for unknown, malformed and unfinalised letters', async () => {
    expect(await errorCode(await call('GET', `/api/letters/${'A'.repeat(22)}`))).toBe('not_found');
    expect(await errorCode(await call('GET', '/api/letters/..%2F..%2Fetc'))).toBe('not_found');
    expect(await errorCode(await call('GET', '/api/letters/short'))).toBe('not_found');
    const { id } = await create();
    const response = await call('GET', `/api/letters/${id}`);
    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ error: { code: 'not_found', message: expect.any(String) } });
    expect(await errorCode(await open(id, 'abcd'))).toBe('not_found');
    expect(await errorCode(await call('GET', '/api/nothing'))).toBe('not_found');
    expect(await errorCode(await call('GET', `/api/letters/${id}/elsewhere`))).toBe('not_found');
  });

  it('forbids writes with a missing or wrong edit token', async () => {
    const { id, editToken } = await create();
    const other = await create();
    const image = pngBytes();
    for (const token of [undefined, other.editToken, 'x'.repeat(43)]) {
      expect(await errorCode(await upload(id, token as string, image))).toBe('forbidden');
      expect(await errorCode(await finalize(id, token as string, snapshotWith()))).toBe('forbidden');
      expect(await errorCode(await call('DELETE', `/api/letters/${id}`, { token }))).toBe('forbidden');
    }
    expect((await finalize(id, editToken, snapshotWith())).status).toBe(200);
  });

  it('rejects malformed create bodies', async () => {
    expect(await errorCode(await call('POST', '/api/letters', { json: { visibility: 'public' } }))).toBe('invalid');
    expect(await errorCode(await call('POST', '/api/letters', { raw: '{', contentType: 'application/json' }))).toBe('invalid');
    expect(await errorCode(await call('POST', '/api/letters', { raw: '[]', contentType: 'application/json' }))).toBe('invalid');
    // A body that does not declare JSON is refused, so a cross-site form cannot post one.
    expect(
      await errorCode(await call('POST', '/api/letters', { raw: '{"visibility":"link"}', contentType: 'text/plain' })),
    ).toBe('invalid');
    const huge = await call('POST', '/api/letters', { json: { visibility: 'link', pad: 'x'.repeat(10_000) } });
    expect(huge.status).toBe(413);
    expect(await errorCode(huge)).toBe('too_large');
  });

  it('refuses unsupported methods with 405', async () => {
    const response = await call('PATCH', '/api/letters');
    expect(response.status).toBe(405);
    expect(await errorCode(response)).toBe('invalid');
  });
});

describe('uploads', () => {
  it('rejects a body whose hash does not match the path', async () => {
    const { id, editToken } = await create();
    const response = await upload(id, editToken, pngBytes(), 'image/png', sha256(pngBytes(64, 2)));
    expect(response.status).toBe(400);
    expect(await errorCode(response)).toBe('invalid');
  });

  it('rejects bytes that do not match the declared image type', async () => {
    const { id, editToken } = await create();
    expect(await errorCode(await upload(id, editToken, pngBytes(), 'image/jpeg'))).toBe('invalid');
    const html = new TextEncoder().encode('<html><script>alert(1)</script></html>');
    expect(await errorCode(await upload(id, editToken, html, 'image/png'))).toBe('invalid');
  });

  it('accepts each supported image type by its signature', async () => {
    const { id, editToken } = await create();
    const ascii = (text: string) => [...text].map((c) => c.charCodeAt(0));
    const samples: Record<string, number[]> = {
      'image/jpeg': [0xff, 0xd8, 0xff, 0xe0],
      'image/gif': ascii('GIF89a'),
      'image/webp': [...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBP')],
      'image/avif': [0, 0, 0, 0x1c, ...ascii('ftypavif'), 0, 0, 0, 0, ...ascii('avifmif1')],
    };
    for (const [mime, head] of Object.entries(samples)) {
      const bytes = new Uint8Array(48);
      bytes.set(head);
      expect((await upload(id, editToken, bytes, mime)).status, mime).toBe(200);
    }
  });

  it('rejects non-image and unsupported content types', async () => {
    const { id, editToken } = await create();
    expect(await errorCode(await upload(id, editToken, pngBytes(), 'image/svg+xml'))).toBe('invalid');
    expect(await errorCode(await upload(id, editToken, pngBytes(), 'text/html'))).toBe('invalid');
    expect(await errorCode(await upload(id, editToken, pngBytes(), 'image/png', 'ABC'))).toBe('invalid');
  });

  it('enforces the per-image size from the bytes received, not the header', async () => {
    const { id, editToken } = await create();
    const big = pngBytes(LIMITS.imageBytes + 1);
    const response = await upload(id, editToken, big);
    expect(response.status).toBe(413);
    expect(await errorCode(response)).toBe('too_large');

    // A lying Content-Length does not get a larger body through.
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(big);
        controller.close();
      },
    });
    const lying = await handleRequest(
      new Request(`http://notes.test/api/letters/${id}/assets/${sha256(big)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'image/png', 'Content-Length': '10', Authorization: `Bearer ${editToken}` },
        body: stream,
        duplex: 'half',
      } as RequestInit),
      env,
    );
    expect(await errorCode(lying)).toBe('too_large');

    expect((await upload(id, editToken, pngBytes(LIMITS.imageBytes))).status).toBe(200);
  });

  it('enforces the image count per letter', async () => {
    const { id, editToken } = await create();
    for (let i = 0; i < LIMITS.imagesPerLetter; i += 1) {
      expect((await upload(id, editToken, pngBytes(32, i + 1))).status).toBe(200);
    }
    expect(await errorCode(await upload(id, editToken, pngBytes(32, 200)))).toBe('too_large');
  });

  it('enforces the total size per letter', async () => {
    const { id, editToken } = await create();
    const perImage = LIMITS.imageBytes;
    const fits = Math.floor(LIMITS.letterBytes / perImage);
    for (let i = 0; i < fits; i += 1) {
      expect((await upload(id, editToken, pngBytes(perImage, i + 1))).status).toBe(200);
    }
    expect(await errorCode(await upload(id, editToken, pngBytes(perImage, 99)))).toBe('too_large');
  });
});

describe('finalise validation', () => {
  async function letterWithImage() {
    const { id, editToken } = await create();
    const image = pngBytes();
    const asset = assetFor(image);
    await upload(id, editToken, image);
    return { id, editToken, asset };
  }

  function withBody(content: unknown[], assets: LetterSnapshot['assets'] = []): unknown {
    return { ...snapshotWith(assets), body: { type: 'doc', content } };
  }

  const text = (value: string, marks?: unknown[]) => ({ type: 'text', text: value, ...(marks ? { marks } : {}) });
  const paragraph = (...content: unknown[]) => ({ type: 'paragraph', content });

  it('accepts the editor’s nodes and marks', async () => {
    const { id, editToken, asset } = await letterWithImage();
    const body = withBody(
      [
        { type: 'heading', attrs: { level: 2 }, content: [text('Title')] },
        paragraph(
          text('bold', [{ type: 'bold' }, { type: 'italic' }, { type: 'underline' }, { type: 'strike' }]),
          { type: 'hardBreak' },
          text('link', [
            {
              type: 'link',
              attrs: { href: 'https://example.com', target: '_blank', rel: 'noopener noreferrer nofollow', class: null },
            },
          ]),
          text('mail', [{ type: 'link', attrs: { href: 'mailto:a@example.com' } }]),
        ),
        { type: 'bulletList', content: [{ type: 'listItem', content: [paragraph(text('one'))] }] },
        { type: 'orderedList', attrs: { start: 1, type: null }, content: [{ type: 'listItem', content: [paragraph()] }] },
        { type: 'blockquote', content: [paragraph(text('quote'))] },
        { type: 'codeBlock', attrs: { language: null }, content: [text('code')] },
        { type: 'horizontalRule' },
        { type: 'letterImage', attrs: { hash: asset.hash, alt: 'a cat', width: 0.5 } },
        {
          type: 'letterEmbed',
          attrs: { provider: 'spotify', src: 'https://open.spotify.com/embed/track/4uLU6hMCjMI75M1A2tKUQC' },
        },
        {
          type: 'letterEmbed',
          attrs: { provider: 'youtube', src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ' },
        },
      ],
      [asset],
    );
    const response = await finalize(id, editToken, body);
    expect(await response.json()).toEqual({ ok: true });
  });

  const rejections: [string, unknown[]][] = [
    ['an unknown node type', [{ type: 'iframe' }]],
    ['an unknown mark type', [paragraph(text('x', [{ type: 'textStyle', attrs: { color: 'red' } }]))]],
    ['an unknown attribute', [{ type: 'paragraph', attrs: { style: 'color:red' } }]],
    ['an unknown node field', [{ type: 'paragraph', html: '<b>x</b>' }]],
    ['a bad heading level', [{ type: 'heading', attrs: { level: 9 } }]],
    ['a javascript: link', [paragraph(text('x', [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }]))]],
    ['a data: link', [paragraph(text('x', [{ type: 'link', attrs: { href: 'data:text/html,hi' } }]))]],
    ['a relative link', [paragraph(text('x', [{ type: 'link', attrs: { href: '/n/other' } }]))]],
    ['a link with control characters', [paragraph(text('x', [{ type: 'link', attrs: { href: 'java\tscript:x' } }]))]],
    [
      'an embed from another host',
      [{ type: 'letterEmbed', attrs: { provider: 'youtube', src: 'https://evil.example/embed/dQw4w9WgXcQ' } }],
    ],
    [
      'an http embed',
      [{ type: 'letterEmbed', attrs: { provider: 'youtube', src: 'http://www.youtube-nocookie.com/embed/dQw4w9WgXcQ' } }],
    ],
    [
      'an embed with the wrong provider',
      [{ type: 'letterEmbed', attrs: { provider: 'spotify', src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ' } }],
    ],
    ['an image not in the asset list', [{ type: 'letterImage', attrs: { hash: 'b'.repeat(64), alt: '', width: 1 } }]],
    ['marks on a non-text node', [{ type: 'paragraph', marks: [{ type: 'bold' }] }]],
    ['text on a non-text node', [{ type: 'paragraph', text: 'x' }]],
    ['a nested doc', [{ type: 'doc' }]],
  ];

  for (const [name, content] of rejections) {
    it(`rejects ${name}`, async () => {
      const { id, editToken } = await create();
      const response = await finalize(id, editToken, withBody(content));
      expect(response.status).toBe(400);
      expect(await errorCode(response)).toBe('invalid');
    });
  }

  it('rejects snapshots that fail parseSnapshot', async () => {
    const { id, editToken } = await create();
    expect(await errorCode(await finalize(id, editToken, { version: 2 }))).toBe('invalid');
    expect(await errorCode(await finalize(id, editToken, { ...snapshotWith(), body: { type: 'paragraph' } }))).toBe(
      'invalid',
    );
  });

  it('rejects malformed or duplicate asset entries rather than dropping them', async () => {
    const { id, editToken, asset } = await letterWithImage();
    const duplicate = { ...snapshotWith([asset]), assets: [asset, asset] };
    expect(await errorCode(await finalize(id, editToken, duplicate))).toBe('invalid');
    const malformed = { ...snapshotWith([asset]), assets: [asset, { hash: 'nope' }] };
    expect(await errorCode(await finalize(id, editToken, malformed))).toBe('invalid');
  });

  it('rejects assets that were never uploaded or differ from the upload', async () => {
    const { id, editToken, asset } = await letterWithImage();
    const missing = assetFor(pngBytes(64, 9));
    expect(await errorCode(await finalize(id, editToken, snapshotWith([asset, missing])))).toBe('invalid');
    expect(await errorCode(await finalize(id, editToken, snapshotWith([{ ...asset, bytes: 1 }])))).toBe('invalid');
    expect(await errorCode(await finalize(id, editToken, snapshotWith([{ ...asset, mime: 'image/gif' }])))).toBe(
      'invalid',
    );
  });

  it('rejects a body over the JSON size limit', async () => {
    const { id, editToken } = await create();
    const long = withBody([paragraph(text('x'.repeat(600 * 1024)))]);
    const response = await finalize(id, editToken, long);
    expect(response.status).toBe(413);
    expect(await errorCode(response)).toBe('too_large');
    const huge = withBody([paragraph(text('x'.repeat(1100 * 1024)))]);
    expect(await errorCode(await finalize(id, editToken, huge))).toBe('too_large');
  });

  it('rejects more images than a letter may hold', async () => {
    const { id, editToken } = await create();
    const assets = Array.from({ length: LIMITS.imagesPerLetter + 1 }, (_, i) => assetFor(pngBytes(32, i + 1)));
    expect(await errorCode(await finalize(id, editToken, snapshotWith(assets)))).toBe('too_large');
  });

  it('rejects a letter whose snapshot plus images exceed the total', async () => {
    const { id, editToken } = await create();
    const assets = [];
    for (let i = 0; i < Math.floor(LIMITS.letterBytes / LIMITS.imageBytes); i += 1) {
      const bytes = pngBytes(LIMITS.imageBytes, i + 1);
      await upload(id, editToken, bytes);
      assets.push(assetFor(bytes));
    }
    // The images alone fill the limit exactly, so the snapshot JSON tips it over.
    expect(await errorCode(await finalize(id, editToken, snapshotWith(assets)))).toBe('too_large');
  });

  it('deletes images a re-sent snapshot no longer references', async () => {
    const { id, editToken, asset } = await letterWithImage();
    const pending = pngBytes(64, 7);
    await upload(id, editToken, pending);
    expect((await finalize(id, editToken, snapshotWith([asset]))).status).toBe(200);
    expect(await env.storage.list(`letters/${id}/assets/`)).toEqual([`letters/${id}/assets/${asset.hash}`]);

    const next = pngBytes(64, 8);
    const nextAsset = assetFor(next);
    await upload(id, editToken, next);
    expect((await finalize(id, editToken, snapshotWith([nextAsset]))).status).toBe(200);
    expect(await env.storage.list(`letters/${id}/assets/`)).toEqual([`letters/${id}/assets/${nextAsset.hash}`]);
    expect(await errorCode(await call('GET', `/api/letters/${id}/assets/${asset.hash}`))).toBe('not_found');
    expect((await call('GET', `/api/letters/${id}/assets/${nextAsset.hash}`)).status).toBe(200);
  });

  it('does not serve uploaded images before the letter is finalised', async () => {
    const { id, asset } = await letterWithImage();
    expect(await errorCode(await call('GET', `/api/letters/${id}/assets/${asset.hash}`))).toBe('not_found');
  });
});

describe('restorePath', () => {
  it('rebuilds a nested path from the rewrite parameter', () => {
    const restored = restorePath(new Request('https://x.test/api/letters?__route=abc%2Fassets%2Fff&t=1'));
    expect(new URL(restored.url).pathname).toBe('/api/letters/abc/assets/ff');
    expect(new URL(restored.url).search).toBe('?t=1');
  });

  it('keeps a path the function already sees', () => {
    const restored = restorePath(new Request('https://x.test/api/letters/abc/open?__route=abc%2Fopen'));
    expect(new URL(restored.url).pathname).toBe('/api/letters/abc/open');
    expect(new URL(restored.url).search).toBe('');
  });

  it('leaves the top-level route alone', () => {
    const request = new Request('https://x.test/api/letters');
    expect(restorePath(request)).toBe(request);
  });
});

describe('soundtrack', () => {
  const track = { provider: 'spotify', src: 'https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT' };
  const video = { provider: 'youtube', src: 'https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ?start=5' };
  const preview = {
    provider: 'applePreview',
    id: '1469577741',
    storefront: 'us',
    title: 'Upside Down',
    artist: 'Jack Johnson',
    artwork:
      'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/08/11/d2/0811d2b3-b4d5-dc22-1107-3625511844b5/00602537869770.rgb.jpg/200x200bb.jpg',
    link: 'https://music.apple.com/us/album/upside-down/1469577723?i=1469577741',
    preview:
      'https://audio-ssl.itunes.apple.com/itunes-assets/AudioPreview221/v4/b6/31/99/b63199f7-4080-00fa-e4db-16eec04494d3/mzaf_7553216459794204219.plus.aac.p.m4a',
  };

  async function readBack(id: string): Promise<LetterSnapshot> {
    const body = (await (await call('GET', `/api/letters/${id}`)).json()) as { snapshot: LetterSnapshot };
    return body.snapshot;
  }

  it('stores a Spotify track, a YouTube video or an Apple preview and serves it to the reader', async () => {
    for (const soundtrack of [track, video, preview]) {
      const { id, editToken } = await create();
      expect((await finalize(id, editToken, { ...snapshotWith(), soundtrack })).status).toBe(200);
      expect((await readBack(id)).soundtrack).toEqual(soundtrack);
    }
  });

  it('accepts a snapshot without the field or with null, as no song', async () => {
    const { soundtrack: _omit, ...withoutField } = snapshotWith();
    for (const snapshot of [withoutField, { ...snapshotWith(), soundtrack: null }]) {
      const { id, editToken } = await create();
      expect((await finalize(id, editToken, snapshot)).status).toBe(200);
      expect((await readBack(id)).soundtrack).toBeNull();
    }
  });

  it('rejects anything that is not a single track or video', async () => {
    const invalid: unknown[] = [
      { provider: 'spotify', src: 'https://open.spotify.com/embed/album/4cOdK2wGLETKBW3PvgPWqT' },
      { provider: 'appleMusic', src: 'https://embed.music.apple.com/us/song/1528112777' },
      { provider: 'youtube', src: 'https://www.youtube.com/embed/dQw4w9WgXcQ' },
      { provider: 'youtube', src: 'https://evil.example/embed/dQw4w9WgXcQ' },
      { ...track, autoplay: true },
      { provider: 'spotify' },
      'spotify:track:4cOdK2wGLETKBW3PvgPWqT',
      [track],
      0,
      { ...preview, extra: 1 },
      { ...preview, preview: 'https://evil.example/itunes-assets/a.m4a' },
      { ...preview, artwork: 'https://evil.example/image/thumb/a/200x200bb.jpg' },
      { ...preview, link: 'https://evil.example/us/album/a/1?i=1469577741' },
      { ...preview, id: 'abc' },
      { ...preview, title: 'x'.repeat(201) },
      { ...preview, src: preview.preview },
    ];
    for (const soundtrack of invalid) {
      const { id, editToken } = await create();
      const response = await finalize(id, editToken, { ...snapshotWith(), soundtrack });
      expect(response.status).toBe(400);
      expect(await errorCode(response)).toBe('invalid');
    }
  });
});

describe('theme', () => {
  async function readBack(id: string): Promise<LetterSnapshot> {
    const body = (await (await call('GET', `/api/letters/${id}`)).json()) as { snapshot: LetterSnapshot };
    return body.snapshot;
  }

  it('stores the theme and serves it to the reader', async () => {
    const { id, editToken } = await create();
    expect((await finalize(id, editToken, { ...snapshotWith(), theme: 'grove' })).status).toBe(200);
    expect((await readBack(id)).theme).toBe('grove');
  });

  it('accepts a note sent again with a retired theme id and stores its successor', async () => {
    const successors = {
      fizz: 'riso',
      goof: 'pop',
      petal: 'blush',
      sunfade: 'grove',
      marmalade: 'grove',
      night: 'afterhours',
    };
    for (const [old, successor] of Object.entries(successors)) {
      const { id, editToken } = await create();
      expect((await finalize(id, editToken, { ...snapshotWith(), theme: old })).status, old).toBe(200);
      const stored = JSON.parse(new TextDecoder().decode((await env.storage.get(snapshotKey(id)))?.body));
      expect(stored.theme, old).toBe(successor);
      expect((await readBack(id)).theme, old).toBe(successor);
    }
  });

  it('serves a snapshot stored with a retired theme id in its successor, sealed or open', async () => {
    // Link letter with a retired theme in snapshot.json.
    const link = await create('link');
    expect((await finalize(link.id, link.editToken, snapshotWith(), 'link')).status).toBe(200);
    await env.storage.put(snapshotKey(link.id), JSON.stringify({ ...snapshotWith(), theme: 'night' }), 'application/json');
    const linkBody = (await (await call('GET', `/api/letters/${link.id}`)).json()) as { snapshot?: LetterSnapshot };
    expect(linkBody.snapshot?.theme).toBe('afterhours');

    // E2EE passcode letter with a retired theme stored in meta.preview.
    const enc = testEncryption();
    const keys = await derivePasscodeKeys('open sesame', enc);
    const priv = await create('passcode', keys.authKey, enc);
    const snap = snapshotWith();
    const encSnap = await encryptLetterPayload(keys.encKey, priv.id, { snapshot: snap, assetMap: {} });
    expect(
      (
        await call('PUT', `/api/letters/${priv.id}`, {
          token: priv.editToken,
          json: {
            visibility: 'passcode',
            encryption: enc,
            encryptedSnapshot: encSnap,
            encryptedAssets: [],
            preview: { from: snap.from, theme: 'night', sentAt: snap.sentAt },
          },
        })
      ).status,
    ).toBe(200);
    const privBody = (await (await call('GET', `/api/letters/${priv.id}`)).json()) as { theme?: string };
    expect(privBody.theme).toBe('afterhours');
  });

  it('treats a snapshot without a theme as plain', async () => {
    const { theme: _omit, ...withoutField } = snapshotWith();
    const { id, editToken } = await create();
    expect((await finalize(id, editToken, withoutField)).status).toBe(200);
    expect((await readBack(id)).theme).toBe('plain');
  });

  it('rejects a theme it does not know', async () => {
    for (const theme of ['neon', 'Plain', '', null, 3, { id: 'plain' }]) {
      const { id, editToken } = await create();
      const response = await finalize(id, editToken, { ...snapshotWith(), theme });
      expect(response.status).toBe(400);
      expect(await errorCode(response)).toBe('invalid');
    }
  });
});

describe('opening', () => {
  async function readBack(id: string): Promise<LetterSnapshot> {
    const body = (await (await call('GET', `/api/letters/${id}`)).json()) as { snapshot: LetterSnapshot };
    return body.snapshot;
  }

  it('stores every valid opening animation and serves it to the reader', async () => {
    for (const opening of OPENING_IDS) {
      const { id, editToken } = await create();
      expect((await finalize(id, editToken, { ...snapshotWith(), opening })).status, opening).toBe(200);
      expect((await readBack(id)).opening, opening).toBe(opening);
    }
  });

  it('treats a snapshot without an opening as bloom', async () => {
    const { opening: _omit, ...withoutField } = snapshotWith();
    const { id, editToken } = await create();
    expect((await finalize(id, editToken, withoutField)).status).toBe(200);
    expect((await readBack(id)).opening).toBe('bloom');
  });

  it('rejects an opening animation it does not know', async () => {
    for (const opening of ['fireworks', 'Bloom', '', null, 3, { id: 'bloom' }]) {
      const { id, editToken } = await create();
      const response = await finalize(id, editToken, { ...snapshotWith(), opening });
      expect(response.status).toBe(400);
      expect(await errorCode(response)).toBe('invalid');
    }
  });
});

describe('open counts', () => {
  it('counts link-letter envelope opens with per-IP debouncing and requires the edit token to read', async () => {
    env.openCounter = new MemoryOpenCounter(() => env.clock.now);
    const { id, editToken } = await create('link');
    await finalize(id, editToken, snapshotWith());

    // Loading the closed envelope does not increment the count.
    expect((await call('GET', `/api/letters/${id}`)).status).toBe(200);
    expect(await (await call('GET', `/api/letters/${id}/opens`, { token: editToken })).json()).toEqual({ opens: 0 });

    // Unauthenticated or wrong editToken reads are forbidden.
    expect(await errorCode(await call('GET', `/api/letters/${id}/opens`))).toBe('forbidden');
    expect(await errorCode(await call('GET', `/api/letters/${id}/opens`, { token: 'x'.repeat(43) }))).toBe('forbidden');

    // Clicking Open records an open and debounces repeat opens from the same IP within OPEN_DEBOUNCE_MS.
    expect((await call('POST', `/api/letters/${id}/opens`, { headers: { 'x-real-ip': '198.51.100.1' } })).status).toBe(200);
    expect((await call('POST', `/api/letters/${id}/opens`, { headers: { 'x-real-ip': '198.51.100.1' } })).status).toBe(200);
    expect(await (await call('GET', `/api/letters/${id}/opens`, { token: editToken })).json()).toEqual({ opens: 1 });

    // A second visitor counts immediately.
    expect((await call('POST', `/api/letters/${id}/opens`, { headers: { 'x-real-ip': '198.51.100.2' } })).status).toBe(200);
    expect(await (await call('GET', `/api/letters/${id}/opens`, { token: editToken })).json()).toEqual({ opens: 2 });

    // The first visitor counts again after the debounce window passes.
    env.clock.now += OPEN_DEBOUNCE_MS;
    expect((await call('POST', `/api/letters/${id}/opens`, { headers: { 'x-real-ip': '198.51.100.1' } })).status).toBe(200);
    expect(await (await call('GET', `/api/letters/${id}/opens`, { token: editToken })).json()).toEqual({ opens: 3 });

    // Taking the letter down deletes its open counter.
    expect((await call('DELETE', `/api/letters/${id}`, { token: editToken })).status).toBe(200);
    expect(await env.openCounter.getOpens(id)).toBe(0);
  });

  it('counts passcode opens only after a valid passcode and rejects direct POST /opens on passcode letters', async () => {
    env.openCounter = new MemoryOpenCounter(() => env.clock.now);
    const enc = testEncryption();
    const { authKey, encKey } = await derivePasscodeKeys('open sesame', enc);
    const { id, editToken } = await create('passcode', authKey, enc);
    const snap = snapshotWith();
    const encSnap = await encryptLetterPayload(encKey, id, { snapshot: snap, assetMap: {} });
    expect(
      (
        await call('PUT', `/api/letters/${id}`, {
          token: editToken,
          json: {
            visibility: 'passcode',
            encryption: enc,
            encryptedSnapshot: encSnap,
            encryptedAssets: [],
            preview: { from: snap.from, theme: snap.theme, sentAt: snap.sentAt },
          },
        })
      ).status,
    ).toBe(200);

    // Direct POST /opens cannot inflate a passcode letter's count.
    expect(await errorCode(await call('POST', `/api/letters/${id}/opens`))).toBe('forbidden');

    // Wrong passcode does not increment.
    expect((await call('POST', `/api/letters/${id}/open`, { json: { passcode: 'wrong' }, headers: { 'x-real-ip': '198.51.100.5' } })).status).toBe(401);
    expect(await (await call('GET', `/api/letters/${id}/opens`, { token: editToken })).json()).toEqual({ opens: 0 });

    // Correct passcode increments and debounces repeats from the same IP.
    expect((await call('POST', `/api/letters/${id}/open`, { json: { passcode: authKey }, headers: { 'x-real-ip': '198.51.100.5' } })).status).toBe(200);
    expect((await call('POST', `/api/letters/${id}/open`, { json: { passcode: authKey }, headers: { 'x-real-ip': '198.51.100.5' } })).status).toBe(200);
    expect(await (await call('GET', `/api/letters/${id}/opens`, { token: editToken })).json()).toEqual({ opens: 1 });
  });

  it('returns authorized counts in batch and skips unauthorized, deleted, or unfinalized letters', async () => {
    env.openCounter = new MemoryOpenCounter(() => env.clock.now);
    const first = await create('link');
    await finalize(first.id, first.editToken, snapshotWith());
    const second = await create('link');
    await finalize(second.id, second.editToken, snapshotWith());
    const unfinalized = await create('link');

    await call('POST', `/api/letters/${first.id}/opens`, { headers: { 'x-real-ip': '198.51.100.1' } });
    await call('POST', `/api/letters/${first.id}/opens`, { headers: { 'x-real-ip': '198.51.100.2' } });

    const response = await call('POST', '/api/letters/opens', {
      json: {
        letters: [
          { id: first.id, editToken: first.editToken },
          { id: first.id, editToken: first.editToken }, // duplicate id ignored
          { id: second.id, editToken: 'z'.repeat(43) }, // wrong edit token omitted
          { id: unfinalized.id, editToken: unfinalized.editToken }, // unfinalized omitted
          { id: 'M'.repeat(22), editToken: 'y'.repeat(43) }, // missing letter omitted
        ],
      },
    });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ opens: { [first.id]: 2 } });

    // Rejects batches larger than MAX_BATCH_OPENS.
    const tooMany = Array.from({ length: MAX_BATCH_OPENS + 1 }, () => ({ id: first.id, editToken: first.editToken }));
    expect(await errorCode(await call('POST', '/api/letters/opens', { json: { letters: tooMany } }))).toBe('invalid');
  });

  it('degrades gracefully when openCounter is unset or throws', async () => {
    const { id, editToken } = await create('link');
    await finalize(id, editToken, snapshotWith());

    expect((await call('POST', `/api/letters/${id}/opens`)).status).toBe(200);
    expect(await (await call('GET', `/api/letters/${id}/opens`, { token: editToken })).json()).toEqual({ opens: null });
    expect(
      await (await call('POST', '/api/letters/opens', { json: { letters: [{ id, editToken }] } })).json(),
    ).toEqual({ opens: null });

    // A failing Redis write must not prevent a reader from opening a letter.
    const broken: OpenCounter = {
      recordOpen: async () => {
        throw new Error('redis down');
      },
      getOpens: async () => 0,
      getOpensMany: async () => ({}),
      deleteOpens: async () => {
        throw new Error('redis down');
      },
    };
    env.openCounter = broken;
    expect((await call('POST', `/api/letters/${id}/opens`)).status).toBe(200);
    expect((await call('DELETE', `/api/letters/${id}`, { token: editToken })).status).toBe(200);
  });

  it('restores Vercel rewrite paths for /opens endpoints', () => {
    const batch = restorePath(new Request('https://notes.test/api/letters?__route=opens', { method: 'POST' }));
    expect(new URL(batch.url).pathname).toBe('/api/letters/opens');
    const single = restorePath(new Request(`https://notes.test/api/letters?__route=${'a'.repeat(22)}/opens`));
    expect(new URL(single.url).pathname).toBe(`/api/letters/${'a'.repeat(22)}/opens`);
  });
});
