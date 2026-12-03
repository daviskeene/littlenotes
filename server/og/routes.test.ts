import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  E2EE_VERSION,
  KDF_MIN_ITERATIONS,
  derivePasscodeKeys,
  encryptLetterPayload,
  newEncryptionSalt,
} from '../../src/core/e2ee.js';
import { handleRequest } from '../handler.js';
import { metaKey } from '../letters.js';
import { makeEnv, snapshotWith, type TestEnv } from '../test-helpers.js';
import { handleOgImage } from './image-route.js';
import { CACHE, handleNotePage } from './page.js';
import { notePreview, previewVersion } from './preview.js';
import { escapeHtml, previewBlock, siteTags } from './tags.js';

let env: TestEnv;

beforeEach(async () => {
  env = await makeEnv();
});

afterEach(async () => {
  await env.cleanup();
});

const ORIGIN = 'https://notes.test';

const SHELL = `<!doctype html>
<html lang="en">
  <head>
    <meta name="theme-color" content="#FFFFFF" />
    <meta name="referrer" content="no-referrer" />
    ${previewBlock(siteTags(''))}
    <script type="module" src="/assets/index-abc123.js"></script>
  </head>
  <body><div id="root"></div></body>
</html>`;

function api(method: string, path: string, json?: unknown, token?: string): Promise<Response> {
  const headers: Record<string, string> = {};
  if (json !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  return handleRequest(
    new Request(`${ORIGIN}${path}`, { method, headers, body: json === undefined ? undefined : JSON.stringify(json) }),
    env,
  );
}

async function send(
  from: string,
  theme: string,
  visibility: 'link' | 'passcode' = 'link',
): Promise<{ id: string; editToken: string }> {
  const snapshot = { ...snapshotWith(), from, theme, title: 'Private title' };
  if (visibility === 'passcode') {
    const encryption = { version: E2EE_VERSION, salt: newEncryptionSalt(), iterations: KDF_MIN_ITERATIONS };
    const { authKey, encKey } = await derivePasscodeKeys('secret-pass', encryption);
    const created = (await (
      await api('POST', '/api/letters', { visibility: 'passcode', passcode: authKey, encryption })
    ).json()) as { id: string; editToken: string };
    const encryptedSnapshot = await encryptLetterPayload(encKey, created.id, {
      snapshot: { ...snapshot, theme: 'plain' },
      assetMap: {},
    });
    const response = await api(
      'PUT',
      `/api/letters/${created.id}`,
      {
        visibility: 'passcode',
        encryption,
        encryptedSnapshot,
        encryptedAssets: [],
        preview: { from, theme, sentAt: snapshot.sentAt },
      },
      created.editToken,
    );
    expect(response.status).toBe(200);
    return created;
  }
  const created = (await (await api('POST', '/api/letters', { visibility })).json()) as {
    id: string;
    editToken: string;
  };
  const response = await api('PUT', `/api/letters/${created.id}`, { snapshot, visibility }, created.editToken);
  expect(response.status).toBe(200);
  return created;
}

function page(path: string, init: RequestInit = {}): Promise<Response> {
  return handleNotePage(new Request(`${ORIGIN}${path}`, init), env, SHELL);
}

function image(path: string, init: RequestInit = {}): Promise<Response> {
  return handleOgImage(new Request(`${ORIGIN}${path}`, init), env);
}

function meta(html: string, key: string): string | undefined {
  const match = new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)" />`).exec(html);
  return match?.[1];
}

function pngSize(bytes: Uint8Array): { width: number; height: number } {
  const view = new DataView(bytes.buffer, bytes.byteOffset);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

describe('note page', () => {
  it('describes a link note with its sender, theme colour and versioned image', async () => {
    const { id } = await send('Maya', 'riso');
    const response = await page(`/n/${id}`, { headers: { 'User-Agent': 'facebookexternalhit/1.1' } });
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('Referrer-Policy')).toBe('no-referrer');
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex');
    expect(response.headers.get('Cache-Control')).toBe(CACHE.page);

    const html = await response.text();
    const version = previewVersion(notePreview('Maya', 'riso'));
    expect(meta(html, 'og:title')).toBe('Maya sent you a note');
    expect(meta(html, 'og:url')).toBe(`${ORIGIN}/n/${id}`);
    expect(meta(html, 'og:image')).toBe(`${ORIGIN}/api/og/${id}?v=${version}`);
    expect(meta(html, 'og:image:alt')).toBe('Maya sent you a note');
    expect(meta(html, 'twitter:card')).toBe('summary_large_image');
    expect(meta(html, 'theme-color')).toBe('#2044B8');
    expect(meta(html, 'robots')).toBe('noindex, nofollow');
    expect(meta(html, 'referrer')).toBe('no-referrer');
    expect(html).not.toContain('application/ld+json');
    expect(html).not.toContain('rel="canonical"');
    expect(html).not.toContain('/llms.txt');
    expect(html).toContain('<title>A note from Maya · Little Notes</title>');
    expect(html).toContain('/assets/index-abc123.js');
    expect(html).not.toContain('Private title');
    expect(html).not.toContain('Dear friend');
  });

  it('shows the same for a passcode note, which already shows its sender while closed', async () => {
    const { id } = await send('Ana', 'blush', 'passcode');
    const html = await (await page(`/n/${id}`)).text();
    expect(meta(html, 'og:title')).toBe('Ana sent you a note');
    expect(meta(html, 'robots')).toBe('noindex, nofollow');
    expect(html).not.toContain('application/ld+json');
    expect(html).not.toContain('Private title');
  });

  it('uses the anonymous heading when the writer gave no name', async () => {
    const { id } = await send('   ', 'plain');
    const html = await (await page(`/n/${id}`)).text();
    expect(meta(html, 'og:title')).toBe('Someone sent you a note');
    expect(html).toContain('<title>A note · Little Notes</title>');
  });

  it('escapes a hostile name', async () => {
    const { id } = await send('<script>alert(1)</script>" onload="x', 'plain');
    const html = await (await page(`/n/${id}`)).text();
    expect(html).not.toContain('<script>alert');
    expect(meta(html, 'og:title')).toBe(escapeHtml('<script>alert(1)</script>" onload="x sent you a note'));
  });

  it('reads the id from the rewrite’s query when reached at the function’s own path', async () => {
    const { id } = await send('Maya', 'pop');
    const html = await (await page(`/api/note?id=${id}`)).text();
    expect(meta(html, 'og:url')).toBe(`${ORIGIN}/n/${id}`);
  });

  it('takes the scheme from X-Forwarded-Proto', async () => {
    const { id } = await send('Maya', 'pop');
    const response = await handleNotePage(
      new Request(`http://notes.test/n/${id}`, { headers: { 'X-Forwarded-Proto': 'https' } }),
      env,
      SHELL,
    );
    expect(meta(await response.text(), 'og:url')).toBe(`https://notes.test/n/${id}`);
  });

  it('gives a missing, malformed or taken-down note the site’s tags and the app, not an error', async () => {
    const { id, editToken } = await send('Maya', 'riso');
    expect((await api('DELETE', `/api/letters/${id}`, undefined, editToken)).status).toBe(200);
    for (const path of [`/n/${id}`, '/n/AAAAAAAAAAAAAAAAAAAAAA', '/n/not-an-id', '/n/%E0%A4%A']) {
      const response = await page(path);
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(meta(html, 'og:title')).toBe('Little Notes');
      expect(meta(html, 'og:image')).toBe(`${ORIGIN}/og.png`);
      expect(meta(html, 'theme-color')).toBe('#FFFFFF');
      expect(meta(html, 'robots')).toBe('noindex, nofollow');
      expect(meta(html, 'referrer')).toBe('no-referrer');
      expect(html).not.toContain('application/ld+json');
      expect(html).not.toContain('rel="canonical"');
      expect(html).not.toContain('Maya');
      expect(html).toContain('<div id="root"></div>');
    }
  });

  it('treats a letter that was created but never sent as missing', async () => {
    const created = (await (await api('POST', '/api/letters', { visibility: 'link' })).json()) as { id: string };
    const html = await (await page(`/n/${created.id}`)).text();
    expect(meta(html, 'og:title')).toBe('Little Notes');
  });

  it('falls back to the snapshot for a letter whose metadata has no preview', async () => {
    const { id } = await send('Maya', 'grove');
    const stored = JSON.parse(new TextDecoder().decode((await env.storage.get(metaKey(id)))!.body));
    delete stored.preview;
    await env.storage.put(metaKey(id), JSON.stringify(stored), 'application/json');
    const html = await (await page(`/n/${id}`)).text();
    expect(meta(html, 'og:title')).toBe('Maya sent you a note');
    expect(meta(html, 'theme-color')).toBe('#5C6F5B');
  });

  it('answers HEAD with headers only and refuses other methods', async () => {
    const { id } = await send('Maya', 'plain');
    const head = await page(`/n/${id}`, { method: 'HEAD' });
    expect(head.status).toBe(200);
    expect(await head.text()).toBe('');
    expect((await page(`/n/${id}`, { method: 'POST' })).status).toBe(405);
  });

  it('serves the site’s tags uncached when storage fails', async () => {
    const { id } = await send('Maya', 'plain');
    await env.storage.put(metaKey(id), 'not json', 'application/json');
    const response = await page(`/n/${id}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe(CACHE.none);
    const html = await response.text();
    expect(meta(html, 'og:title')).toBe('Little Notes');
    expect(meta(html, 'robots')).toBe('noindex, nofollow');
    expect(html).not.toContain('application/ld+json');
  });
});

describe('preview image', () => {
  it('renders a 1200×630 PNG for a note at its current version', async () => {
    const { id } = await send('Maya', 'afterhours');
    const version = previewVersion(notePreview('Maya', 'afterhours'));
    const response = await image(`/api/og/${id}?v=${version}`);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('image/png');
    expect(response.headers.get('Cache-Control')).toBe(CACHE.image);
    expect(response.headers.get('X-Robots-Tag')).toBe('noindex');
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(pngSize(bytes)).toEqual({ width: 1200, height: 630 });
  }, 20_000);

  it('accepts the id from the rewrite’s query', async () => {
    const { id } = await send('Maya', 'plain');
    const version = previewVersion(notePreview('Maya', 'plain'));
    expect((await image(`/api/og?id=${id}&v=${version}`)).status).toBe(200);
  }, 20_000);

  it('sends an old or missing version to the current one without rendering', async () => {
    const { id } = await send('Maya', 'plain');
    const version = previewVersion(notePreview('Maya', 'plain'));
    for (const query of ['', '?v=stale']) {
      const response = await image(`/api/og/${id}${query}`);
      expect(response.status).toBe(302);
      expect(response.headers.get('Location')).toBe(`/api/og/${id}?v=${version}`);
      expect(response.headers.get('Cache-Control')).toBe(CACHE.none);
    }
  });

  it('changes version when the writer changes the name or theme', async () => {
    const { id, editToken } = await send('Maya', 'plain');
    const before = previewVersion(notePreview('Maya', 'plain'));
    const snapshot = { ...snapshotWith(), from: 'Maya L.', theme: 'pop' };
    await api('PUT', `/api/letters/${id}`, { snapshot, visibility: 'link' }, editToken);
    const html = await (await page(`/n/${id}`)).text();
    expect(meta(html, 'og:image')).not.toContain(before);
    expect(meta(html, 'og:image')).toContain(previewVersion(notePreview('Maya L.', 'pop')));
    expect((await image(`/api/og/${id}?v=${before}`)).status).toBe(302);
  });

  it('sends unknown, malformed and taken-down notes to the site image', async () => {
    const { id, editToken } = await send('Maya', 'plain');
    const version = previewVersion(notePreview('Maya', 'plain'));
    await api('DELETE', `/api/letters/${id}`, undefined, editToken);
    for (const path of [`/api/og/${id}?v=${version}`, '/api/og/AAAAAAAAAAAAAAAAAAAAAA?v=x', '/api/og/..%2F..%2Fetc', '/api/og/']) {
      const response = await image(path);
      expect(response.status).toBe(302);
      expect(response.headers.get('Location')).toBe('/og.png');
    }
  });

  it('answers HEAD without rendering', async () => {
    const { id } = await send('Maya', 'plain');
    const version = previewVersion(notePreview('Maya', 'plain'));
    const response = await image(`/api/og/${id}?v=${version}`, { method: 'HEAD' });
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toBe('image/png');
    expect(await response.text()).toBe('');
  });
});
