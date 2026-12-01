import { sha256Hex } from './crypto.js';

/**
 * Atomic rate limiting and passcode lockout backed by Upstash Redis over its
 * HTTP REST API (no extra dependencies), plus an in-memory implementation for
 * tests.
 *
 * Every counter is incremented atomically *before* expensive work such as
 * `scrypt` or R2 writes, so concurrent bursts cannot slip past limits.
 */

export interface LimitResult {
  allowed: boolean;
  /** Whole seconds until the caller may try again when `allowed` is false. */
  retryAfterSeconds: number;
}

export interface RateLimiter {
  /** Consumes one slot in a fixed window for `key` (e.g. an IP bucket). */
  consume(key: string, limit: number, windowMs: number): Promise<LimitResult>;
  /**
   * Atomically reserves one passcode guess for `letterId` before `scrypt` runs.
   * Repeated lockouts within 24 hours back off exponentially (1x, 4x, 24x).
   */
  reservePasscodeAttempt(letterId: string, maxFailures: number, baseWindowMs: number): Promise<LimitResult>;
  /** Clears failure and backoff state for `letterId` after a valid open or passcode change. */
  resetPasscodeAttempts(letterId: string): Promise<void>;
}

/** Per-IP limits enforced when a RateLimiter is active. */
export const IP_LIMITS = {
  createPerHour: 20,
  createWindowMs: 60 * 60 * 1000,
  openPerWindow: 30,
  openWindowMs: 15 * 60 * 1000,
} as const;

const STRIKE_TTL_MS = 24 * 60 * 60 * 1000;

const CONSUME_LUA = `
local count = redis.call('INCR', KEYS[1])
if count == 1 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  return {count, tonumber(ARGV[1])}
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], ARGV[1])
  ttl = tonumber(ARGV[1])
end
return {count, ttl}
`;

const RESERVE_PASSCODE_LUA = `
local max = tonumber(ARGV[1])
local base = tonumber(ARGV[2])
local strikeTtl = tonumber(ARGV[3])
local count = tonumber(redis.call('GET', KEYS[1]) or '0')
if count >= max then
  local ttl = redis.call('PTTL', KEYS[1])
  if ttl > 0 then
    return {0, ttl}
  end
end
local next = redis.call('INCR', KEYS[1])
if next == 1 then
  redis.call('PEXPIRE', KEYS[1], base)
  return {1, base}
end
if next >= max then
  local strikes = redis.call('INCR', KEYS[2])
  redis.call('PEXPIRE', KEYS[2], strikeTtl)
  local mult = 1
  if strikes == 2 then mult = 4 elseif strikes >= 3 then mult = 24 end
  local window = base * mult
  redis.call('PEXPIRE', KEYS[1], window)
  if next > max then
    return {0, window}
  end
  return {1, window}
end
local ttl = redis.call('PTTL', KEYS[1])
if ttl < 0 then
  redis.call('PEXPIRE', KEYS[1], base)
  ttl = base
end
return {1, ttl}
`;

export interface UpstashConfig {
  url: string;
  token: string;
}

/** Upstash Redis REST client using plain `fetch`. */
export class UpstashRateLimiter implements RateLimiter {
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

  async consume(key: string, limit: number, windowMs: number): Promise<LimitResult> {
    const result = (await this.command(['EVAL', CONSUME_LUA, 1, key, windowMs])) as [number, number];
    const count = Number(result?.[0] ?? 0);
    const ttlMs = Number(result?.[1] ?? windowMs);
    return {
      allowed: count <= limit,
      retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)),
    };
  }

  async reservePasscodeAttempt(letterId: string, maxFailures: number, baseWindowMs: number): Promise<LimitResult> {
    const result = (await this.command([
      'EVAL',
      RESERVE_PASSCODE_LUA,
      2,
      `notes:pf:${letterId}`,
      `notes:ps:${letterId}`,
      maxFailures,
      baseWindowMs,
      STRIKE_TTL_MS,
    ])) as [number, number];
    const allowed = Number(result?.[0] ?? 0) === 1;
    const ttlMs = Number(result?.[1] ?? baseWindowMs);
    return {
      allowed,
      retryAfterSeconds: Math.max(1, Math.ceil(ttlMs / 1000)),
    };
  }

  async resetPasscodeAttempts(letterId: string): Promise<void> {
    await this.command(['DEL', `notes:pf:${letterId}`, `notes:ps:${letterId}`]);
  }
}

/** Deterministic in-memory RateLimiter for tests and single-process development. */
export class MemoryRateLimiter implements RateLimiter {
  private readonly windows = new Map<string, { count: number; expiresAt: number }>();
  private readonly strikes = new Map<string, { count: number; expiresAt: number }>();

  constructor(private readonly now: () => number = () => Date.now()) {}

  async consume(key: string, limit: number, windowMs: number): Promise<LimitResult> {
    const time = this.now();
    const existing = this.windows.get(key);
    if (!existing || time >= existing.expiresAt) {
      this.windows.set(key, { count: 1, expiresAt: time + windowMs });
      return { allowed: 1 <= limit, retryAfterSeconds: Math.max(1, Math.ceil(windowMs / 1000)) };
    }
    existing.count += 1;
    return {
      allowed: existing.count <= limit,
      retryAfterSeconds: Math.max(1, Math.ceil((existing.expiresAt - time) / 1000)),
    };
  }

  async reservePasscodeAttempt(letterId: string, maxFailures: number, baseWindowMs: number): Promise<LimitResult> {
    const time = this.now();
    const pfKey = `notes:pf:${letterId}`;
    const existing = this.windows.get(pfKey);
    if (existing && existing.count >= maxFailures && time < existing.expiresAt) {
      return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((existing.expiresAt - time) / 1000)) };
    }
    if (!existing || time >= existing.expiresAt) {
      const next = { count: 1, expiresAt: time + baseWindowMs };
      this.windows.set(pfKey, next);
      return { allowed: true, retryAfterSeconds: Math.max(1, Math.ceil(baseWindowMs / 1000)) };
    }
    existing.count += 1;
    if (existing.count >= maxFailures) {
      const prevStrike = this.strikes.get(letterId);
      const strikeCount = prevStrike && time < prevStrike.expiresAt ? prevStrike.count + 1 : 1;
      this.strikes.set(letterId, { count: strikeCount, expiresAt: time + STRIKE_TTL_MS });
      const mult = strikeCount === 1 ? 1 : strikeCount === 2 ? 4 : 24;
      const window = baseWindowMs * mult;
      existing.expiresAt = time + window;
      return {
        allowed: existing.count <= maxFailures,
        retryAfterSeconds: Math.max(1, Math.ceil(window / 1000)),
      };
    }
    return { allowed: true, retryAfterSeconds: Math.max(1, Math.ceil((existing.expiresAt - time) / 1000)) };
  }

  async resetPasscodeAttempts(letterId: string): Promise<void> {
    this.windows.delete(`notes:pf:${letterId}`);
    this.strikes.delete(letterId);
  }
}

/**
 * Extracts the caller's IP from Vercel / reverse-proxy headers and hashes it
 * with `tokenSecret` so raw IP addresses are never stored in Redis.
 */
export function clientIpKey(request: Request, tokenSecret: string): string | null {
  const real = request.headers.get('x-real-ip')?.trim();
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  const ip = real || forwarded;
  if (!ip) return null;
  return sha256Hex(`ip\n${tokenSecret}\n${ip}`).slice(0, 32);
}

/** Returns the raw client IP for services like Turnstile that accept `remoteip`. */
export function clientIp(request: Request): string | undefined {
  const real = request.headers.get('x-real-ip')?.trim();
  const forwarded = request.headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return real || forwarded || undefined;
}
