import { getAsset, localAssetResolver } from '../core/drafts';

/** Widest a card's photo is drawn, in device pixels: a 280px card on a 2x screen. */
const THUMB_WIDTH = 560;

const thumbs = new Map<string, Promise<string>>();
/** Thumbnails already made, so a card drawn again shows its photo on its first frame. */
const ready = new Map<string, string>();

/** The card-sized URL for `hash` if it has been made already this page load. */
export function readyThumbnail(hash: string): string | undefined {
  return ready.get(hash);
}

/**
 * Draws a stored photo at card size once and caches it as an object URL for
 * the life of the page, so a gallery of full-size photos decodes only small
 * images. Falls back to the stored photo itself where the browser cannot
 * resize while decoding.
 */
async function makeThumb(hash: string): Promise<string> {
  const blob = await getAsset(hash);
  if (!blob) throw new Error(`No stored image for ${hash}.`);
  try {
    const probe = await createImageBitmap(blob);
    const scale = Math.min(1, THUMB_WIDTH / probe.width);
    const width = Math.max(1, Math.round(probe.width * scale));
    const height = Math.max(1, Math.round(probe.height * scale));
    probe.close();
    if (scale === 1) return await localAssetResolver(hash);
    const bitmap = await createImageBitmap(blob, { resizeWidth: width, resizeHeight: height, resizeQuality: 'medium' });
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('No 2D context.');
    context.drawImage(bitmap, 0, 0);
    bitmap.close();
    const small = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.82));
    if (!small) throw new Error('Could not encode the thumbnail.');
    return URL.createObjectURL(small);
  } catch {
    return localAssetResolver(hash);
  }
}

/** A card-sized object URL for the stored photo `hash`. Rejects when no photo is stored. */
export function thumbnailUrl(hash: string): Promise<string> {
  let pending = thumbs.get(hash);
  if (!pending) {
    pending = makeThumb(hash);
    pending.then((url) => ready.set(hash, url), () => undefined);
    // A failure is not cached, so a photo restored later from a backup can still show.
    pending.catch(() => thumbs.delete(hash));
    thumbs.set(hash, pending);
  }
  return pending;
}
