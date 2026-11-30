import { LIMITS } from '../core/model';

/**
 * Turns a dropped or pasted file into the bytes a letter stores.
 *
 * Every still image is decoded and drawn onto a canvas, then encoded as WebP
 * (JPEG where the browser cannot encode WebP). Redrawing is what strips EXIF
 * data, including location, and it applies the photo's orientation so the
 * result needs no metadata. Encoding steps down in quality, then in size,
 * until the result fits `LIMITS.imageBytes`. Animated GIFs are kept byte for
 * byte, since redrawing would keep only their first frame.
 */

export interface PreparedImage {
  blob: Blob;
  width: number;
  height: number;
}

export type PrepareResult =
  | { ok: true; image: PreparedImage }
  | { ok: false; reason: 'unsupported' | 'tooLarge' };

/** Longest edge, in pixels, an image is stored at. */
export const MAX_EDGE = 2000;

/** Encoding attempts in order: the first that fits the limit wins. */
export const ENCODE_STEPS: readonly { maxEdge: number; quality: number }[] = [
  { maxEdge: MAX_EDGE, quality: 0.86 },
  { maxEdge: MAX_EDGE, quality: 0.76 },
  { maxEdge: 1600, quality: 0.76 },
  { maxEdge: 1600, quality: 0.66 },
  { maxEdge: 1280, quality: 0.66 },
  { maxEdge: 1024, quality: 0.6 },
];

/** Size of `width` × `height` scaled down, never up, so its longest edge is at most `maxEdge`. */
export function fitWithin(width: number, height: number, maxEdge: number): { width: number; height: number } {
  const scale = Math.min(1, maxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * True when `bytes` is a GIF with more than one frame. Walks the GIF block
 * structure rather than searching for marker bytes, which also occur inside
 * compressed image data.
 */
export function isAnimatedGif(bytes: Uint8Array): boolean {
  const header = String.fromCharCode(...bytes.subarray(0, 6));
  if (header !== 'GIF87a' && header !== 'GIF89a') return false;
  let pos = 13;
  const flags = bytes[10];
  if (flags & 0x80) pos += 3 * (1 << ((flags & 0x07) + 1));

  const skipSubBlocks = () => {
    while (pos < bytes.length) {
      const size = bytes[pos];
      pos += 1;
      if (size === 0) return;
      pos += size;
    }
  };

  let frames = 0;
  while (pos < bytes.length) {
    const block = bytes[pos];
    if (block === 0x2c) {
      frames += 1;
      if (frames > 1) return true;
      const localFlags = bytes[pos + 9];
      pos += 10;
      if (localFlags & 0x80) pos += 3 * (1 << ((localFlags & 0x07) + 1));
      pos += 1;
      skipSubBlocks();
    } else if (block === 0x21) {
      pos += 2;
      skipSubBlocks();
    } else {
      return false;
    }
  }
  return false;
}

function looksLikeImage(file: File): boolean {
  if (file.type.startsWith('image/')) return true;
  // Some systems hand over HEIC and other photos with no type at all.
  return file.type === '' && /\.(heic|heif|avif|jpe?g|png|gif|webp)$/i.test(file.name);
}

/** The orientation-corrected bitmap for `file`, or null when this browser cannot decode it. */
async function decode(file: File): Promise<ImageBitmap | HTMLImageElement | null> {
  try {
    return await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // Some browsers decode formats in <img> that createImageBitmap refuses.
  }
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    return img.naturalWidth > 0 ? img : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}

function sourceSize(source: ImageBitmap | HTMLImageElement): { width: number; height: number } {
  return source instanceof HTMLImageElement
    ? { width: source.naturalWidth, height: source.naturalHeight }
    : { width: source.width, height: source.height };
}

/** Canvas-encodes `source` at `size`, or null when the canvas could not produce an image. */
function encode(
  source: ImageBitmap | HTMLImageElement,
  size: { width: number; height: number },
  type: 'image/webp' | 'image/jpeg',
  quality: number,
): Promise<Blob | null> {
  const canvas = document.createElement('canvas');
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext('2d');
  if (!context) return Promise.resolve(null);
  if (type === 'image/jpeg') {
    // JPEG has no transparency; paper colour keeps transparent areas from turning black.
    context.fillStyle = '#FAF9F5';
    context.fillRect(0, 0, size.width, size.height);
  }
  context.imageSmoothingQuality = 'high';
  context.drawImage(source, 0, 0, size.width, size.height);
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
}

let webpSupport: Promise<boolean> | null = null;

/** Whether this browser's canvas can encode WebP; Safari before 17 silently returns PNG instead. */
function canEncodeWebp(): Promise<boolean> {
  if (!webpSupport) {
    const canvas = document.createElement('canvas');
    canvas.width = 1;
    canvas.height = 1;
    webpSupport = new Promise((resolve) =>
      canvas.toBlob((blob) => resolve(blob?.type === 'image/webp'), 'image/webp', 0.8),
    );
  }
  return webpSupport;
}

export async function prepareImage(file: File): Promise<PrepareResult> {
  if (!looksLikeImage(file)) return { ok: false, reason: 'unsupported' };

  if (file.type === 'image/gif') {
    const bytes = new Uint8Array(await file.arrayBuffer());
    if (isAnimatedGif(bytes)) {
      if (file.size > LIMITS.imageBytes) return { ok: false, reason: 'tooLarge' };
      const source = await decode(file);
      if (!source) return { ok: false, reason: 'unsupported' };
      const { width, height } = sourceSize(source);
      if ('close' in source) source.close();
      return { ok: true, image: { blob: new Blob([bytes], { type: 'image/gif' }), width, height } };
    }
  }

  const source = await decode(file);
  if (!source) return { ok: false, reason: 'unsupported' };
  try {
    const natural = sourceSize(source);
    const type = (await canEncodeWebp()) ? 'image/webp' : 'image/jpeg';
    for (const step of ENCODE_STEPS) {
      const size = fitWithin(natural.width, natural.height, step.maxEdge);
      const blob = await encode(source, size, type, step.quality);
      if (!blob) return { ok: false, reason: 'unsupported' };
      if (blob.size <= LIMITS.imageBytes) return { ok: true, image: { blob, ...size } };
    }
    return { ok: false, reason: 'tooLarge' };
  } finally {
    if ('close' in source) source.close();
  }
}
