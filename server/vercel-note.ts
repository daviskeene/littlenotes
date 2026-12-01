import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { handleNotePage, publicOrigin } from './og/page.js';
import { env } from './vercel.js';

/**
 * The built index.html, read from the deployment's own files. vercel.json
 * bundles `dist/index.html` into the `api/note` function with `includeFiles`,
 * and Vercel builds the Vite app before it builds functions, so the copy in
 * the function is the one this deployment serves, with this build's hashed
 * asset names. Reading it from disk keeps the page independent of the
 * network and of deployment protection, which turns away requests a function
 * makes to its own preview URL.
 */
let shell: Promise<string> | null = null;

function bundledShell(): Promise<string> {
  shell ??= readFile(path.join(process.cwd(), 'dist', 'index.html'), 'utf8').catch((error: unknown) => {
    shell = null;
    throw error;
  });
  return shell;
}

/**
 * The same file fetched from this deployment's static files, used only if
 * the bundled copy is missing, so a packaging fault costs a round trip
 * instead of every note link. The reader's cookies go along, which carries a
 * signed-in visitor through deployment protection on a preview URL, as does
 * Vercel's automation bypass secret when the project has one.
 */
async function fetchedShell(request: Request): Promise<string> {
  const headers: Record<string, string> = {};
  const vercelUrl = process.env.VERCEL_URL;
  const origin = vercelUrl ? `https://${vercelUrl}` : publicOrigin(request);
  const cookie = request.headers.get('cookie');
  if (cookie) headers.cookie = cookie;
  const bypass = process.env.VERCEL_AUTOMATION_BYPASS_SECRET;
  // Only send the deployment bypass secret to Vercel's own deployment host, never to an untrusted Host header.
  if (bypass && vercelUrl) headers['x-vercel-protection-bypass'] = bypass;
  const response = await fetch(`${origin}/index.html`, { headers, redirect: 'manual' });
  if (!response.ok) throw new Error(`Fetching index.html returned ${response.status}.`);
  return response.text();
}

async function builtShell(request: Request): Promise<string> {
  try {
    return await bundledShell();
  } catch (error) {
    console.error('dist/index.html is missing from the api/note function; fetching it instead', error);
    return fetchedShell(request);
  }
}

/** `/n/:id`, rewritten to `api/note` by vercel.json: the app's page with the note's link-preview tags. */
export const notePage = {
  async fetch(request: Request): Promise<Response> {
    return handleNotePage(request, env(), await builtShell(request));
  },
};
