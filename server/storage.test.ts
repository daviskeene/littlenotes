import { readdir } from 'node:fs/promises';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FileStorage, R2Storage, assertKey, storageFromVariables } from './storage.js';
import { makeEnv, type TestEnv } from './test-helpers.js';

let env: TestEnv;

beforeEach(async () => {
  env = await makeEnv();
});

afterEach(async () => {
  await env.cleanup();
});

describe('FileStorage', () => {
  it('round-trips objects with their content type and etag', async () => {
    await env.storage.put('letters/a/meta.json', '{"x":1}', 'application/json');
    await env.storage.put('letters/a/assets/ff', new Uint8Array([1, 2, 3]), 'image/png');
    const obj = await env.storage.get('letters/a/assets/ff');
    expect(obj).toMatchObject({
      body: new Uint8Array([1, 2, 3]),
      contentType: 'image/png',
    });
    expect(obj?.etag).toBeTruthy();
    expect(new TextDecoder().decode((await env.storage.get('letters/a/meta.json'))!.body)).toBe('{"x":1}');
    expect(await env.storage.get('letters/a/missing')).toBeNull();
  });

  it('supports conditional putIfMatch and rejects stale etags', async () => {
    await env.storage.put('letters/a/meta.json', '{"count":0}', 'application/json');
    const first = (await env.storage.get('letters/a/meta.json'))!;
    expect(await env.storage.putIfMatch('letters/a/meta.json', '{"count":1}', 'application/json', first.etag!)).toBe(
      true,
    );
    // Reusing the old etag fails atomically.
    expect(await env.storage.putIfMatch('letters/a/meta.json', '{"count":2}', 'application/json', first.etag!)).toBe(
      false,
    );
    expect(new TextDecoder().decode((await env.storage.get('letters/a/meta.json'))!.body)).toBe('{"count":1}');
  });

  it('lists by prefix and deletes', async () => {
    await env.storage.put('letters/a/meta.json', '{}', 'application/json');
    await env.storage.put('letters/a/assets/ff', '1', 'image/png');
    await env.storage.put('letters/ab/meta.json', '{}', 'application/json');
    expect((await env.storage.list('letters/a/')).sort()).toEqual(['letters/a/assets/ff', 'letters/a/meta.json']);
    expect((await env.storage.list('letters/a')).sort()).toEqual([
      'letters/a/assets/ff',
      'letters/a/meta.json',
      'letters/ab/meta.json',
    ]);
    expect(await env.storage.list('nothing/')).toEqual([]);
    await env.storage.delete('letters/a/assets/ff');
    await env.storage.delete('letters/a/assets/ff');
    expect(await env.storage.list('letters/a/')).toEqual(['letters/a/meta.json']);
  });

  it('refuses keys that could escape the root', async () => {
    for (const key of ['../x', 'a/../../x', '/etc/passwd', 'a//b', 'a/.hidden', 'a\\b', '', 'a/b/', '..']) {
      expect(() => assertKey(key), key).toThrow();
      await expect(env.storage.put(key, 'x', 'text/plain'), key).rejects.toThrow();
      await expect(env.storage.get(key), key).rejects.toThrow();
    }
    await expect(env.storage.list('../')).rejects.toThrow();
    expect(await readdir(env.root)).toEqual([]);
  });
});

describe('storageFromVariables', () => {
  const r2 = { R2_ACCOUNT_ID: 'acc', R2_ACCESS_KEY_ID: 'key', R2_SECRET_ACCESS_KEY: 'secret', R2_BUCKET: 'notes' };

  it('uses the filesystem in development and R2 when configured', () => {
    expect(storageFromVariables({ DATA_DIR: env.root })).toBeInstanceOf(FileStorage);
    expect(storageFromVariables({ ...r2, VERCEL: '1' })).toBeInstanceOf(R2Storage);
  });

  it('refuses to run in production without R2', () => {
    expect(() => storageFromVariables({ VERCEL: '1' })).toThrow(/R2/);
    expect(() => storageFromVariables({ NODE_ENV: 'production' })).toThrow(/R2/);
    expect(() => storageFromVariables({ R2_BUCKET: 'notes' })).toThrow(/partly/);
  });
});

describe('R2Storage', () => {
  it('signs S3 requests against the account endpoint and parses listings', async () => {
    const seen: { method: string; url: string; auth: string | null; type: string | null }[] = [];
    const fake: typeof fetch = async (input, init) => {
      const request = new Request(input, init);
      seen.push({
        method: request.method,
        url: request.url,
        auth: request.headers.get('Authorization'),
        type: request.headers.get('Content-Type'),
      });
      const url = new URL(request.url);
      if (url.searchParams.get('list-type') === '2') {
        const page = url.searchParams.get('continuation-token')
          ? '<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>letters/a/b&amp;c</Key></Contents></ListBucketResult>'
          : '<ListBucketResult><IsTruncated>true</IsTruncated><Contents><Key>letters/a/meta.json</Key></Contents><NextContinuationToken>t1</NextContinuationToken></ListBucketResult>';
        return new Response(page, { status: 200 });
      }
      if (request.method === 'GET') {
        return url.pathname.endsWith('/missing')
          ? new Response('', { status: 404 })
          : new Response(new Uint8Array([7]), {
              status: 200,
              headers: { 'Content-Type': 'image/png', ETag: '"etag-1"' },
            });
      }
      if (request.method === 'PUT' && request.headers.get('If-Match') === '"stale"') {
        return new Response('', { status: 412 });
      }
      return new Response(request.method === 'DELETE' ? null : '', { status: request.method === 'DELETE' ? 204 : 200 });
    };
    const storage = new R2Storage(
      { accountId: 'acc', accessKeyId: 'AKID', secretAccessKey: 'secret', bucket: 'notes' },
      fake,
    );

    await storage.put('letters/a/assets/ff', new Uint8Array([7]), 'image/png');
    expect(seen[0]).toMatchObject({
      method: 'PUT',
      url: 'https://acc.r2.cloudflarestorage.com/notes/letters/a/assets/ff',
      type: 'image/png',
    });
    expect(seen[0].auth).toMatch(/^AWS4-HMAC-SHA256 Credential=AKID\/\d{8}\/auto\/s3\/aws4_request/);
    expect(await storage.get('letters/a/assets/ff')).toEqual({
      body: new Uint8Array([7]),
      contentType: 'image/png',
      etag: '"etag-1"',
    });
    expect(await storage.putIfMatch('letters/a/meta.json', '{}', 'application/json', '"etag-1"')).toBe(true);
    expect(await storage.putIfMatch('letters/a/meta.json', '{}', 'application/json', '"stale"')).toBe(false);
    expect(await storage.get('letters/a/missing')).toBeNull();
    await storage.delete('letters/a/assets/ff');
    expect(await storage.list('letters/')).toEqual(['letters/a/meta.json', 'letters/a/b&c']);
    await expect(storage.get('../x')).rejects.toThrow();
  });
});
