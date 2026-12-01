import { safeEqual } from './crypto.js';
import { BASE_HEADERS } from './http.js';
import { deleteLetter, metaKey, PENDING_PREFIX, pendingKey, readMeta, snapshotKey } from './letters.js';
import type { Storage } from './storage.js';

/** A letter that was created but never finalised is deleted once it is this old. */
export const UNFINALIZED_TTL_MS = 24 * 60 * 60 * 1000;

const LETTER_KEY = /^letters\/([A-Za-z0-9_-]{22})\//;
const PENDING_KEY = /^pending\/([A-Za-z0-9_-]{22})$/;
const CONCURRENCY = 10;

export interface SweepResult {
  /** Ids of letters removed because they were never finalised in time. */
  deleted: string[];
  /** Ids whose objects were removed because their metadata was missing. */
  orphaned: string[];
}

async function runPool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  let index = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (index < items.length) {
      const current = items[index];
      index += 1;
      await worker(current);
    }
  });
  await Promise.all(runners);
}

/**
 * Deletes letters that were reserved but never published within
 * UNFINALIZED_TTL_MS, along with any leftover objects of a letter whose
 * metadata is gone (for example after an interrupted delete).
 *
 * Published letters always have `snapshot.json`, so they are skipped straight
 * from the key listing without fetching their metadata — keeping sweep cost
 * proportional to unfinalised/orphaned letters rather than total published
 * letters. Safe to run repeatedly or concurrently.
 */
export async function sweepUnfinalized(storage: Storage, now: number = Date.now()): Promise<SweepResult> {
  const [pendingKeys, letterKeys] = await Promise.all([storage.list(PENDING_PREFIX), storage.list('letters/')]);

  const ids = new Set<string>();
  const withMeta = new Set<string>();
  const withSnapshot = new Set<string>();
  const pendingIds = new Set<string>();

  for (const key of pendingKeys) {
    const match = PENDING_KEY.exec(key);
    if (match) pendingIds.add(match[1]);
  }
  for (const key of letterKeys) {
    const match = LETTER_KEY.exec(key);
    if (!match) continue;
    const id = match[1];
    ids.add(id);
    if (key === metaKey(id)) withMeta.add(id);
    else if (key === snapshotKey(id)) withSnapshot.add(id);
  }

  const result: SweepResult = { deleted: [], orphaned: [] };

  // Delete dangling pending markers whose letter has no objects left in storage.
  const orphanMarkers = [...pendingIds].filter((id) => !ids.has(id));
  await runPool(orphanMarkers, CONCURRENCY, (id) => storage.delete(pendingKey(id)));

  // Inspect any letter that still carries a pending marker (including one that
  // crashed between writing snapshot.json and setting finalizedAt in meta.json),
  // any letter missing snapshot.json, or any letter missing meta.json.
  // Normally published letters have snapshot.json and no pending marker, so
  // they are skipped straight from the listing without reading metadata.
  const candidates = [...ids].filter((id) => pendingIds.has(id) || !withSnapshot.has(id) || !withMeta.has(id));
  await runPool(candidates, CONCURRENCY, async (id) => {
    if (!withMeta.has(id)) {
      await deleteLetter(storage, id);
      result.orphaned.push(id);
      return;
    }
    let meta;
    try {
      meta = await readMeta(storage, id);
    } catch (error) {
      // Unreadable metadata is left for a person to look at rather than deleted on a guess.
      console.error(`Sweep skipped letter ${id}`, error);
      return;
    }
    if (!meta) {
      await deleteLetter(storage, id);
      result.orphaned.push(id);
    } else if (meta.finalizedAt !== null) {
      // Letter finished publishing before a crash left its pending marker behind.
      if (pendingIds.has(id)) await storage.delete(pendingKey(id));
    } else if (now - meta.createdAt > UNFINALIZED_TTL_MS) {
      await deleteLetter(storage, id);
      result.deleted.push(id);
    }
  });

  return result;
}

/**
 * The scheduled endpoint around `sweepUnfinalized`. Vercel sends
 * `Authorization: Bearer $CRON_SECRET` with each scheduled request; anything
 * else, or a deployment without CRON_SECRET, gets 401.
 */
export async function handleSweep(
  request: Request,
  storage: Storage,
  cronSecret: string | undefined,
  now: number = Date.now(),
): Promise<Response> {
  const headers = { ...BASE_HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  const given = request.headers.get('Authorization') ?? '';
  if (!cronSecret || !safeEqual(given, `Bearer ${cronSecret}`)) {
    return new Response(JSON.stringify({ error: { code: 'forbidden', message: 'Unauthorized.' } }), {
      status: 401,
      headers,
    });
  }
  if (request.method !== 'GET' && request.method !== 'POST') {
    return new Response(JSON.stringify({ error: { code: 'invalid', message: 'Use GET.' } }), { status: 405, headers });
  }
  const result = await sweepUnfinalized(storage, now);
  return new Response(JSON.stringify({ ok: true, ...result }), { status: 200, headers });
}
