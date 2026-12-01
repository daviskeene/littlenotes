import { mkdir, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { AwsClient } from 'aws4fetch';

/**
 * Object storage behind the API. Keys are opaque slash-separated strings
 * such as `letters/{id}/meta.json`; the handler builds them only from ids and
 * hashes that already matched strict patterns, and every adapter checks them
 * again with `assertKey` before touching anything.
 */
export interface StoredObject {
  body: Uint8Array<ArrayBuffer>;
  contentType: string;
  /** Entity tag for conditional updates via `putIfMatch`. */
  etag?: string;
}

export interface Storage {
  /** The object at `key`, or null when there is none. */
  get(key: string): Promise<StoredObject | null>;
  /** Writes `body` at `key`, replacing any existing object. */
  put(key: string, body: Uint8Array<ArrayBuffer> | string, contentType: string): Promise<void>;
  /**
   * Conditionally replaces `key` only when its current `etag` still matches.
   * Returns `true` when written, or `false` when another write won first.
   */
  putIfMatch(key: string, body: Uint8Array<ArrayBuffer> | string, contentType: string, etag: string): Promise<boolean>;
  /** Removes the object at `key`; removing a missing key is not an error. */
  delete(key: string): Promise<void>;
  /** Every key that starts with `prefix`, in no particular order. */
  list(prefix: string): Promise<string[]>;
}

const SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9._-]*$/;

/**
 * Throws unless `key` is made of segments of letters, digits, `.`, `_` and
 * `-`, none starting with a dot. That rules out `..`, empty segments,
 * absolute paths and backslashes, so a key can never leave the storage root.
 */
export function assertKey(key: string): void {
  if (key.length === 0 || key.length > 512) throw new Error('Invalid storage key.');
  for (const segment of key.split('/')) {
    if (!SEGMENT.test(segment)) throw new Error('Invalid storage key.');
  }
}

/** A list prefix is a key, optionally ending in `/`. */
function assertPrefix(prefix: string): void {
  assertKey(prefix.endsWith('/') ? prefix.slice(0, -1) : prefix);
}

function toBytes(body: Uint8Array<ArrayBuffer> | string): Uint8Array<ArrayBuffer> {
  return typeof body === 'string' ? new TextEncoder().encode(body) : body;
}

/**
 * Stores objects as files under `root/objects/` with each content type in a
 * parallel file under `root/types/`, for development and tests. Writes go to a
 * temporary file and are renamed into place so a reader never sees half a file.
 */
function etagOf(bytes: Uint8Array): string {
  return `"${createHash('sha256').update(bytes).digest('hex')}"`;
}

export class FileStorage implements Storage {
  private readonly objects: string;
  private readonly types: string;
  private readonly locks = new Map<string, Promise<void>>();

  constructor(root: string) {
    const absolute = path.resolve(root);
    this.objects = path.join(absolute, 'objects');
    this.types = path.join(absolute, 'types');
  }

  private async withKeyLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const prev = this.locks.get(key) ?? Promise.resolve();
    let release!: () => void;
    const next = new Promise<void>((resolve) => {
      release = resolve;
    });
    const tail = prev.then(() => next);
    this.locks.set(key, tail);
    await prev;
    try {
      return await fn();
    } finally {
      release();
      if (this.locks.get(key) === tail) this.locks.delete(key);
    }
  }

  private resolve(base: string, key: string): string {
    assertKey(key);
    const target = path.resolve(base, ...key.split('/'));
    // assertKey already forbids traversal; this check keeps that true even if the pattern changes.
    if (!target.startsWith(base + path.sep)) throw new Error('Invalid storage key.');
    return target;
  }

  async get(key: string): Promise<StoredObject | null> {
    try {
      const raw = await readFile(this.resolve(this.objects, key));
      const body = new Uint8Array(raw);
      let contentType = 'application/octet-stream';
      try {
        contentType = await readFile(this.resolve(this.types, key), 'utf8');
      } catch {
        // An object written without its type file is still served, as a generic binary.
      }
      return { body, contentType, etag: etagOf(body) };
    } catch (error) {
      if (isMissing(error)) return null;
      throw error;
    }
  }

  async put(key: string, body: Uint8Array<ArrayBuffer> | string, contentType: string): Promise<void> {
    await this.withKeyLock(key, async () => {
      await atomicWrite(this.resolve(this.types, key), contentType);
      await atomicWrite(this.resolve(this.objects, key), toBytes(body));
    });
  }

  async putIfMatch(
    key: string,
    body: Uint8Array<ArrayBuffer> | string,
    contentType: string,
    etag: string,
  ): Promise<boolean> {
    return this.withKeyLock(key, async () => {
      const objectPath = this.resolve(this.objects, key);
      let current: Uint8Array;
      try {
        current = new Uint8Array(await readFile(objectPath));
      } catch (error) {
        if (isMissing(error)) return false;
        throw error;
      }
      if (etagOf(current) !== etag) return false;
      await atomicWrite(this.resolve(this.types, key), contentType);
      await atomicWrite(objectPath, toBytes(body));
      return true;
    });
  }

  async delete(key: string): Promise<void> {
    await rm(this.resolve(this.objects, key), { force: true });
    await rm(this.resolve(this.types, key), { force: true });
  }

  async list(prefix: string): Promise<string[]> {
    assertPrefix(prefix);
    // Walk only the directory the prefix names (or sits in), then filter by the full prefix.
    const slash = prefix.lastIndexOf('/');
    const dirKey = slash === -1 ? '' : prefix.slice(0, slash);
    const start = dirKey === '' ? this.objects : this.resolve(this.objects, dirKey);
    const keys: string[] = [];
    await walk(start, dirKey, keys);
    return keys.filter((key) => key.startsWith(prefix));
  }
}

async function walk(dir: string, keyPrefix: string, out: string[]): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (error) {
    if (isMissing(error)) return;
    throw error;
  }
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    const key = keyPrefix === '' ? entry.name : `${keyPrefix}/${entry.name}`;
    if (entry.isDirectory()) await walk(path.join(dir, entry.name), key, out);
    else if (entry.isFile()) out.push(key);
  }
}

async function atomicWrite(file: string, data: Uint8Array | string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temp = path.join(path.dirname(file), `.tmp-${randomBytes(8).toString('hex')}`);
  await writeFile(temp, data);
  await rename(temp, file);
}

function isMissing(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    (error.code === 'ENOENT' || error.code === 'ENOTDIR')
  );
}

export interface R2Config {
  accountId: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
}

/**
 * Cloudflare R2 through its S3-compatible API, with requests signed by
 * aws4fetch (SigV4, region `auto`). Only GetObject, PutObject, DeleteObject
 * and ListObjectsV2 are used.
 */
export class R2Storage implements Storage {
  private readonly client: AwsClient;
  private readonly base: string;
  private readonly fetchImpl: typeof fetch;

  constructor(config: R2Config, fetchImpl: typeof fetch = (input, init) => fetch(input, init)) {
    this.client = new AwsClient({
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
      service: 's3',
      region: 'auto',
    });
    this.base = `https://${config.accountId}.r2.cloudflarestorage.com/${encodeURIComponent(config.bucket)}`;
    this.fetchImpl = fetchImpl;
  }

  /**
   * Signs and sends one request, retrying twice on 5xx and 429. Every
   * operation used here is idempotent, so a retry cannot apply a change twice.
   */
  private async send(url: string, init: RequestInit): Promise<Response> {
    for (let attempt = 0; ; attempt += 1) {
      const response = await this.fetchImpl(await this.client.sign(url, init));
      if ((response.status < 500 && response.status !== 429) || attempt === 2) return response;
      await response.body?.cancel();
      await new Promise((resolve) => setTimeout(resolve, 100 * 2 ** attempt));
    }
  }

  private url(key: string): string {
    assertKey(key);
    return `${this.base}/${key.split('/').map(encodeURIComponent).join('/')}`;
  }

  async get(key: string): Promise<StoredObject | null> {
    const response = await this.send(this.url(key), { method: 'GET' });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`R2 GET failed with ${response.status}.`);
    const body = new Uint8Array(await response.arrayBuffer());
    const etag = response.headers.get('ETag') ?? undefined;
    return {
      body,
      contentType: response.headers.get('Content-Type') ?? 'application/octet-stream',
      ...(etag ? { etag } : {}),
    };
  }

  async put(key: string, body: Uint8Array<ArrayBuffer> | string, contentType: string): Promise<void> {
    const bytes = toBytes(body);
    const response = await this.send(this.url(key), {
      method: 'PUT',
      headers: { 'Content-Type': contentType, 'Content-Length': String(bytes.byteLength) },
      body: bytes,
    });
    if (!response.ok) throw new Error(`R2 PUT failed with ${response.status}.`);
  }

  async putIfMatch(
    key: string,
    body: Uint8Array<ArrayBuffer> | string,
    contentType: string,
    etag: string,
  ): Promise<boolean> {
    const bytes = toBytes(body);
    const response = await this.send(this.url(key), {
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(bytes.byteLength),
        'If-Match': etag,
      },
      body: bytes,
    });
    if (response.status === 412 || response.status === 404) return false;
    if (!response.ok) throw new Error(`R2 conditional PUT failed with ${response.status}.`);
    return true;
  }

  async delete(key: string): Promise<void> {
    const response = await this.send(this.url(key), { method: 'DELETE' });
    if (!response.ok && response.status !== 404) throw new Error(`R2 DELETE failed with ${response.status}.`);
  }

  async list(prefix: string): Promise<string[]> {
    assertPrefix(prefix);
    const keys: string[] = [];
    let token: string | null = null;
    do {
      const params = new URLSearchParams({ 'list-type': '2', prefix, 'max-keys': '1000' });
      if (token) params.set('continuation-token', token);
      const response = await this.send(`${this.base}?${params}`, { method: 'GET' });
      if (!response.ok) throw new Error(`R2 LIST failed with ${response.status}.`);
      const xml = await response.text();
      for (const match of xml.matchAll(/<Key>([^<]*)<\/Key>/g)) keys.push(decodeXml(match[1]));
      const truncated = /<IsTruncated>true<\/IsTruncated>/.test(xml);
      const next = /<NextContinuationToken>([^<]*)<\/NextContinuationToken>/.exec(xml);
      token = truncated && next ? decodeXml(next[1]) : null;
    } while (token);
    return keys;
  }
}

function decodeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Environment variables that choose and configure the storage adapter. */
export interface StorageVariables {
  R2_ACCOUNT_ID?: string;
  R2_ACCESS_KEY_ID?: string;
  R2_SECRET_ACCESS_KEY?: string;
  R2_BUCKET?: string;
  DATA_DIR?: string;
  NODE_ENV?: string;
  VERCEL?: string;
}

/**
 * R2 when all four R2 variables are set, otherwise the filesystem under
 * `DATA_DIR` (default `.data`). A deployed function has no durable disk, so
 * on Vercel or with NODE_ENV=production a missing R2 configuration is an
 * error rather than a silent fallback that would lose every letter.
 */
export function storageFromVariables(vars: StorageVariables): Storage {
  const { R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET } = vars;
  const r2 = [R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET];
  if (r2.every((value) => value)) {
    return new R2Storage({
      accountId: R2_ACCOUNT_ID!,
      accessKeyId: R2_ACCESS_KEY_ID!,
      secretAccessKey: R2_SECRET_ACCESS_KEY!,
      bucket: R2_BUCKET!,
    });
  }
  if (r2.some((value) => value)) {
    throw new Error('R2 is partly configured: set all of R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY and R2_BUCKET.');
  }
  if (vars.VERCEL || vars.NODE_ENV === 'production') {
    throw new Error('Production requires R2 storage; the filesystem adapter is for development only.');
  }
  return new FileStorage(vars.DATA_DIR || '.data');
}
