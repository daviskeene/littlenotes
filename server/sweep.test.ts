import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { handleRequest } from './handler.js';
import { handleSweep, sweepUnfinalized, UNFINALIZED_TTL_MS } from './sweep.js';
import { makeEnv, pngBytes, sha256, snapshotWith, type TestEnv } from './test-helpers.js';

let env: TestEnv;

beforeEach(async () => {
  env = await makeEnv();
});

afterEach(async () => {
  await env.cleanup();
});

async function create(): Promise<{ id: string; editToken: string }> {
  const response = await handleRequest(
    new Request('http://notes.test/api/letters', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ visibility: 'link' }),
    }),
    env,
  );
  return (await response.json()) as { id: string; editToken: string };
}

async function uploadAndFinalize(id: string, editToken: string): Promise<void> {
  const auth = { Authorization: `Bearer ${editToken}` };
  await handleRequest(
    new Request(`http://notes.test/api/letters/${id}/assets/${sha256(pngBytes())}`, {
      method: 'PUT',
      headers: { ...auth, 'Content-Type': 'image/png' },
      body: pngBytes(),
    }),
    env,
  );
  await handleRequest(
    new Request(`http://notes.test/api/letters/${id}`, {
      method: 'PUT',
      headers: { ...auth, 'Content-Type': 'application/json' },
      body: JSON.stringify({ visibility: 'link', snapshot: snapshotWith() }),
    }),
    env,
  );
}

describe('sweepUnfinalized', () => {
  it('deletes only unfinalised letters older than a day, and orphaned objects', async () => {
    const stale = await create();
    await handleRequest(
      new Request(`http://notes.test/api/letters/${stale.id}/assets/${sha256(pngBytes())}`, {
        method: 'PUT',
        headers: { Authorization: `Bearer ${stale.editToken}`, 'Content-Type': 'image/png' },
        body: pngBytes(),
      }),
      env,
    );
    const sent = await create();
    await uploadAndFinalize(sent.id, sent.editToken);
    env.clock.now += UNFINALIZED_TTL_MS + 1;
    const fresh = await create();
    await env.storage.put(`letters/${'O'.repeat(22)}/assets/${'a'.repeat(64)}`, 'x', 'image/png');

    const result = await sweepUnfinalized(env.storage, env.clock.now);
    expect(result).toEqual({ deleted: [stale.id], orphaned: ['O'.repeat(22)] });
    expect(await env.storage.list(`letters/${stale.id}/`)).toEqual([]);
    expect(await env.storage.list(`letters/${'O'.repeat(22)}/`)).toEqual([]);
    expect(await env.storage.list(`letters/${sent.id}/`)).not.toEqual([]);
    expect(await env.storage.list(`letters/${fresh.id}/`)).not.toEqual([]);

    expect(await sweepUnfinalized(env.storage, env.clock.now)).toEqual({ deleted: [], orphaned: [] });
  });

  it('skips reading metadata for already-finalised letters and cleans up pending markers', async () => {
    const sent = await create();
    expect(await env.storage.list('pending/')).toEqual([`pending/${sent.id}`]);
    await uploadAndFinalize(sent.id, sent.editToken);
    expect(await env.storage.list('pending/')).toEqual([]);

    const reads: string[] = [];
    const spyingStorage = {
      get: (key: string) => {
        reads.push(key);
        return env.storage.get(key);
      },
      put: env.storage.put.bind(env.storage),
      putIfMatch: env.storage.putIfMatch.bind(env.storage),
      delete: env.storage.delete.bind(env.storage),
      list: env.storage.list.bind(env.storage),
    };
    expect(await sweepUnfinalized(spyingStorage, env.clock.now + UNFINALIZED_TTL_MS + 1)).toEqual({
      deleted: [],
      orphaned: [],
    });
    expect(reads).toEqual([]);
  });

  it('still sweeps a letter that crashed after writing snapshot.json but before setting finalizedAt', async () => {
    const crashed = await create();
    // Simulate a crash between writing snapshot.json and updating meta.json with finalizedAt.
    await env.storage.put(`letters/${crashed.id}/snapshot.json`, JSON.stringify(snapshotWith()), 'application/json');

    const result = await sweepUnfinalized(env.storage, env.clock.now + UNFINALIZED_TTL_MS + 1);
    expect(result).toEqual({ deleted: [crashed.id], orphaned: [] });
    expect(await env.storage.list(`letters/${crashed.id}/`)).toEqual([]);
    expect(await env.storage.list('pending/')).toEqual([]);
  });
});

describe('handleSweep', () => {
  it('requires the cron secret', async () => {
    const request = (auth?: string) =>
      new Request('http://notes.test/api/sweep', { headers: auth ? { Authorization: auth } : {} });
    expect((await handleSweep(request(), env.storage, 'cron-secret-value')).status).toBe(401);
    expect((await handleSweep(request('Bearer wrong'), env.storage, 'cron-secret-value')).status).toBe(401);
    expect((await handleSweep(request('Bearer '), env.storage, undefined)).status).toBe(401);
    const ok = await handleSweep(request('Bearer cron-secret-value'), env.storage, 'cron-secret-value');
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ ok: true, deleted: [], orphaned: [] });
  });
});
