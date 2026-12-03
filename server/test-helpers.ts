import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { AssetRef, LetterSnapshot } from '../src/core/model.js';
import type { Env } from './handler.js';
import { FileStorage } from './storage.js';

/** Test fixtures shared by the server test files. */

export interface TestEnv extends Env {
  root: string;
  storage: FileStorage;
  clock: { now: number };
  cleanup(): Promise<void>;
}

export async function makeEnv(): Promise<TestEnv> {
  const root = await mkdtemp(path.join(tmpdir(), 'notes-api-'));
  const clock = { now: 1_700_000_000_000 };
  return {
    root,
    storage: new FileStorage(root),
    tokenSecret: 'test-secret-that-is-long-enough-0123456789',
    clock,
    now: () => clock.now,
    cleanup: () => rm(root, { recursive: true, force: true }),
  };
}

export const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Bytes that start like a PNG, padded to `size` with `fill` so each call can produce distinct content. */
export function pngBytes(size = 64, fill = 1): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(size);
  bytes.set(PNG_SIGNATURE);
  bytes.fill(fill, PNG_SIGNATURE.length);
  return bytes;
}

export function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function assetFor(bytes: Uint8Array, mime = 'image/png'): AssetRef {
  return { hash: sha256(bytes), mime, bytes: bytes.byteLength, width: 10, height: 10 };
}

export function snapshotWith(assets: AssetRef[] = [], extraContent: unknown[] = []): LetterSnapshot {
  return {
    version: 1,
    title: 'Hello',
    from: 'Ana',
    body: {
      type: 'doc',
      content: [
        { type: 'paragraph', content: [{ type: 'text', text: 'Dear friend,' }] },
        ...assets.map((asset) => ({ type: 'letterImage', attrs: { hash: asset.hash, alt: '', width: 1 } })),
        ...(extraContent as LetterSnapshot['body'][]),
      ],
    },
    assets,
    sentAt: 1,
    soundtrack: null,
    theme: 'plain',
    opening: 'bloom',
  };
}
