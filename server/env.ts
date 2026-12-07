import { randomBytes } from 'node:crypto';
import type { Env } from './handler.js';
import { MemoryOpenCounter, UpstashOpenCounter } from './opens.js';
import { UpstashRateLimiter, type UpstashConfig } from './rate-limit.js';
import { FileStorage, storageFromVariables, type StorageVariables } from './storage.js';
import { CloudflareTurnstile, type TurnstileVerifier } from './turnstile.js';

export interface ServerVariables extends StorageVariables {
  TOKEN_SECRET?: string;
  CRON_SECRET?: string;
  UPSTASH_REDIS_REST_URL?: string;
  UPSTASH_REDIS_REST_TOKEN?: string;
  KV_REST_API_URL?: string;
  KV_REST_API_TOKEN?: string;
  TURNSTILE_SECRET_KEY?: string;
}

const MIN_SECRET_LENGTH = 32;

function isProduction(vars: ServerVariables): boolean {
  return Boolean(vars.VERCEL) || vars.NODE_ENV === 'production';
}

function upstashConfigFromVariables(vars: ServerVariables): UpstashConfig | undefined {
  const url = vars.UPSTASH_REDIS_REST_URL || vars.KV_REST_API_URL;
  const token = vars.UPSTASH_REDIS_REST_TOKEN || vars.KV_REST_API_TOKEN;
  if (url && token) {
    return { url, token };
  }
  if (url || token) {
    throw new Error(
      'Upstash Redis is partly configured: set both UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN (or KV_REST_API_URL and KV_REST_API_TOKEN).',
    );
  }
  return undefined;
}

function turnstileFromVariables(vars: ServerVariables): TurnstileVerifier | undefined {
  return vars.TURNSTILE_SECRET_KEY ? new CloudflareTurnstile(vars.TURNSTILE_SECRET_KEY) : undefined;
}

/**
 * The handler environment for a deployment: storage chosen by
 * `storageFromVariables` and a TOKEN_SECRET of at least 32 characters, both
 * required in production. Upstash Redis and Cloudflare Turnstile are enabled
 * whenever their environment variables are present. Throws instead of starting
 * half-configured.
 */
export function envFromVariables(vars: ServerVariables): Env {
  const storage = storageFromVariables(vars);
  const upstash = upstashConfigFromVariables(vars);
  const rateLimiter = upstash ? new UpstashRateLimiter(upstash) : undefined;
  const openCounter = upstash ? new UpstashOpenCounter(upstash) : undefined;
  const turnstile = turnstileFromVariables(vars);
  const secret = vars.TOKEN_SECRET ?? '';
  if (secret.length < MIN_SECRET_LENGTH) {
    if (isProduction(vars)) throw new Error(`TOKEN_SECRET must be set to at least ${MIN_SECRET_LENGTH} characters.`);
    return {
      storage,
      tokenSecret: devSecret(),
      ...(rateLimiter ? { rateLimiter } : {}),
      ...(openCounter ? { openCounter } : {}),
      ...(turnstile ? { turnstile } : {}),
    };
  }
  return {
    storage,
    tokenSecret: secret,
    ...(rateLimiter ? { rateLimiter } : {}),
    ...(openCounter ? { openCounter } : {}),
    ...(turnstile ? { turnstile } : {}),
  };
}

/**
 * The environment for `vite dev` and `vite preview`: always the filesystem
 * under DATA_DIR (default `.data`) and an in-memory open counter, whatever R2
 * or Upstash variables are present, so local work never touches production.
 */
export function devEnv(vars: ServerVariables): Env {
  const secret = vars.TOKEN_SECRET && vars.TOKEN_SECRET.length >= MIN_SECRET_LENGTH ? vars.TOKEN_SECRET : devSecret();
  return {
    storage: new FileStorage(vars.DATA_DIR || '.data'),
    tokenSecret: secret,
    openCounter: new MemoryOpenCounter(),
  };
}

let generated: string | null = null;

/** A random secret for this process, so development works with no configuration; tokens end when it restarts. */
function devSecret(): string {
  generated ??= randomBytes(32).toString('base64url');
  return generated;
}
