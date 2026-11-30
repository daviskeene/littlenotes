import { randomBytes } from 'node:crypto';
import type { Env } from './handler.js';
import { FileStorage, storageFromVariables, type StorageVariables } from './storage.js';

export interface ServerVariables extends StorageVariables {
  TOKEN_SECRET?: string;
  CRON_SECRET?: string;
}

const MIN_SECRET_LENGTH = 32;

function isProduction(vars: ServerVariables): boolean {
  return Boolean(vars.VERCEL) || vars.NODE_ENV === 'production';
}

/**
 * The handler environment for a deployment: storage chosen by
 * `storageFromVariables` and a TOKEN_SECRET of at least 32 characters, both
 * required in production. Throws instead of starting half-configured.
 */
export function envFromVariables(vars: ServerVariables): Env {
  const storage = storageFromVariables(vars);
  const secret = vars.TOKEN_SECRET ?? '';
  if (secret.length < MIN_SECRET_LENGTH) {
    if (isProduction(vars)) throw new Error(`TOKEN_SECRET must be set to at least ${MIN_SECRET_LENGTH} characters.`);
    return { storage, tokenSecret: devSecret() };
  }
  return { storage, tokenSecret: secret };
}

/**
 * The environment for `vite dev` and `vite preview`: always the filesystem
 * under DATA_DIR (default `.data`), whatever R2 variables are present, so
 * local work never touches the production bucket.
 */
export function devEnv(vars: ServerVariables): Env {
  const secret = vars.TOKEN_SECRET && vars.TOKEN_SECRET.length >= MIN_SECRET_LENGTH ? vars.TOKEN_SECRET : devSecret();
  return { storage: new FileStorage(vars.DATA_DIR || '.data'), tokenSecret: secret };
}

let generated: string | null = null;

/** A random secret for this process, so development works with no configuration; tokens end when it restarts. */
function devSecret(): string {
  generated ??= randomBytes(32).toString('base64url');
  return generated;
}
