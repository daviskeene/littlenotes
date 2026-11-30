import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { LIMITS, type LetterSnapshot } from '../src/core/model.js';
import {
  ACCESS_TOKEN_TTL_MS,
  LOCKOUT_WINDOW_MS,
  MAX_FAILURES,
  handleRequest,
} from './handler.js';
import { metaKey, snapshotKey } from './letters.js';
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

async function create(visibility: 'link' | 'passcode' = 'link', passcode?: string) {
  const response = await call('POST', '/api/letters', { json: { visibility, passcode } });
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

describe('passcode letters', () => {
  async function sentPasscodeLetter(passcode = 'open sesame') {
    const { id, editToken } = await create('passcode', passcode);
    const image = pngBytes();
    const asset = assetFor(image);
    await upload(id, editToken, image);
    const snapshot = snapshotWith([asset]);
    expect((await finalize(id, editToken, snapshot, 'passcode')).status).toBe(200);
    return { id, editToken, asset, image, snapshot };
  }

  it('shows only the sender until opened, then serves images with the token', async () => {
    const { id, asset, image, snapshot } = await sentPasscodeLetter();

    const locked = await call('GET', `/api/letters/${id}`);
    const lockedBody = await locked.json();
    expect(lockedBody).toEqual({ locked: true, from: 'Ana', theme: 'plain', sentAt: snapshot.sentAt });
    expect(JSON.stringify(lockedBody)).not.toContain('Dear friend');

    expect(await errorCode(await call('GET', `/api/letters/${id}/assets/${asset.hash}`))).toBe('forbidden');

    const opened = await open(id, 'open sesame');
    expect(opened.status).toBe(200);
    const { snapshot: received, accessToken } = (await opened.json()) as { snapshot: LetterSnapshot; accessToken: string };
    expect(received).toEqual(snapshot);

    const img = await call('GET', `/api/letters/${id}/assets/${asset.hash}?t=${encodeURIComponent(accessToken)}`);
    expect(img.status).toBe(200);
    expect(img.headers.get('Cache-Control')).toBe('private, max-age=31536000, immutable');
    expect(new Uint8Array(await img.arrayBuffer())).toEqual(image);

    const forged = `${accessToken.slice(0, -1)}${accessToken.endsWith('A') ? 'B' : 'A'}`;
    expect((await call('GET', `/api/letters/${id}/assets/${asset.hash}?t=${forged}`)).status).toBe(403);
  });

  it('rejects a wrong passcode', async () => {
    const { id } = await sentPasscodeLetter();
    const response = await open(id, 'not it');
    expect(response.status).toBe(401);
    expect(await errorCode(response)).toBe('wrong_passcode');
  });

  it('locks out after five wrong passcodes until the window passes', async () => {
    const { id } = await sentPasscodeLetter();
    for (let i = 0; i < MAX_FAILURES; i += 1) {
      expect(await errorCode(await open(id, `wrong ${i}`))).toBe('wrong_passcode');
      env.clock.now += 1000;
    }
    const locked = await open(id, 'open sesame');
    expect(locked.status).toBe(429);
    const body = (await locked.json()) as { error: { code: string; retryAfterSeconds: number } };
    expect(body.error.code).toBe('locked_out');
    const expected = Math.ceil((LOCKOUT_WINDOW_MS - MAX_FAILURES * 1000) / 1000);
    expect(body.error.retryAfterSeconds).toBe(expected);
    expect(locked.headers.get('Retry-After')).toBe(String(expected));

    env.clock.now += expected * 1000;
    expect((await open(id, 'open sesame')).status).toBe(200);
  });

  it('resets the failure count after a correct passcode', async () => {
    const { id } = await sentPasscodeLetter();
    for (let i = 0; i < MAX_FAILURES - 1; i += 1) await open(id, 'wrong');
    expect((await open(id, 'open sesame')).status).toBe(200);
    for (let i = 0; i < MAX_FAILURES - 1; i += 1) {
      expect(await errorCode(await open(id, 'wrong'))).toBe('wrong_passcode');
    }
    expect((await open(id, 'open sesame')).status).toBe(200);
  });

  it('starts a new window once the old one has passed', async () => {
    const { id } = await sentPasscodeLetter();
    for (let i = 0; i < MAX_FAILURES - 1; i += 1) await open(id, 'wrong');
    env.clock.now += LOCKOUT_WINDOW_MS;
    for (let i = 0; i < MAX_FAILURES - 1; i += 1) {
      expect(await errorCode(await open(id, 'wrong'))).toBe('wrong_passcode');
    }
    expect((await open(id, 'open sesame')).status).toBe(200);
  });

  it('expires access tokens', async () => {
    const { id, asset } = await sentPasscodeLetter();
    const { accessToken } = (await (await open(id, 'open sesame')).json()) as { accessToken: string };
    const path = `/api/letters/${id}/assets/${asset.hash}?t=${encodeURIComponent(accessToken)}`;
    env.clock.now += ACCESS_TOKEN_TTL_MS - 1;
    expect((await call('GET', path)).status).toBe(200);
    env.clock.now += 1;
    expect(await errorCode(await call('GET', path))).toBe('forbidden');
  });

  it('keeps the passcode when an update omits it and replaces it when one is given', async () => {
    const { id, editToken, asset, snapshot } = await sentPasscodeLetter();
    const { accessToken } = (await (await open(id, 'open sesame')).json()) as { accessToken: string };
    const path = `/api/letters/${id}/assets/${asset.hash}?t=${encodeURIComponent(accessToken)}`;

    expect((await finalize(id, editToken, snapshot, 'passcode')).status).toBe(200);
    expect((await open(id, 'open sesame')).status).toBe(200);
    expect((await call('GET', path)).status).toBe(200);

    expect((await finalize(id, editToken, snapshot, 'passcode', 'new secret')).status).toBe(200);
    expect(await errorCode(await open(id, 'open sesame'))).toBe('wrong_passcode');
    expect((await open(id, 'new secret')).status).toBe(200);
    // Tokens issued under the old passcode no longer load images.
    expect(await errorCode(await call('GET', path))).toBe('forbidden');
  });

  it('clears the passcode when switched to link', async () => {
    const { id, editToken, snapshot } = await sentPasscodeLetter();
    expect((await finalize(id, editToken, snapshot, 'link')).status).toBe(200);
    expect(await (await call('GET', `/api/letters/${id}`)).json()).toEqual({ locked: false, snapshot });
    expect(await errorCode(await finalize(id, editToken, snapshot, 'passcode'))).toBe('invalid');
    const meta = JSON.parse(new TextDecoder().decode((await env.storage.get(metaKey(id)))!.body));
    expect(meta.passcode).toBeNull();
  });

  it('requires a passcode of the minimum length', async () => {
    const short = await call('POST', '/api/letters', { json: { visibility: 'passcode', passcode: 'abc' } });
    expect(await errorCode(short)).toBe('invalid');
    const missing = await call('POST', '/api/letters', { json: { visibility: 'passcode' } });
    expect(await errorCode(missing)).toBe('invalid');
    expect(LIMITS.passcodeMinLength).toBe(4);
    expect((await call('POST', '/api/letters', { json: { visibility: 'passcode', passcode: 'abcd' } })).status).toBe(201);
  });

  it('never stores the passcode or edit token in the clear', async () => {
    const { id, editToken } = await create('passcode', 'open sesame');
    const raw = new TextDecoder().decode((await env.storage.get(metaKey(id)))!.body);
    expect(raw).not.toContain('open sesame');
    expect(raw).not.toContain(editToken);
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
    for (const visibility of ['link', 'passcode'] as const) {
      const { id, editToken } = await create(visibility, visibility === 'passcode' ? 'open sesame' : undefined);
      expect((await finalize(id, editToken, snapshotWith(), visibility)).status).toBe(200);
      // A snapshot written by a server from before the theme was retired.
      await env.storage.put(snapshotKey(id), JSON.stringify({ ...snapshotWith(), theme: 'night' }), 'application/json');
      const body = (await (await call('GET', `/api/letters/${id}`)).json()) as {
        theme?: string;
        snapshot?: LetterSnapshot;
      };
      expect(body.theme ?? body.snapshot?.theme, visibility).toBe('afterhours');
    }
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
