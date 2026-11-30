import type { JSONContent } from '@tiptap/core';
import { IMAGE_ATTRS, IMAGE_NODE, isAssetHash, type AssetRef } from '../core/model';

/**
 * Keeps `Letter.assets` in step with the body. The body is the truth: an
 * image is part of the letter exactly when an image node references its hash.
 */

/** Every image hash the document references, once each, in document order. */
export function imageHashes(doc: JSONContent): string[] {
  const seen = new Set<string>();
  const visit = (node: JSONContent, depth: number) => {
    if (depth > 64) return;
    if (node.type === IMAGE_NODE) {
      const hash = node.attrs?.[IMAGE_ATTRS.hash];
      if (isAssetHash(hash)) seen.add(hash);
    }
    for (const child of node.content ?? []) visit(child, depth + 1);
  };
  visit(doc, 0);
  return [...seen];
}

/**
 * The asset list for `doc`: one entry for each referenced hash that `known`
 * describes, in document order. `known` holds every asset the writer has used
 * in this letter, including ones since removed, so an undo that brings an
 * image back also brings back its entry.
 */
export function assetsForBody(doc: JSONContent, known: ReadonlyMap<string, AssetRef>): AssetRef[] {
  const assets: AssetRef[] = [];
  for (const hash of imageHashes(doc)) {
    const asset = known.get(hash);
    if (asset) assets.push(asset);
  }
  return assets;
}

/** True when both lists name the same assets in the same order. */
export function sameAssets(a: readonly AssetRef[], b: readonly AssetRef[]): boolean {
  return a.length === b.length && a.every((asset, i) => asset.hash === b[i].hash);
}
