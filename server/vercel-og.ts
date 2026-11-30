import { handleOgImage } from './og/image-route.js';
import { env } from './vercel.js';

/**
 * `/api/og/:id`, rewritten to `api/og` by vercel.json: a note's link-preview
 * image. Kept apart from the other entry points so only this function carries
 * the renderer and its fonts.
 */
export const ogImage = {
  fetch(request: Request): Promise<Response> {
    return handleOgImage(request, env());
  },
};
