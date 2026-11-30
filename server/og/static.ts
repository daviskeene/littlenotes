import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { renderPng, siteElement } from './image.js';

/**
 * Writes the site's static images into `public/`:
 *
 *   og.png                 The link preview of every page that is not a note (see `siteTags` in `tags.ts`).
 *   apple-touch-icon.png   The home-screen icon: `public/favicon.svg` at 180px, its tile square, since iOS rounds the corners itself.
 *
 * Run with `npm run og:static` after changing the design, the description in
 * `src/copy.ts` or the favicon.
 */

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'public');
const TOUCH_ICON_SIZE = 180;

async function touchIcon(): Promise<Uint8Array> {
  const favicon = await readFile(path.join(PUBLIC, 'favicon.svg'), 'utf8');
  const square = favicon.replace('<rect width="64" height="64" rx="14"', '<rect width="64" height="64"');
  if (square === favicon) throw new Error('public/favicon.svg no longer has the tile this script squares off.');
  const src = `data:image/svg+xml;base64,${Buffer.from(square).toString('base64')}`;
  return renderPng({ type: 'img', props: { src, width: TOUCH_ICON_SIZE, height: TOUCH_ICON_SIZE } }, TOUCH_ICON_SIZE, TOUCH_ICON_SIZE);
}

await writeFile(path.join(PUBLIC, 'og.png'), await renderPng(siteElement()));
await writeFile(path.join(PUBLIC, 'apple-touch-icon.png'), await touchIcon());
