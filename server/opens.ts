import type { UpstashConfig } from './rate-limit.js';

/**
 * Per-letter envelope open counter backed by Upstash Redis over its HTTP REST
 * API (zero extra dependencies), plus an in-memory implementation for local
 * development and tests.
 *
 * Counts are keyed only by letter id; short repeat-open debouncing uses a
 * hashed visitor key that expires automatically, so raw IP addresses are never
 * stored in Redis.
 */

/** Repeat opens from the same visitor within this window are ignored. */
export const OPEN_DEBOUNCE_MS = 5 * 60 * 1000;

export interface OpenCounter {
  /**
   * Records one envelope open for `letterId`. When `visitorKey` is present,
   * repeat opens from the same visitor within `debounceMs` are ignored.
   * Returns true when the counter was incremented.
   */
  recordOpen(letterId: string, visitorKey: string | null, debounceMs?: number): Promise<boolean>;
  /** Returns the recorded open count for `letterId` (0 when none yet). */
  getOpens(letterId: string): Promise<number>;
  /** Returns recorded open counts for `letterIds` in one batch lookup. */
  getOpensMany(letterIds: readonly string[]): Promise<Record<string, number>>;
  /** Removes the counter for `letterId` when a letter is taken down. */
  deleteOpens(letterId: string): Promise<void>;
}

const opensKey = (letterId: string): string => `notes:opens:${letterId}`;
const debounceKey = (letterId: string, visitorKey: string): string => `notes:od:${letterId}:${visitorKey}`;

const RECORD_OPEN_LUA = `
if redis.call('SET', KEYS[2], '1', 'PX', ARGV[1], 'NX') then
  redis.call('INCR', KEYS[1])
  return 1
end
return 0
`;

function parseCount(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  if (typeof value === 'string') {
    const parsed = Number.parseInt(value, 10);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  }
  return 0;
}

/** Upstash Redis REST client for envelope open counts using plain `fetch`. */
export class UpstashOpenCounter implements OpenCounter {
  private readonly url: string;
  private readonly token: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: UpstashConfig, fetchImpl: typeof fetch = (input, init) => fetch(input, init)) {
    this.url = config.url.replace(/\/+$/, '');
    this.token = config.token;
    this.fetchImpl = fetchImpl;
  }

  private async command(args: (string | number)[]): Promise<unknown> {
    const response = await this.fetchImpl(this.url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(args),
    });
    if (!response.ok) throw new Error(`Upstash Redis failed with ${response.status}.`);
    const body = (await response.json()) as { result?: unknown; error?: string };
    if (body.error) throw new Error(`Upstash Redis error: ${body.error}`);
    return body.result;
  }

  async recordOpen(letterId: string, visitorKey: string | null, debounceMs: number = OPEN_DEBOUNCE_MS): Promise<boolean> {
    if (!visitorKey) {
      await this.command(['INCR', opensKey(letterId)]);
      return true;
    }
    const result = await this.command([
      'EVAL',
      RECORD_OPEN_LUA,
      2,
      opensKey(letterId),
      debounceKey(letterId, visitorKey),
      debounceMs,
    ]);
    return Number(result) === 1;
  }

  async getOpens(letterId: string): Promise<number> {
    return parseCount(await this.command(['GET', opensKey(letterId)]));
  }

  async getOpensMany(letterIds: readonly string[]): Promise<Record<string, number>> {
    if (letterIds.length === 0) return {};
    const values = (await this.command(['MGET', ...letterIds.map(opensKey)])) as unknown[];
    const counts: Record<string, number> = {};
    for (let i = 0; i < letterIds.length; i += 1) {
      counts[letterIds[i]] = parseCount(Array.isArray(values) ? values[i] : undefined);
    }
    return counts;
  }

  async deleteOpens(letterId: string): Promise<void> {
    await this.command(['DEL', opensKey(letterId)]);
  }
}

/** Deterministic in-memory OpenCounter for tests and local development. */
export class MemoryOpenCounter implements OpenCounter {
  private readonly counts = new Map<string, number>();
  private readonly debounces = new Map<string, number>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  async recordOpen(letterId: string, visitorKey: string | null, debounceMs: number = OPEN_DEBOUNCE_MS): Promise<boolean> {
    const time = this.now();
    if (visitorKey) {
      const key = debounceKey(letterId, visitorKey);
      const expiresAt = this.debounces.get(key);
      if (expiresAt !== undefined && time < expiresAt) return false;
      // Keep the debounce table tidy in long-running dev sessions.
      if (this.debounces.size > 1000) {
        for (const [k, exp] of this.debounces) {
          if (time >= exp) this.debounces.delete(k);
        }
      }
      this.debounces.set(key, time + debounceMs);
    }
    this.counts.set(letterId, (this.counts.get(letterId) ?? 0) + 1);
    return true;
  }

  async getOpens(letterId: string): Promise<number> {
    return this.counts.get(letterId) ?? 0;
  }

  async getOpensMany(letterIds: readonly string[]): Promise<Record<string, number>> {
    const result: Record<string, number> = {};
    for (const id of letterIds) {
      result[id] = this.counts.get(id) ?? 0;
    }
    return result;
  }

  async deleteOpens(letterId: string): Promise<void> {
    this.counts.delete(letterId);
    const prefix = `notes:od:${letterId}:`;
    for (const key of this.debounces.keys()) {
      if (key.startsWith(prefix)) this.debounces.delete(key);
    }
  }
}
