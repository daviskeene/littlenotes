import { parseSnapshot } from '../../src/core/model.js';
import { copy } from '../../src/copy.js';
import { LETTER_ID_PATTERN } from '../crypto.js';
import { readMeta, snapshotKey } from '../letters.js';
import type { Storage } from '../storage.js';
import { headline, notePreview, pageTitle, previewVersion, type NotePreview } from './preview.js';
import { IMAGE_HEIGHT, IMAGE_WIDTH, injectTags, siteTags, type PageTags } from './tags.js';

/**
 * The two routes behind link previews, as web-standard handlers shared by
 * the Vercel functions in `api/` and the dev plugin:
 *
 *   GET /n/:id           The app's HTML with the note's preview tags in its head (here).
 *   GET /api/og/:id?v=   The note's preview image (`image-route.ts`).
 *
 * Both read only the letter's small `meta.json` (or, for a letter whose
 * metadata has no `preview`, its snapshot), and both answer a missing,
 * unpublished or taken-down note with the site's own preview rather than an
 * error, so the client still loads and shows its not-found state.
 */

export const OG_IMAGE_PREFIX = '/api/og/';

/** Headers every preview response carries; the page's match the `/n/` rule in vercel.json. */
export const PRIVATE_LINK_HEADERS = {
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex',
  'X-Content-Type-Options': 'nosniff',
} as const;

/**
 * Cache rules. A note's page may sit in the CDN for a minute, so a note that
 * is taken down stops naming its sender within a minute, while a burst of
 * unfurls and opens is still served from the edge; browsers always revalidate.
 * An image's URL carries the version of what it shows, so a cached image is
 * never stale while the note is up; five minutes bounds how long one outlives
 * a take-down. Redirects and failures are not cached at all.
 */
export const CACHE = {
  page: 'public, max-age=0, s-maxage=60',
  image: 'public, max-age=300, s-maxage=300',
  none: 'no-store',
} as const;

export interface PreviewEnv {
  storage: Storage;
}

/**
 * The preview of a published letter, or null when there is none to show:
 * an id of the wrong shape, a letter that does not exist or was taken down,
 * or one never published.
 */
export async function loadPreview(storage: Storage, id: string): Promise<NotePreview | null> {
  if (!LETTER_ID_PATTERN.test(id)) return null;
  const meta = await readMeta(storage, id);
  if (!meta || meta.finalizedAt === null) return null;
  if (meta.preview) return notePreview(meta.preview.from, meta.preview.theme);
  if (meta.encryption) return null;
  const object = await storage.get(snapshotKey(id));
  if (!object) return null;
  const snapshot = parseSnapshot(JSON.parse(new TextDecoder().decode(object.body)));
  return snapshot ? notePreview(snapshot.from, snapshot.theme) : null;
}

/**
 * The scheme and host the request was made to, as the client saw them. The
 * host is the request's own (on Vercel, only a domain of this deployment
 * reaches the function); the scheme comes from `X-Forwarded-Proto`, which
 * Vercel sets, because the function itself is reached over plain HTTP.
 */
export function publicOrigin(request: Request): string {
  const url = new URL(request.url);
  const forwarded = request.headers.get('x-forwarded-proto')?.split(',')[0].trim();
  const scheme = forwarded === 'http' || forwarded === 'https' ? forwarded : url.protocol.slice(0, -1);
  return `${scheme}://${url.host}`;
}

export function imagePath(id: string, preview: NotePreview): string {
  return `${OG_IMAGE_PREFIX}${id}?v=${previewVersion(preview)}`;
}

/** A note's tags: its closed heading as the title and the image's alt text, and its own image. */
export function noteTags(origin: string, id: string, preview: NotePreview): PageTags {
  const heading = headline(preview.name);
  return {
    title: pageTitle(preview.name),
    heading,
    description: copy.meta.description,
    siteName: copy.meta.appTitle,
    url: `${origin}/n/${id}`,
    robots: 'noindex, nofollow',
    image: { url: `${origin}${imagePath(id, preview)}`, width: IMAGE_WIDTH, height: IMAGE_HEIGHT, type: 'image/png', alt: heading },
  };
}

/**
 * Fallback tags for a missing, malformed, taken-down, or unreadable `/n/:id`
 * page: shows the site's generic title and image while keeping the URL
 * strictly unindexed and free of public structured data or canonicals.
 */
function privateFallbackTags(origin: string): PageTags {
  const site = siteTags(origin);
  return {
    title: site.title,
    heading: site.heading,
    description: site.description,
    siteName: site.siteName,
    url: null,
    robots: 'noindex, nofollow',
    image: site.image,
  };
}

/**
 * The id in a public path such as `/n/:id`, or, when the function is reached
 * at its own path through a vercel.json rewrite, in the `id` query parameter
 * the rewrite adds. '' when there is none or it is not decodable.
 */
export function requestedId(url: URL, prefix: string): string {
  try {
    if (url.pathname.startsWith(prefix)) return decodeURIComponent(url.pathname.slice(prefix.length));
  } catch {
    return '';
  }
  return url.searchParams.get('id') ?? '';
}

export function notAllowed(): Response {
  return new Response('Method not allowed', {
    status: 405,
    headers: { ...PRIVATE_LINK_HEADERS, Allow: 'GET, HEAD', 'Cache-Control': CACHE.none },
  });
}

/**
 * Serves a note's page: `shell` is the app's built index.html (see
 * `server/vercel.ts` and the dev plugin for where it comes from), returned
 * with the note's tags, or the site's own when there is no note to describe.
 */
export async function handleNotePage(request: Request, env: PreviewEnv, shell: string): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return notAllowed();
  const url = new URL(request.url);
  const origin = publicOrigin(request);
  const id = requestedId(url, '/n/');

  let html: string;
  let cache: string = CACHE.page;
  try {
    const preview = await loadPreview(env.storage, id);
    html = preview
      ? injectTags(shell, noteTags(origin, id, preview), preview.theme.ground.color)
      : injectTags(shell, privateFallbackTags(origin));
  } catch (error) {
    // Storage is down or the letter is unreadable: the page still loads, and the app reports the problem itself.
    console.error('Could not load a link preview', error);
    html = injectTags(shell, privateFallbackTags(origin));
    cache = CACHE.none;
  }
  return new Response(method === 'HEAD' ? null : html, {
    status: 200,
    headers: { ...PRIVATE_LINK_HEADERS, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': cache },
  });
}

export function redirect(location: string): Response {
  return new Response(null, {
    status: 302,
    headers: { ...PRIVATE_LINK_HEADERS, Location: location, 'Cache-Control': CACHE.none },
  });
}
