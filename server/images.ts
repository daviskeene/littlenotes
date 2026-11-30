/** Image types the API stores and serves. Anything else is refused at upload. */
export const IMAGE_TYPES = ['image/webp', 'image/jpeg', 'image/png', 'image/gif', 'image/avif'] as const;

export type ImageType = (typeof IMAGE_TYPES)[number];

export function isImageType(value: string): value is ImageType {
  return (IMAGE_TYPES as readonly string[]).includes(value);
}

/** The media type from a Content-Type header, lowercased and without parameters. */
export function mediaType(header: string | null): string {
  return (header ?? '').split(';')[0].trim().toLowerCase();
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

/**
 * True when the leading bytes are the signature of `type`, so a file declared
 * as an image really starts like one. AVIF is an ISO-BMFF file whose `ftyp`
 * box names `avif` or `avis` as its major or a compatible brand.
 */
export function matchesSignature(type: ImageType, bytes: Uint8Array): boolean {
  switch (type) {
    case 'image/png':
      return [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a].every((byte, i) => bytes[i] === byte);
    case 'image/jpeg':
      return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    case 'image/gif': {
      const header = ascii(bytes, 0, 6);
      return header === 'GIF87a' || header === 'GIF89a';
    }
    case 'image/webp':
      return ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP';
    case 'image/avif': {
      if (bytes.length < 16 || ascii(bytes, 4, 4) !== 'ftyp') return false;
      const boxSize = ((bytes[0] << 24) | (bytes[1] << 16) | (bytes[2] << 8) | bytes[3]) >>> 0;
      const end = Math.min(boxSize, bytes.length, 256);
      const brands = [ascii(bytes, 8, 4)];
      for (let offset = 16; offset + 4 <= end; offset += 4) brands.push(ascii(bytes, offset, 4));
      return brands.includes('avif') || brands.includes('avis');
    }
  }
}
