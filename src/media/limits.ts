import { LIMITS, type AssetRef } from '../core/model';

/**
 * Whether one more image fits in a letter. Checked when an image is added, so
 * a letter that could be written can always be sent: the send path enforces
 * the same `LIMITS` on the same numbers.
 */

/**
 * Room kept free for the letter's text beyond what it holds now, so a writer
 * who fills the letter with photos can still finish writing it. A long letter
 * of plain prose is well under this.
 */
export const TEXT_HEADROOM_BYTES = 64 * 1024;

/** Generous size of one `AssetRef` entry in the snapshot JSON. */
const ASSET_ENTRY_BYTES = 256;

export type Admission = 'ok' | 'imageTooLarge' | 'letterFull';

export interface AdmissionInput {
  /** Assets the letter references now. */
  assets: readonly AssetRef[];
  /** The image about to be added. */
  incoming: Pick<AssetRef, 'hash' | 'bytes'>;
  /** Size of the letter's snapshot JSON as it stands. */
  documentBytes: number;
}

export function admitImage({ assets, incoming, documentBytes }: AdmissionInput): Admission {
  if (incoming.bytes > LIMITS.imageBytes) return 'imageTooLarge';
  // The same photo placed twice is stored and uploaded once.
  if (assets.some((asset) => asset.hash === incoming.hash)) return 'ok';
  if (assets.length + 1 > LIMITS.imagesPerLetter) return 'letterFull';
  const imageBytes = assets.reduce((sum, asset) => sum + asset.bytes, 0) + incoming.bytes;
  const total = imageBytes + documentBytes + ASSET_ENTRY_BYTES + TEXT_HEADROOM_BYTES;
  return total > LIMITS.letterBytes ? 'letterFull' : 'ok';
}

/** UTF-8 size of a value's JSON, the measure the send path and the server use. */
export function jsonBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}
