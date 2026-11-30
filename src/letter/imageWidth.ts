/** Narrowest a photo may be made, as a fraction of the text column. */
export const MIN_IMAGE_WIDTH = 0.2;

/** A stored or typed width as a usable fraction of the column, falling back to full width. */
export function clampImageWidth(value: unknown): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.min(1, Math.max(MIN_IMAGE_WIDTH, Math.round(n * 1000) / 1000));
}
