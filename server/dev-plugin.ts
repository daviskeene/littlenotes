import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Connect, Plugin } from 'vite';
import { loadEnv } from 'vite';
import { devEnv } from './env.js';
import { handleRequest, type Env } from './handler.js';
import { sendResponse, toRequest } from './node-adapter.js';
import { handleOgImage } from './og/image-route.js';
import { handleNotePage, OG_IMAGE_PREFIX } from './og/page.js';

/**
 * Serves the `/api/*` routes described in `src/core/remote.ts` from inside the
 * Vite dev and preview servers, so `npm run dev` runs the whole app from one
 * process with letters stored on disk under `.data/` (or DATA_DIR).
 *
 * Middleware registered directly in `configureServer` and
 * `configurePreviewServer` runs before Vite's SPA fallback, which keeps API
 * paths from being answered with `index.html`. A note's page, `/n/:id`, is
 * served as in production by `handleNotePage`, from the app's HTML as the
 * running server would send it (transformed by Vite in development, the built
 * file in preview), and its preview image from `/api/og/:id`. Every other
 * `/n/*` page gets the same Referrer-Policy and X-Robots-Tag headers as in
 * production, as do `/w/*` and legacy `/?text=` links, and `.txt` and `.xml`
 * files are sent as UTF-8 as vercel.json declares them.
 */
export function devApi(): Plugin {
  let env: Env | null = null;

  /** One `/n/<id>` segment, as vercel.json's `/n/:id` rewrite matches. */
  const notePath = /^\/n\/[^/]+$/;

  /** A legacy note link, `/?text=...`, which vercel.json marks noindex. */
  const legacyQuery = /[?&]text=/;

  /** Discovery files under `public/`, which production serves as UTF-8. */
  const staticCharset = /\.(txt|xml)$/;

  const middleware =
    (shell: (url: string) => Promise<string>): Connect.NextHandleFunction =>
    (req, res, next) => {
      const pathname = (req.url ?? '/').split('?')[0];
      const method = (req.method ?? 'GET').toUpperCase();
      if (pathname.startsWith('/n/')) {
        res.setHeader('Referrer-Policy', 'no-referrer');
        res.setHeader('X-Robots-Tag', 'noindex');
      } else if (pathname.startsWith('/w/') || (pathname === '/' && legacyQuery.test(req.url ?? ''))) {
        res.setHeader('X-Robots-Tag', 'noindex');
      }
      // Vite's static server sends `text/plain` and `application/xml` with no charset, so browsers misread UTF-8 in llms.txt.
      const charset = staticCharset.exec(pathname);
      if (charset) res.setHeader('Content-Type', `${charset[1] === 'xml' ? 'application/xml' : 'text/plain'}; charset=utf-8`);
      const isNote = notePath.test(pathname) && (method === 'GET' || method === 'HEAD');
      if (!isNote && pathname !== '/api' && !pathname.startsWith('/api/')) {
        next();
        return;
      }
      if (!env) {
        next(new Error('The dev API was used before the Vite config was resolved.'));
        return;
      }
      const ready = env;
      const request = toRequest(req, `http://${req.headers.host ?? 'localhost'}`);
      const response = isNote
        ? shell(req.url ?? '/').then((html) => handleNotePage(request, ready, html))
        : pathname.startsWith(OG_IMAGE_PREFIX)
          ? handleOgImage(request, ready)
          : handleRequest(request, ready);
      response.then((result) => sendResponse(res, result)).catch(next);
    };

  let root = process.cwd();
  let outDir = 'dist';

  return {
    name: 'notes-dev-api',
    configResolved(config) {
      env = devEnv(loadEnv(config.mode, config.envDir || config.root, ''));
      root = config.root;
      outDir = path.resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use(
        middleware(async (url) => server.transformIndexHtml(url, await readFile(path.join(root, 'index.html'), 'utf8'))),
      );
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware(() => readFile(path.join(outDir, 'index.html'), 'utf8')));
    },
  };
}
