import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newLetter, type AssetRef, type Letter, type LetterSnapshot } from './model';

const assets = new Map<string, Blob>();
vi.mock('./drafts', () => ({
  getAsset: async (hash: string) => assets.get(hash),
}));

const {
  RemoteError,
  createLetter,
  fetchLetter,
  openLetter,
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

  it('reads a sealed letter\'s send time only when it is a usable timestamp', async () => {
    for (const sentAt of ['1700', -1, Number.POSITIVE_INFINITY, null]) {
      respond = () => json(200, { locked: true, from: 'Ana', theme: 'afterhours', sentAt });
      expect(await fetchLetter('abc')).toEqual({ locked: true, from: 'Ana', theme: 'afterhours', sentAt: null });
    }
  });

  it('distinguishes open and locked letters', async () => {
    respond = () => json(200, { locked: false, snapshot });
    expect(await fetchLetter('abc')).toEqual({ locked: false, snapshot });
    respond = () => json(200, { locked: true, from: 'Ana', theme: 'afterhours', sentAt: 1700 });
    expect(await fetchLetter('abc')).toEqual({ locked: true, from: 'Ana', theme: 'afterhours', sentAt: 1700 });
    respond = () => json(200, { locked: true, from: 'Ana' });
    expect(await fetchLetter('abc')).toEqual({ locked: true, from: 'Ana', theme: 'plain', sentAt: null });
  });

  it('draws a sealed or open letter that names a retired theme in its successor', async () => {
    respond = () => json(200, { locked: true, from: 'Ana', theme: 'night', sentAt: 1700 });
    expect(await fetchLetter('abc')).toEqual({ locked: true, from: 'Ana', theme: 'afterhours', sentAt: 1700 });
    respond = () => json(200, { locked: false, snapshot: { ...snapshot, theme: 'fizz' } });
    expect(await fetchLetter('abc')).toEqual({ locked: false, snapshot: { ...snapshot, theme: 'riso' } });
  });

  it('opens a passcode letter', async () => {
    respond = () => json(200, { snapshot, accessToken: 'acc' });
    expect(await openLetter('abc', '1234')).toEqual({ snapshot, accessToken: 'acc' });
    expect(calls[0]).toMatchObject({ url: '/api/letters/abc/open', method: 'POST', body: { passcode: '1234' } });
  });

  it('builds asset URLs with an optional access token', () => {
    expect(remoteAssetUrl('abc', 'ff')).toBe('/api/letters/abc/assets/ff');
    expect(remoteAssetUrl('abc', 'ff', 'a b')).toBe('/api/letters/abc/assets/ff?t=a%20b');
  });
});

describe('errors', () => {
  it('carries the code and retry delay from the error body', async () => {
    respond = () =>
      json(429, { error: { code: 'locked_out', message: 'Wait', retryAfterSeconds: 30 } });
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

  it('creates, uploads each image, then finalises', async () => {
    respond = routes;
    assets.set(hash, new Blob([new Uint8Array([1, 2, 3])], { type: 'image/png' }));
    const letter: Letter = { ...newLetter(), title: 'Hello', assets: [asset] };
    const progress: string[] = [];

    const sent = await sendLetter(letter, { visibility: 'passcode', passcode: 'open sesame' }, (p) =>
      progress.push(`${p.stage}:${p.uploaded}/${p.total}`),
    );

    expect(sent).toMatchObject({
      remoteId: 'r1',
      editToken: 'tok',
      visibility: 'passcode',
      passcode: 'open sesame',
    });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([
      'POST /api/letters',
      `PUT /api/letters/r1/assets/${hash}`,
      'PUT /api/letters/r1',
    ]);
    expect(calls[0].body).toEqual({ visibility: 'passcode', passcode: 'open sesame' });
    expect(calls[1].headers).toMatchObject({ 'Content-Type': 'image/png', Authorization: 'Bearer tok' });
    expect(calls[2].body).toMatchObject({
      visibility: 'passcode',
      passcode: 'open sesame',
      snapshot: { title: 'Hello', assets: [asset], sentAt: sent.sentAt },
    });
    expect(progress).toEqual(['creating:0/1', 'uploading:0/1', 'finalizing:1/1']);
  });

  it('updates the existing remote letter on a later send', async () => {
    respond = routes;
    const letter: Letter = {
      ...newLetter(),
      sent: { remoteId: 'old', editToken: 'secret', visibility: 'passcode', sentAt: 1 },
    };
    await sendLetter(letter, { visibility: 'passcode' });
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual(['PUT /api/letters/old']);
    expect(calls[0].body).not.toHaveProperty('passcode');
  });

  it('remembers the passcode in force after an update', async () => {
    respond = routes;
    const base = { remoteId: 'old', editToken: 'secret', sentAt: 1 };
    const kept = await sendLetter(
      { ...newLetter(), sent: { ...base, visibility: 'passcode', passcode: 'first' } },
      { visibility: 'passcode' },
    );
    expect(kept.passcode).toBe('first');

    const changed = await sendLetter(
      { ...newLetter(), sent: { ...base, visibility: 'passcode', passcode: 'first' } },
      { visibility: 'passcode', passcode: 'second' },
    );
    expect(changed.passcode).toBe('second');
    expect(calls[calls.length - 1].body).toMatchObject({ passcode: 'second' });

    const opened = await sendLetter(
      { ...newLetter(), sent: { ...base, visibility: 'passcode', passcode: 'first' } },
      { visibility: 'link' },
    );
    expect(opened).not.toHaveProperty('passcode');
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
