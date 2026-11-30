import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';

/** A letter id: 128 bits from the CSPRNG, base64url without padding (22 characters). */
export function newLetterId(): string {
  return randomBytes(16).toString('base64url');
}

/** The only shape a letter id may take before it is used in a storage key. */
export const LETTER_ID_PATTERN = /^[A-Za-z0-9_-]{22}$/;

/** An edit token: 256 bits from the CSPRNG, base64url without padding (43 characters). */
export function newEditToken(): string {
  return randomBytes(32).toString('base64url');
}

/** Lowercase hex SHA-256. Edit tokens are stored only in this form. */
export function sha256Hex(data: Uint8Array | string): string {
  return createHash('sha256').update(data).digest('hex');
}

/** Compares two strings in time that depends only on their lengths. */
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

/**
 * scrypt cost parameters. N=2^15 with r=8 takes 32 MiB and tens of
 * milliseconds per guess, which together with the lockout makes online
 * guessing slow while keeping an honest open fast.
 */
const SCRYPT = { N: 1 << 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 } as const;
const KEY_LENGTH = 32;

export interface PasscodeHash {
  /** base64 scrypt output. */
  hash: string;
  /** base64 per-letter random salt. */
  salt: string;
}

function derive(passcode: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(passcode.normalize('NFC'), salt, KEY_LENGTH, SCRYPT, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

export async function hashPasscode(passcode: string): Promise<PasscodeHash> {
  const salt = randomBytes(16);
  const key = await derive(passcode, salt);
  return { hash: key.toString('base64'), salt: salt.toString('base64') };
}

export async function verifyPasscode(passcode: string, stored: PasscodeHash): Promise<boolean> {
  const expected = Buffer.from(stored.hash, 'base64');
  const key = await derive(passcode, Buffer.from(stored.salt, 'base64'));
  return key.length === expected.length && timingSafeEqual(key, expected);
}

/**
 * Access tokens let a reader who gave the right passcode load that letter's
 * images. They are stateless: `{expiresAt}.{passcodeVersion}.{mac}` where the
 * MAC is HMAC-SHA256 over the letter id, the passcode version and the expiry.
 * Changing the passcode bumps the version, which invalidates every token
 * issued under the old one.
 */
export function signAccessToken(secret: string, id: string, passcodeVersion: number, expiresAt: number): string {
  return `${expiresAt}.${passcodeVersion}.${accessMac(secret, id, passcodeVersion, expiresAt)}`;
}

export function verifyAccessToken(
  secret: string,
  token: string,
  id: string,
  passcodeVersion: number,
  now: number,
): boolean {
  const match = /^(\d{1,16})\.(\d{1,10})\.([A-Za-z0-9_-]{43})$/.exec(token);
  if (!match) return false;
  const expiresAt = Number(match[1]);
  const version = Number(match[2]);
  const expected = accessMac(secret, id, version, expiresAt);
  // Check the MAC first and in constant time, then the fields it vouches for.
  if (!safeEqual(match[3], expected)) return false;
  return version === passcodeVersion && expiresAt > now;
}

function accessMac(secret: string, id: string, passcodeVersion: number, expiresAt: number): string {
  return createHmac('sha256', secret).update(`access\n${id}\n${passcodeVersion}\n${expiresAt}`).digest('base64url');
}
