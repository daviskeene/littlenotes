/// <reference types="vitest/config" />
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { devApi } from './server/dev-plugin';
import { ABOUT_PATH, aboutTags, injectTags, previewBlock, siteTags } from './server/og/tags';
import { ICON_WEIGHTS_USED } from './src/ui/iconWeight';

/** Default production origin baked into static discovery files under `public/`. */
const DEFAULT_DISCOVERY_ORIGIN = 'https://sendlittlenotes.com';
const DISCOVERY_FILES = ['robots.txt', 'sitemap.xml', 'llms.txt', 'llms-full.txt'] as const;

/**
 * The origin the site's link-preview tags point at, since an unfurler needs
 * absolute URLs and a static page cannot know the host it is served from:
 * SITE_URL when set; on Vercel, the production domain for a production
 * build and the deployment's own URL otherwise; and none for a local build,
 * whose tags then use root-relative URLs. A note's page is served with its
 * request's own origin instead (see `server/og/page.ts`).
 */
function siteOrigin(vars: NodeJS.ProcessEnv): string {
  if (vars.SITE_URL) return vars.SITE_URL.replace(/\/+$/, '');
  if (vars.VERCEL_ENV === 'production' && vars.VERCEL_PROJECT_PRODUCTION_URL) {
    return `https://${vars.VERCEL_PROJECT_PRODUCTION_URL}`;
  }
  if (vars.VERCEL_URL) return `https://${vars.VERCEL_URL}`;
  return '';
}

/**
 * Writes the page title, description and the site's link-preview tags from
 * `src/copy.ts` into index.html, which cannot import it, so the words live in
 * one place, and writes the About page's copy of it with its own tags. The
 * reader replaces the title at runtime with the letter's own, and the server
 * swaps the whole block for a note's own tags on `/n/:id`.
 */
function pageMeta(): Plugin {
  let outDir = 'dist';
  return {
    name: 'notes-page-meta',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    // The dev server answers `/about` with index.html, so it picks the About tags from the requested path.
    transformIndexHtml: (html, ctx) => {
      const origin = siteOrigin(process.env);
      const pathname = (ctx.originalUrl ?? '').split(/[?#]/)[0];
      const tags = pathname === ABOUT_PATH ? aboutTags(origin) : siteTags(origin);
      return html.replace('</head>', () => `  ${previewBlock(tags)}\n  </head>`);
    },
    // The build writes `about.html` (index.html with the About tags), which vercel.json rewrites `/about` to.
    writeBundle: {
      sequential: true,
      async handler() {
        const html = await readFile(path.join(outDir, 'index.html'), 'utf8');
        await writeFile(path.join(outDir, 'about.html'), injectTags(html, aboutTags(siteOrigin(process.env))), 'utf8');
      },
    },
  };
}

/**
 * Stamps the resolved deployment origin into the copied static discovery files
 * (`robots.txt`, `sitemap.xml`, `llms.txt`, `llms-full.txt`) when a build sets
 * `SITE_URL` or a Vercel origin that differs from `DEFAULT_DISCOVERY_ORIGIN`.
 */
function stampDiscoveryOrigin(): Plugin {
  let outDir = 'dist';
  return {
    name: 'notes-stamp-discovery-origin',
    apply: 'build',
    configResolved(config) {
      outDir = path.resolve(config.root, config.build.outDir);
    },
    async closeBundle() {
      const origin = siteOrigin(process.env);
      if (!origin || origin === DEFAULT_DISCOVERY_ORIGIN) return;
      await Promise.all(
        DISCOVERY_FILES.map(async (file) => {
          const filePath = path.join(outDir, file);
          const content = await readFile(filePath, 'utf8');
          const updated = content.replaceAll(DEFAULT_DISCOVERY_ORIGIN, origin);
          if (updated !== content) await writeFile(filePath, updated, 'utf8');
        }),
      );
    },
  };
}

/** The upright Allo file with the Latin characters (src/fonts/allo/), which draws the chrome on every page. */
const ALLO_FILE = 'AlloVariable-latin.woff2';

/**
 * Preloads Allo, so the first paint does not wait for the stylesheet to be
 * parsed before the font is requested. The href must be the exact URL the
 * `@font-face` rule resolves to, or the browser downloads the file twice: in
 * development that is the file's path under node_modules, and in a build it
 * is the hashed asset the bundler emitted for it.
 */
function preloadAllo(): Plugin {
  return {
    name: 'notes-preload-allo',
    transformIndexHtml(_html, ctx) {
      let href = `/src/fonts/allo/${ALLO_FILE}`;
      if (ctx.bundle) {
        const asset = Object.values(ctx.bundle).find(
          (file) => file.type === 'asset' && file.originalFileNames.some((name) => name.endsWith(ALLO_FILE)),
        );
        if (!asset) throw new Error(`The build emitted no ${ALLO_FILE}; is src/fonts/allo/allo.css still imported?`);
        href = `/${asset.fileName}`;
      }
      return [
        {
          tag: 'link',
          attrs: { rel: 'preload', href, as: 'font', type: 'font/woff2', crossorigin: '' },
          injectTo: 'head-prepend',
        },
      ];
    },
  };
}

/**
 * Every Phosphor icon module carries its glyph in all six weights, as entries
 * of one `new Map([[weight, element], ...])`. The interface draws only the
 * weights in ICON_WEIGHTS_USED, so the production build drops the other
 * entries from each icon's definition, which keeps each icon to about a
 * third of its size. Development keeps them all.
 */
function phosphorWeights(keep: readonly string[]): Plugin {
  const definition = /@phosphor-icons[\\/]react[\\/]dist[\\/]defs[\\/]/;
  return {
    name: 'notes-phosphor-weights',
    apply: 'build',
    transform(code, id) {
      if (!definition.test(id)) return null;
      const cut: [number, number][] = [];
      const visit = (node: unknown): void => {
        if (!node || typeof node !== 'object') return;
        const n = node as { type?: string; elements?: unknown[] } & Record<string, unknown>;
        if (n.type === 'ArrayExpression' && n.elements) {
          for (const entry of n.elements as { type?: string; elements?: { type?: string; value?: unknown }[]; start: number; end: number }[]) {
            const key = entry?.type === 'ArrayExpression' ? entry.elements?.[0] : undefined;
            if (key?.type === 'Literal' && typeof key.value === 'string' && !keep.includes(key.value)) {
              cut.push([entry.start, entry.end]);
            }
          }
        }
        for (const value of Object.values(n)) {
          if (Array.isArray(value)) value.forEach(visit);
          else if (value && typeof value === 'object') visit(value);
        }
      };
      visit(this.parse(code));
      if (cut.length === 0) return null;
      let out = code;
      for (const [start, end] of cut.sort((a, b) => b[0] - a[0])) {
        // Take the comma after the entry too, so the array stays well formed.
        const after = out.slice(end).match(/^\s*,/);
        out = out.slice(0, start) + out.slice(end + (after ? after[0].length : 0));
      }
      return { code: out, map: null };
    },
  };
}

export default defineConfig({
  plugins: [react(), devApi(), pageMeta(), stampDiscoveryOrigin(), preloadAllo(), phosphorWeights(ICON_WEIGHTS_USED)],
  // 'spa' makes both `vite` and `vite preview` answer unknown paths such as
  // `/n/:id` and `/w/:id` with index.html, so the client router can take over.
  appType: 'spa',
  server: { port: 5173 },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'server/**/*.test.ts'],
    // Passcode tests hash with scrypt several times each, which can pass the default five seconds on a busy machine.
    testTimeout: 20_000,
  },
});
