import { safeEqual } from './crypto.js';
import { BASE_HEADERS } from './http.js';
import { deleteLetter, metaKey, readMeta } from './letters.js';
import type { Storage } from './storage.js';

/** A letter that was created but never finalised is deleted once it is this old. */
export const UNFINALIZED_TTL_MS = 24 * 60 * 60 * 1000;

const LETTER_KEY = /^letters\/([A-Za-z0-9_-]{22})\//;

export interface SweepResult {
  /** Ids of letters removed because they were never finalised in time. */
  deleted: string[];
  /** Ids whose objects were removed because their metadata was missing. */
  orphaned: string[];
}

/**
 * Deletes letters that were reserved but never published within
 * UNFINALIZED_TTL_MS, along with any leftover objects of a letter whose
 * metadata is gone (for example after an interrupted delete). Safe to run
 * repeatedly or concurrently: each step only removes things that are already
 * eligible.
 */
export async function sweepUnfinalized(storage: Storage, now: number = Date.now()): Promise<SweepResult> {
  const ids = new Set<string>();
  const withMeta = new Set<string>();
  for (const key of await storage.list('letters/')) {
    const match = LETTER_KEY.exec(key);
    if (!match) continue;
    ids.add(match[1]);
    if (key === metaKey(match[1])) withMeta.add(match[1]);
  }

  const result: SweepResult = { deleted: [], orphaned: [] };
  for (const id of ids) {
    if (!withMeta.has(id)) {
      await deleteLetter(storage, id);
      result.orphaned.push(id);
      continue;
    }
    let meta;
    try {
      meta = await readMeta(storage, id);
    } catch (error) {
      // Unreadable metadata is left for a person to look at rather than deleted on a guess.
      console.error(`Sweep skipped letter ${id}`, error);
      continue;
    }
    if (!meta) {
      await deleteLetter(storage, id);
      result.orphaned.push(id);
    } else if (meta.finalizedAt === null && now - meta.createdAt > UNFINALIZED_TTL_MS) {
      await deleteLetter(storage, id);
      result.deleted.push(id);
    }
  }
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
