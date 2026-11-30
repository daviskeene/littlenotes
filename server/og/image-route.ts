import { noteElement, renderPng } from './image.js';
import {
  CACHE,
  OG_IMAGE_PREFIX,
  PRIVATE_LINK_HEADERS,
  imagePath,
  loadPreview,
  notAllowed,
  redirect,
  requestedId,
  type PreviewEnv,
} from './page.js';
import { previewVersion, type NotePreview } from './preview.js';
import { SITE_IMAGE_PATH } from './tags.js';

/**
 * Serves a note's preview image. The image is rendered only for a published
 * note asked for at its current version: any other id is sent to the site's
 * static image, and an old or missing version to the current one, so no
 * request can make the server draw anything but the few images real notes
 * have, and each of those is then cached.
 */
export async function handleOgImage(request: Request, env: PreviewEnv): Promise<Response> {
  const method = request.method.toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') return notAllowed();
  const url = new URL(request.url);
  const id = requestedId(url, OG_IMAGE_PREFIX);

  let preview: NotePreview | null;
  try {
    preview = await loadPreview(env.storage, id);
  } catch (error) {
    console.error('Could not load a link preview', error);
    return redirect(SITE_IMAGE_PATH);
  }
  if (!preview) return redirect(SITE_IMAGE_PATH);
  if (url.searchParams.get('v') !== previewVersion(preview)) return redirect(imagePath(id, preview));
  const headers = {
    ...PRIVATE_LINK_HEADERS,
    'Content-Type': 'image/png',
    'Cache-Control': CACHE.image,
    'Content-Security-Policy': "default-src 'none'",
  };
  if (method === 'HEAD') return new Response(null, { status: 200, headers });

  let png: Uint8Array<ArrayBuffer>;
  try {
    png = await renderPng(noteElement(preview));
  } catch (error) {
    console.error('Could not render a link preview image', error);
    return redirect(SITE_IMAGE_PATH);
  }
  return new Response(png, { status: 200, headers: { ...headers, 'Content-Length': String(png.byteLength) } });
}
