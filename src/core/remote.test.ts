import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  E2EE_VERSION,
  KDF_MIN_ITERATIONS,
  derivePasscodeKeys,
  encryptAssetBytes,
  encryptLetterPayload,
  isEncryptedSnapshot,
  isEncryptionParams,
  newEncryptionSalt,
  sha256HexBytes,
} from './e2ee';
import { newLetter, type AssetRef, type Letter, type LetterSnapshot } from './model';

const assets = new Map<string, Blob>();
vi.mock('./drafts', () => ({
  getAsset: async (hash: string) => assets.get(hash),
}));

const {
  RemoteError,
  createLetter,
  fetchLetter,
  fetchLetterOpens,
  fetchLetterOpensBatch,
  fetchRemoteAsset,
  openLetter,
  recordLetterOpen,
  remoteAssetUrl,
  sendLetter,
  deleteRemoteLetter,
} = await import('./remote');

interface Call {
  url: string;
  method: string;
  headers: Record<string, string>;
  body: unknown;
}

let calls: Call[] = [];
let respond: (call: Call) => Response;

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

beforeEach(() => {
  calls = [];
  assets.clear();
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    const call: Call = {
      url,
      method: init.method ?? 'GET',
      headers: (init.headers ?? {}) as Record<string, string>,
      body,
    };
    calls.push(call);
    return respond(call);
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const snapshot: LetterSnapshot = {
  version: 1,
  title: 'Hi',
  from: 'Ana',
  body: { type: 'doc', content: [{ type: 'paragraph' }] },
  assets: [],
  sentAt: 1,
  soundtrack: null,
  theme: 'plain',
  opening: 'bloom',
};

describe('requests', () => {
  it('creates a letter', async () => {
    respond = () => json(201, { id: 'abc', editToken: 'tok' });
    expect(await createLetter({ visibility: 'link' })).toEqual({ id: 'abc', editToken: 'tok' });
    expect(calls[0]).toMatchObject({ url: '/api/letters', method: 'POST', body: { visibility: 'link' } });
  });

  it('sends the edit token as a bearer token', async () => {
    respond = () => json(200, { ok: true });
    await deleteRemoteLetter('abc', 'tok');
    expect(calls[0]).toMatchObject({
      url: '/api/letters/abc',
      method: 'DELETE',
      headers: { Authorization: 'Bearer tok' },
    });
  });

  it("reads a sealed letter's send time only when it is a usable timestamp", async () => {
    for (const sentAt of ['1700', -1, Number.POSITIVE_INFINITY, null]) {
      respond = () => json(200, { locked: true, from: 'Ana', theme: 'afterhours', sentAt });
      expect(await fetchLetter('abc')).toEqual({
        locked: true,
        from: 'Ana',
        theme: 'afterhours',
        sentAt: null,
        encryption: null,
      });
    }
  });

  it('distinguishes open, legacy locked, and E2EE locked letters', async () => {
    respond = () => json(200, { locked: false, snapshot });
    expect(await fetchLetter('abc')).toEqual({ locked: false, snapshot });

    respond = () => json(200, { locked: true, from: 'Ana', theme: 'afterhours', sentAt: 1700 });
    expect(await fetchLetter('abc')).toEqual({
      locked: true,
      from: 'Ana',
      theme: 'afterhours',
      sentAt: 1700,
      encryption: null,
    });

    const encryption = { version: E2EE_VERSION, salt: newEncryptionSalt(), iterations: KDF_MIN_ITERATIONS };
    respond = () => json(200, { locked: true, from: 'Ana', theme: 'afterhours', sentAt: 1700, encryption });
    expect(await fetchLetter('abc')).toEqual({
      locked: true,
      from: 'Ana',
      theme: 'afterhours',
      sentAt: 1700,
      encryption,
    });
  });

  it('draws a sealed or open letter that names a retired theme in its successor', async () => {
    respond = () => json(200, { locked: true, from: 'Ana', theme: 'night', sentAt: 1700 });
    expect(await fetchLetter('abc')).toEqual({
      locked: true,
      from: 'Ana',
      theme: 'afterhours',
      sentAt: 1700,
      encryption: null,
    });
    respond = () => json(200, { locked: false, snapshot: { ...snapshot, theme: 'fizz' } });
    expect(await fetchLetter('abc')).toEqual({ locked: false, snapshot: { ...snapshot, theme: 'riso' } });
  });

  it('opens a legacy plaintext passcode letter', async () => {
    respond = () => json(200, { snapshot, accessToken: 'acc' });
    expect(await openLetter('abc', '1234', null)).toEqual({ snapshot, accessToken: 'acc' });
    expect(calls[0]).toMatchObject({ url: '/api/letters/abc/open', method: 'POST', body: { passcode: '1234' } });
  });

  it('opens and decrypts an E2EE passcode letter and fetches encrypted assets with Authorization header', async () => {
    const encryption = { version: E2EE_VERSION, salt: newEncryptionSalt(), iterations: KDF_MIN_ITERATIONS };
    const { authKey, encKey } = await derivePasscodeKeys('cedar-lantern-meadow-fern', encryption);
    const plainBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const plainHash = await sha256HexBytes(plainBytes);
    const cipherBytes = await encryptAssetBytes(encKey, 'abc', plainHash, plainBytes);
    const cipherHash = await sha256HexBytes(cipherBytes);
    const snapWithAsset: LetterSnapshot = {
      ...snapshot,
      assets: [{ hash: plainHash, mime: 'image/png', bytes: plainBytes.byteLength, width: 1, height: 1 }],
    };
    const encryptedSnapshot = await encryptLetterPayload(encKey, 'abc', {
      snapshot: snapWithAsset,
      assetMap: { [plainHash]: cipherHash },
    });

    respond = () => json(200, { encryptedSnapshot, accessToken: 'acc' });
    const opened = await openLetter('abc', 'cedar-lantern-meadow-fern', encryption);
    expect(calls[0]).toMatchObject({
      url: '/api/letters/abc/open',
      method: 'POST',
      body: { passcode: authKey },
    });
    expect(opened.snapshot).toEqual(snapWithAsset);
    expect(opened.accessToken).toBe('acc');
    expect(opened.assetMap).toEqual({ [plainHash]: cipherHash });
    expect(opened.encKey).toBeDefined();

    respond = () => new Response(cipherBytes, { status: 200, headers: { 'Content-Type': 'application/octet-stream' } });
    const blob = await fetchRemoteAsset('abc', plainHash, {
      accessToken: 'acc',
      mime: 'image/png',
      encKey: opened.encKey,
      cipherHash,
    });
    expect(calls[1]).toMatchObject({
      url: `/api/letters/abc/assets/${cipherHash}`,
      method: 'GET',
      headers: { Authorization: 'Bearer acc' },
    });
    expect(new Uint8Array(await blob.arrayBuffer())).toEqual(plainBytes);
  });

  it('builds public asset URLs without query tokens', () => {
    expect(remoteAssetUrl('abc', 'ff')).toBe('/api/letters/abc/assets/ff');
  });
});

describe('errors', () => {
  it('carries the code and retry delay from the error body', async () => {
    respond = () => json(429, { error: { code: 'locked_out', message: 'Wait', retryAfterSeconds: 30 } });
    const error = await openLetter('abc', '0000').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(RemoteError);
    expect(error).toMatchObject({ code: 'locked_out', retryAfterSeconds: 30, message: 'Wait' });
  });

  it('falls back to the status when the body is not an error', async () => {
    respond = () => new Response('<html>', { status: 404 });
    await expect(fetchLetter('abc')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('reports server errors and network failures as unavailable', async () => {
    respond = () => json(503, { error: { code: 'invalid', message: 'down' } });
    await expect(fetchLetter('abc')).rejects.toMatchObject({ code: 'unavailable' });

    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(fetchLetter('abc')).rejects.toMatchObject({ code: 'unavailable' });
  });

  it('rejects malformed successful responses', async () => {
    respond = () => json(200, { locked: false, snapshot: { version: 2 } });
    await expect(fetchLetter('abc')).rejects.toMatchObject({ code: 'unavailable' });
  });
});

describe('sendLetter', () => {
  const hash = 'a'.repeat(64);
  const asset: AssetRef = { hash, mime: 'image/png', bytes: 3, width: 1, height: 1 };

  function routes(call: Call): Response {
    if (call.method === 'POST' && call.url === '/api/letters') return json(201, { id: 'r1', editToken: 'tok' });
    return json(200, { ok: true });
  }

  it('encrypts passcode letters end-to-end before uploading images and finalising', async () => {
    respond = routes;
    assets.set(hash, new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }));
    const letter: Letter = { ...newLetter(), title: 'Secret Hello', from: 'Ana', assets: [asset] };
    const progress: string[] = [];

    const sent = await sendLetter(
      letter,
      { visibility: 'passcode', passcode: 'open sesame', turnstileToken: 'ts-tok' },
      (p) => progress.push(`${p.stage}:${p.uploaded}/${p.total}`),
    );

    expect(sent).toMatchObject({
      remoteId: 'r1',
      editToken: 'tok',
      visibility: 'passcode',
      passcode: 'open sesame',
    });
    expect(sent.kdfSalt).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(sent.kdfIterations).toBeGreaterThanOrEqual(KDF_MIN_ITERATIONS);

    expect(calls.map((c) => c.method)).toEqual(['POST', 'PUT', 'PUT']);
    expect(calls[0].url).toBe('/api/letters');
    const createBody = calls[0].body as Record<string, unknown>;
    expect(createBody.visibility).toBe('passcode');
    expect(createBody.turnstileToken).toBe('ts-tok');
    // Raw passcode never sent to the server.
    expect(createBody.passcode).not.toBe('open sesame');
    expect(createBody.passcode).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(isEncryptionParams(createBody.encryption)).toBe(true);

    // Uploaded asset is ciphertext under cipherHash, not plaintext hash.
    expect(calls[1].url).not.toContain(hash);
    expect(calls[1].headers).toMatchObject({
      'Content-Type': 'application/octet-stream',
      Authorization: 'Bearer tok',
    });

    // Finalise carries encryptedSnapshot + preview only, never plaintext title.
    const finBody = calls[2].body as Record<string, unknown>;
    expect(JSON.stringify(finBody)).not.toContain('Secret Hello');
    expect(isEncryptedSnapshot(finBody.encryptedSnapshot)).toBe(true);
    expect(finBody.preview).toEqual({ from: 'Ana', theme: 'plain', sentAt: sent.sentAt });
    expect(progress).toEqual(['creating:0/1', 'uploading:0/1', 'finalizing:1/1']);
  });

  it('sends X-Reset-Pending on the first asset upload of an update only', async () => {
    respond = routes;
    const hash2 = 'b'.repeat(64);
    const asset2: AssetRef = { hash: hash2, mime: 'image/png', bytes: 3, width: 1, height: 1 };
    assets.set(hash, new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }));
    assets.set(hash2, new Blob([new Uint8Array([4, 5, 6])], { type: 'image/png' }));

    const salt = newEncryptionSalt();
    const letter: Letter = {
      ...newLetter(),
      assets: [asset, asset2],
      sent: {
        remoteId: 'old',
        editToken: 'secret',
        visibility: 'passcode',
        sentAt: 1,
        passcode: 'first',
        kdfSalt: salt,
        kdfIterations: KDF_MIN_ITERATIONS,
      },
    };
    await sendLetter(letter, { visibility: 'passcode' });
    expect(calls[0].headers['X-Reset-Pending']).toBe('1');
    expect(calls[1].headers['X-Reset-Pending']).toBeUndefined();
  });

  it('reuses salt and omits passcode when updating an E2EE letter with the same passcode', async () => {
    respond = routes;
    const salt = newEncryptionSalt();
    const letter: Letter = {
      ...newLetter(),
      sent: {
        remoteId: 'old',
        editToken: 'secret',
        visibility: 'passcode',
        sentAt: 1,
        passcode: 'first',
        kdfSalt: salt,
        kdfIterations: KDF_MIN_ITERATIONS,
      },
    };
    const updated = await sendLetter(letter, { visibility: 'passcode' });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['PUT /api/letters/old']);
    expect(calls[0].body).not.toHaveProperty('passcode');
    expect(updated.kdfSalt).toBe(salt);
    expect(updated.passcode).toBe('first');
  });

  it('rotates salt and authKey when the passcode changes, and clears both when switching to link', async () => {
    respond = routes;
    const salt = newEncryptionSalt();
    const base = {
      remoteId: 'old',
      editToken: 'secret',
      sentAt: 1,
      kdfSalt: salt,
      kdfIterations: KDF_MIN_ITERATIONS,
    };

    const changed = await sendLetter(
      { ...newLetter(), sent: { ...base, visibility: 'passcode', passcode: 'first' } },
      { visibility: 'passcode', passcode: 'second' },
    );
    expect(changed.passcode).toBe('second');
    expect(changed.kdfSalt).not.toBe(salt);
    expect(calls[calls.length - 1].body).toHaveProperty('passcode');

    const opened = await sendLetter(
      { ...newLetter(), sent: { ...base, visibility: 'passcode', passcode: 'first' } },
      { visibility: 'link' },
    );
    expect(opened).not.toHaveProperty('passcode');
    expect(opened).not.toHaveProperty('kdfSalt');
  });

  it('leaves the passcode off link letters', async () => {
    respond = routes;
    const sent = await sendLetter(newLetter(), { visibility: 'link' });
    expect(sent).not.toHaveProperty('passcode');
  });

  it('checks the passcode and local images before any request', async () => {
    respond = routes;
    await expect(sendLetter(newLetter(), { visibility: 'passcode' })).rejects.toMatchObject({ code: 'invalid' });
    await expect(sendLetter(newLetter(), { visibility: 'passcode', passcode: '12' })).rejects.toMatchObject({
      code: 'invalid',
    });
    await expect(
      sendLetter({ ...newLetter(), assets: [asset] }, { visibility: 'link' }),
    ).rejects.toMatchObject({ code: 'invalid' });
    expect(calls).toEqual([]);
  });
});

describe('open counts', () => {
  it('records link-letter opens best-effort without throwing on network errors', async () => {
    respond = () => json(200, { ok: true });
    await recordLetterOpen('abc');
    expect(calls[0]).toMatchObject({ url: '/api/letters/abc/opens', method: 'POST' });

    vi.stubGlobal('fetch', async () => {
      throw new TypeError('offline');
    });
    await expect(recordLetterOpen('abc')).resolves.toBeUndefined();
  });

  it('fetches single and batched open counts and handles disabled tracking', async () => {
    respond = () => json(200, { opens: 4 });
    expect(await fetchLetterOpens('abc', 'tok')).toBe(4);
    expect(calls[0]).toMatchObject({
      url: '/api/letters/abc/opens',
      method: 'GET',
      headers: { Authorization: 'Bearer tok' },
    });

    respond = () => json(200, { opens: null });
    expect(await fetchLetterOpens('abc', 'tok')).toBeNull();

    expect(await fetchLetterOpensBatch([])).toEqual({});
    expect(calls).toHaveLength(2);

    respond = () => json(200, { opens: { a: 2, b: 0 } });
    expect(
      await fetchLetterOpensBatch([
        { remoteId: 'a', editToken: 't1' },
        { remoteId: 'b', editToken: 't2' },
      ]),
    ).toEqual({ a: 2, b: 0 });
    expect(calls[2]).toMatchObject({
      url: '/api/letters/opens',
      method: 'POST',
      body: {
        letters: [
          { id: 'a', editToken: 't1' },
          { id: 'b', editToken: 't2' },
        ],
      },
    });

    respond = () => json(200, { opens: null });
    expect(await fetchLetterOpensBatch([{ remoteId: 'a', editToken: 't1' }])).toBeNull();
  });
});
