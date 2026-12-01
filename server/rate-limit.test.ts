import { describe, expect, it } from 'vitest';
import { MemoryRateLimiter, UpstashRateLimiter, clientIp, clientIpKey } from './rate-limit.js';

describe('MemoryRateLimiter', () => {
  it('enforces fixed-window limits and resets after expiry', async () => {
    let now = 1_000_000;
    const limiter = new MemoryRateLimiter(() => now);

    expect((await limiter.consume('k', 2, 10_000)).allowed).toBe(true);
    expect((await limiter.consume('k', 2, 10_000)).allowed).toBe(true);
    const blocked = await limiter.consume('k', 2, 10_000);
    expect(blocked.allowed).toBe(false);
    expect(blocked.retryAfterSeconds).toBe(10);

    now += 10_000;
    expect((await limiter.consume('k', 2, 10_000)).allowed).toBe(true);
  });

  it('locks out passcode attempts atomically and backs off exponentially across repeated lockouts', async () => {
    let now = 1_000_000;
    const limiter = new MemoryRateLimiter(() => now);
    const windowMs = 15 * 60 * 1000;

    // 1st lockout: 5 allowed, 6th blocked for 1x (15 min)
    for (let i = 0; i < 5; i += 1) {
      expect((await limiter.reservePasscodeAttempt('id1', 5, windowMs)).allowed).toBe(true);
    }
    const firstLock = await limiter.reservePasscodeAttempt('id1', 5, windowMs);
    expect(firstLock.allowed).toBe(false);
    expect(firstLock.retryAfterSeconds).toBe(15 * 60);

    // After 15 min, 2nd lockout backs off to 4x (60 min)
    now += windowMs;
    for (let i = 0; i < 5; i += 1) {
      expect((await limiter.reservePasscodeAttempt('id1', 5, windowMs)).allowed).toBe(true);
    }
    const secondLock = await limiter.reservePasscodeAttempt('id1', 5, windowMs);
    expect(secondLock.allowed).toBe(false);
    expect(secondLock.retryAfterSeconds).toBe(60 * 60);

    // Reset clears both failure window and backoff strikes
    await limiter.resetPasscodeAttempts('id1');
    for (let i = 0; i < 5; i += 1) {
      expect((await limiter.reservePasscodeAttempt('id1', 5, windowMs)).allowed).toBe(true);
    }
    const afterReset = await limiter.reservePasscodeAttempt('id1', 5, windowMs);
    expect(afterReset.allowed).toBe(false);
    expect(afterReset.retryAfterSeconds).toBe(15 * 60);
  });
});

describe('UpstashRateLimiter', () => {
  it('sends atomic EVAL and DEL commands over the REST API', async () => {
    const calls: { url: string; auth: string | null; body: unknown[] }[] = [];
    const responses: unknown[] = [[1, 60_000], [3, 45_000], [1, 900_000], [0, 899_100], 2];
    const fake: typeof fetch = async (input, init) => {
      const req = new Request(input, init);
      calls.push({
        url: req.url,
        auth: req.headers.get('Authorization'),
        body: JSON.parse(await req.text()) as unknown[],
      });
      return new Response(JSON.stringify({ result: responses.shift() }), { status: 200 });
    };

    const limiter = new UpstashRateLimiter({ url: 'https://redis.upstash.io/', token: 'tok' }, fake);
    expect(await limiter.consume('notes:create:abc', 2, 60_000)).toEqual({ allowed: true, retryAfterSeconds: 60 });
    expect(await limiter.consume('notes:create:abc', 2, 60_000)).toEqual({ allowed: false, retryAfterSeconds: 45 });
    expect(await limiter.reservePasscodeAttempt('letter1', 5, 900_000)).toEqual({ allowed: true, retryAfterSeconds: 900 });
    expect(await limiter.reservePasscodeAttempt('letter1', 5, 900_000)).toEqual({ allowed: false, retryAfterSeconds: 900 });
    await limiter.resetPasscodeAttempts('letter1');

    expect(calls[0].url).toBe('https://redis.upstash.io/');
    expect(calls[0].auth).toBe('Bearer tok');
    expect(calls[0].body[0]).toBe('EVAL');
    expect(calls[4].body).toEqual(['DEL', 'notes:pf:letter1', 'notes:ps:letter1']);
  });
});

describe('clientIp helpers', () => {
  it('prefers x-real-ip, falls back to first x-forwarded-for, and hashes without exposing raw IP', () => {
    const req1 = new Request('http://notes.test/', { headers: { 'x-real-ip': '203.0.113.5' } });
    const req2 = new Request('http://notes.test/', { headers: { 'x-forwarded-for': '203.0.113.5, 10.0.0.1' } });
    const req3 = new Request('http://notes.test/');

    expect(clientIp(req1)).toBe('203.0.113.5');
    expect(clientIp(req2)).toBe('203.0.113.5');
    expect(clientIp(req3)).toBeUndefined();

    const k1 = clientIpKey(req1, 'secret');
    const k2 = clientIpKey(req2, 'secret');
    expect(k1).toBe(k2);
    expect(k1).not.toContain('203.0.113.5');
    expect(clientIpKey(req3, 'secret')).toBeNull();
  });
});
