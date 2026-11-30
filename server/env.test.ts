import { describe, expect, it } from 'vitest';
import { devEnv, envFromVariables } from './env.js';
import { FileStorage } from './storage.js';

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
  });
});

describe('devEnv', () => {
  it('always uses the filesystem, even when R2 is configured', () => {
    expect(devEnv({ ...r2 }).storage).toBeInstanceOf(FileStorage);
  });
});
