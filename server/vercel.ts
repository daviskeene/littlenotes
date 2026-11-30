import { envFromVariables } from './env.js';
import { handleRequest, type Env } from './handler.js';
import { handleSweep } from './sweep.js';

/**
 * Vercel entry points, re-exported by the files in `api/`. Configuration is
 * read once per instance, so a misconfigured deployment fails on its first
 * request with a logged error instead of running on the wrong storage.
 */

let cached: Env | null = null;

export function env(): Env {
  cached ??= envFromVariables(process.env);
  return cached;
}

/** Query parameter that `vercel.json` uses to carry the nested path into `api/letters`. */
export const ROUTE_PARAM = '__route';

/**
 * Restores the public path of a request that a rewrite sent to
 * `/api/letters`. When the function already sees the original path it is
 * kept; otherwise the path is rebuilt from ROUTE_PARAM. The parameter is
 * removed either way, so the handler sees exactly the URL the client asked for.
 */
export function restorePath(request: Request): Request {
  const url = new URL(request.url);
  const route = url.searchParams.get(ROUTE_PARAM);
  if (route === null) return request;
  url.searchParams.delete(ROUTE_PARAM);
  if (url.pathname === '/api/letters' || url.pathname === '/api/letters/') {
    const segments = route.split('/').filter(Boolean).map(encodeURIComponent);
    url.pathname = ['/api/letters', ...segments].join('/');
  }
  return new Request(url, request);
}

export const letters = {
  fetch(request: Request): Promise<Response> {
    return handleRequest(restorePath(request), env());
  },
};

export const sweep = {
  fetch(request: Request): Promise<Response> {
    return handleSweep(request, env().storage, process.env.CRON_SECRET);
  },
};
