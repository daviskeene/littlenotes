import type { Connect, Plugin } from 'vite';
import { loadEnv } from 'vite';
import { devEnv } from './env.js';
import { handleRequest, type Env } from './handler.js';
import { sendResponse, toRequest } from './node-adapter.js';

/**
 * Serves the `/api/*` routes described in `src/core/remote.ts` from inside the
 * Vite dev and preview servers, so `npm run dev` runs the whole app from one
 * process with letters stored on disk under `.data/` (or DATA_DIR).
 *
 * Middleware registered directly in `configureServer` and
 * `configurePreviewServer` runs before Vite's SPA fallback, which keeps API
 * paths from being answered with `index.html`. Every `/n/*` page also gets the
 * same Referrer-Policy and X-Robots-Tag headers as in production.
 */
export function devApi(): Plugin {
  let env: Env | null = null;

  const middleware: Connect.NextHandleFunction = (req, res, next) => {
    const path = (req.url ?? '/').split('?')[0];
    if (path.startsWith('/n/')) {
      res.setHeader('Referrer-Policy', 'no-referrer');
      res.setHeader('X-Robots-Tag', 'noindex');
    }
    if (path !== '/api' && !path.startsWith('/api/')) {
      next();
      return;
    }
    if (!env) {
      next(new Error('The dev API was used before the Vite config was resolved.'));
      return;
    }
    const origin = `http://${req.headers.host ?? 'localhost'}`;
    handleRequest(toRequest(req, origin), env)
      .then((response) => sendResponse(res, response))
      .catch(next);
  };

  return {
    name: 'notes-dev-api',
    configResolved(config) {
      env = devEnv(loadEnv(config.mode, config.envDir || config.root, ''));
    },
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}
