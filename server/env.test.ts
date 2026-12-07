import { describe, expect, it } from 'vitest';
import { devEnv, envFromVariables } from './env.js';
import { MemoryOpenCounter, UpstashOpenCounter } from './opens.js';
import { UpstashRateLimiter } from './rate-limit.js';
import { FileStorage } from './storage.js';
import { CloudflareTurnstile } from './turnstile.js';

const r2 = { R2_ACCOUNT_ID: 'acc', R2_ACCESS_KEY_ID: 'key', R2_SECRET_ACCESS_KEY: 'secret', R2_BUCKET: 'notes' };
const secret = 's'.repeat(32);

describe('envFromVariables', () => {
  it('requires a long TOKEN_SECRET in production', () => {
    expect(() => envFromVariables({ ...r2, VERCEL: '1' })).toThrow(/TOKEN_SECRET/);
    expect(() => envFromVariables({ ...r2, VERCEL: '1', TOKEN_SECRET: 'short' })).toThrow(/TOKEN_SECRET/);
    expect(envFromVariables({ ...r2, VERCEL: '1', TOKEN_SECRET: secret }).tokenSecret).toBe(secret);
  });

  it('runs with no configuration in development', () => {
    const env = envFromVariables({});
    expect(env.storage).toBeInstanceOf(FileStorage);
    expect(env.tokenSecret.length).toBeGreaterThanOrEqual(32);
    expect(env.rateLimiter).toBeUndefined();
    expect(env.openCounter).toBeUndefined();
    expect(env.turnstile).toBeUndefined();
  });

  it('wires Upstash Redis and Turnstile when configured and rejects partial Redis config', () => {
    expect(() => envFromVariables({ UPSTASH_REDIS_REST_URL: 'https://redis.upstash.io' })).toThrow(/partly/);
    expect(() => envFromVariables({ KV_REST_API_URL: 'https://redis.upstash.io' })).toThrow(/partly/);
    const env = envFromVariables({
      UPSTASH_REDIS_REST_URL: 'https://redis.upstash.io',
      UPSTASH_REDIS_REST_TOKEN: 'tok',
      TURNSTILE_SECRET_KEY: 'ts-secret',
    });
    expect(env.rateLimiter).toBeInstanceOf(UpstashRateLimiter);
    expect(env.openCounter).toBeInstanceOf(UpstashOpenCounter);
    expect(env.turnstile).toBeInstanceOf(CloudflareTurnstile);

    // Vercel Marketplace's Upstash integration injects KV_REST_API_* names.
    const kvEnv = envFromVariables({
      KV_REST_API_URL: 'https://redis.upstash.io',
      KV_REST_API_TOKEN: 'tok',
    });
    expect(kvEnv.rateLimiter).toBeInstanceOf(UpstashRateLimiter);
    expect(kvEnv.openCounter).toBeInstanceOf(UpstashOpenCounter);
  });
});

describe('devEnv', () => {
  it('always uses the filesystem and an in-memory open counter, even when R2 is configured', () => {
    const env = devEnv({ ...r2 });
    expect(env.storage).toBeInstanceOf(FileStorage);
    expect(env.openCounter).toBeInstanceOf(MemoryOpenCounter);
  });
});
