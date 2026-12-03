import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

describe('vercel.json static discovery routing', () => {
  it('excludes robots.txt, sitemap.xml, llms.txt, and llms-full.txt from the SPA catch-all rewrite', async () => {
    const config = JSON.parse(await readFile(path.join(ROOT, 'vercel.json'), 'utf8')) as {
      rewrites: Array<{ source: string; destination: string }>;
      headers: Array<{
        source: string;
        has?: Array<{ type: string; key: string }>;
        headers: Array<{ key: string; value: string }>;
      }>;
    };

    const spaRewrite = config.rewrites.find((r) => r.destination === '/index.html');
    expect(spaRewrite).toBeDefined();

    const pattern = new RegExp(`^${spaRewrite!.source}$`);

    // Static assets and discovery files must bypass the SPA catch-all rewrite.
    for (const staticPath of [
      '/robots.txt',
      '/sitemap.xml',
      '/llms.txt',
      '/llms-full.txt',
      '/favicon.svg',
      '/apple-touch-icon.png',
      '/og.png',
      '/assets/index-abc.js',
      '/api/letters',
    ]) {
      expect(pattern.test(staticPath), `${staticPath} must not rewrite to /index.html`).toBe(false);
    }

    // SPA routes should still be rewritten to /index.html.
    for (const appPath of ['/', '/about', '/w/local-draft-id']) {
      expect(pattern.test(appPath), `${appPath} should rewrite to /index.html`).toBe(true);
    }

    // /about is served from its own prerendered HTML so its canonical and Open Graph tags are right before JS runs.
    const aboutRewrite = config.rewrites.find((r) => r.source === '/about');
    expect(aboutRewrite?.destination).toBe('/about.html');
    expect(config.rewrites.indexOf(aboutRewrite!)).toBeLessThan(config.rewrites.indexOf(spaRewrite!));

    // Legacy `/?text=` links carry the whole note in the URL, so they are noindex too.
    const legacy = config.headers.find(
      (h) => h.source === '/' && h.has?.some((c) => c.type === 'query' && c.key === 'text'),
    );
    expect(legacy?.headers.some((h) => h.key === 'X-Robots-Tag' && h.value.includes('noindex'))).toBe(true);

    // Private routes keep X-Robots-Tag: noindex headers.
    for (const privatePrefix of ['/n/(.*)', '/w/(.*)', '/api/(.*)']) {
      const rule = config.headers.find((h) => h.source === privatePrefix);
      expect(rule?.headers.some((h) => h.key === 'X-Robots-Tag' && h.value.includes('noindex'))).toBe(true);
    }
  });
});

describe('public discovery files and index.html', () => {
  it('ships a robots.txt that lets crawlers fetch note pages and preview images but not the private API', async () => {
    const robots = await readFile(path.join(ROOT, 'public', 'robots.txt'), 'utf8');
    expect(robots).toContain('User-agent: *');
    expect(robots).toContain('Allow: /');
    expect(robots).toContain('Allow: /about');
    expect(robots).toContain('Allow: /llms.txt');
    expect(robots).toContain('Allow: /llms-full.txt');
    // Unfurlers must reach /n/:id and /api/og/:id, and search engines must fetch /n/ and /w/ to see their noindex.
    expect(robots).not.toMatch(/^Disallow: \/n\//m);
    expect(robots).not.toMatch(/^Disallow: \/w\//m);
    expect(robots).toContain('Allow: /api/og/');
    expect(robots).toContain('Disallow: /api/');
    expect(robots).toMatch(/^Sitemap:\s+https:\/\/.+\/sitemap\.xml$/m);
  });

  it('ships a valid sitemap.xml listing / and /about without private URLs', async () => {
    const sitemap = await readFile(path.join(ROOT, 'public', 'sitemap.xml'), 'utf8');
    expect(sitemap).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(sitemap).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(sitemap).toMatch(/<loc>https:\/\/[^<]+\/<\/loc>/);
    expect(sitemap).toMatch(/<loc>https:\/\/[^<]+\/about<\/loc>/);
    expect(sitemap).not.toContain('/n/');
    expect(sitemap).not.toContain('/w/');
    expect(sitemap).not.toContain('/api/');
  });

  it('ships llmstxt.org-compliant llms.txt and llms-full.txt', async () => {
    const llms = await readFile(path.join(ROOT, 'public', 'llms.txt'), 'utf8');
    const llmsFull = await readFile(path.join(ROOT, 'public', 'llms-full.txt'), 'utf8');

    expect(llms).toMatch(/^# Little Notes\n\n> /);
    expect(llms).toContain('## ');
    expect(llms).toContain('/about');
    expect(llms).toContain('/llms-full.txt');

    expect(llmsFull).toMatch(/^# Little Notes/);
    expect(llmsFull).toContain('\n> ');
    expect(llmsFull).toContain('## Frequently Asked Questions');
    expect(llmsFull).toContain('PBKDF2');
    expect(llmsFull).toContain('AES-256-GCM');
  });

  it('removes global noindex from index.html while keeping no-referrer and a noscript summary', async () => {
    const html = await readFile(path.join(ROOT, 'index.html'), 'utf8');
    expect(html).not.toContain('noindex');
    expect(html).toContain('<meta name="referrer" content="no-referrer" />');
    expect(html).toContain('<noscript>');
    expect(html).toContain('href="/about"');
    expect(html).toContain('href="/llms.txt"');
  });
});
