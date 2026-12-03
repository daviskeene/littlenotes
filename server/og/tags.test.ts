import { describe, expect, it } from 'vitest';
import { copy } from '../../src/copy.js';
import {
  aboutTags,
  PREVIEW_END,
  PREVIEW_START,
  escapeHtml,
  injectTags,
  previewBlock,
  serializeJsonLd,
  siteTags,
  type PageTags,
} from './tags.js';

const SHELL = `<!doctype html>
<html lang="en">
  <head>
    <meta name="theme-color" content="#FFFFFF" />
    ${previewBlock(siteTags('https://notes.test'))}
  </head>
  <body><div id="root"></div></body>
</html>`;

function tags(heading: string): PageTags {
  return {
    title: `A note from ${heading}`,
    heading,
    description: 'desc',
    siteName: 'Notes',
    url: 'https://notes.test/n/abc',
    image: { url: 'https://notes.test/api/og/abc?v=1', width: 1200, height: 630, type: 'image/png', alt: heading },
  };
}

/** Every `<meta>` tag's attributes, as a parser would read them. */
function metas(html: string): Record<string, string>[] {
  return Array.from(html.matchAll(/<meta\s+([^>]*?)\s*\/?>/g), ([, attrs]) =>
    Object.fromEntries(Array.from(attrs.matchAll(/([a-z:-]+)="([^"]*)"/g), ([, k, v]) => [k, v])),
  );
}

function content(html: string, key: string): string | undefined {
  return metas(html).find((m) => m.property === key || m.name === key)?.content;
}

describe('escapeHtml', () => {
  it('escapes every character that could end an attribute or start markup', () => {
    expect(escapeHtml(`<a href="x" onclick='y'>&</a>`)).toBe('&lt;a href=&quot;x&quot; onclick=&#39;y&#39;&gt;&amp;&lt;/a&gt;');
  });
});

describe('injectTags', () => {
  it('replaces the site block with the note’s tags and nothing else', () => {
    const html = injectTags(SHELL, tags('Maya sent you a note'), '#2044B8');
    expect(html.split(PREVIEW_START)).toHaveLength(2);
    expect(html.split(PREVIEW_END)).toHaveLength(2);
    expect(content(html, 'og:title')).toBe('Maya sent you a note');
    expect(content(html, 'og:url')).toBe('https://notes.test/n/abc');
    expect(content(html, 'og:image')).toBe('https://notes.test/api/og/abc?v=1');
    expect(content(html, 'og:image:width')).toBe('1200');
    expect(content(html, 'og:image:height')).toBe('630');
    expect(content(html, 'og:image:type')).toBe('image/png');
    expect(content(html, 'og:type')).toBe('website');
    expect(content(html, 'og:site_name')).toBe('Notes');
    expect(content(html, 'twitter:card')).toBe('summary_large_image');
    expect(content(html, 'theme-color')).toBe('#2044B8');
    expect(html).toContain('<title>A note from Maya sent you a note</title>');
    expect(html.match(/<title>/g)).toHaveLength(1);
    expect(html.match(/og:title/g)).toHaveLength(1);
    expect(html).toContain('<div id="root"></div>');
    expect(html).not.toContain('application/ld+json');
    expect(html).not.toContain('rel="canonical"');
    expect(html).not.toContain('/llms.txt');
  });

  it('keeps a hostile name inside its attribute and its title', () => {
    const evil = `"><script>alert(1)</script><meta property="og:title" content="x' $& $' $\``;
    const html = injectTags(SHELL, tags(evil));
    expect(html).not.toContain('<script>');
    expect(content(html, 'og:title')).toBe(escapeHtml(evil));
    expect(metas(html).filter((m) => m.property === 'og:title')).toHaveLength(1);
    expect(html).toContain(`<title>A note from ${escapeHtml(evil)}</title>`);
  });

  it('keeps `$` patterns literal when the block has to be added', () => {
    const html = injectTags('<html><head></head><body></body></html>', tags("$& $' $`"));
    expect(content(html, 'og:title')).toBe(escapeHtml("$& $' $`"));
    expect(html.indexOf(PREVIEW_START)).toBeLessThan(html.indexOf('</head>'));
  });

  it('ignores a theme colour that is not a hex colour', () => {
    const html = injectTags(SHELL, tags('x'), '"><script>');
    expect(content(html, 'theme-color')).toBe('#FFFFFF');
  });
});

describe('siteTags', () => {
  it('uses absolute URLs when the origin is known and root-relative ones otherwise', () => {
    expect(siteTags('https://notes.test').image.url).toBe('https://notes.test/og.png');
    expect(siteTags('https://notes.test').url).toBe('https://notes.test/');
    expect(siteTags('https://notes.test').canonical).toBe('https://notes.test/');
    expect(siteTags('https://notes.test').llmsTxt).toBe('https://notes.test/llms.txt');
    expect(siteTags('').image.url).toBe('/og.png');
    expect(siteTags('').url).toBeNull();
    expect(siteTags('').canonical).toBeNull();
    expect(siteTags('').llmsTxt).toBe('/llms.txt');
  });

  it('renders public SEO/AEO tags with canonical, llms.txt link, WebApplication + FAQPage JSON-LD, and no noindex', () => {
    const html = previewBlock(siteTags('https://sendlittlenotes.com'));
    expect(html).not.toContain('noindex');
    expect(content(html, 'robots')).toBe('index, follow');
    expect(html).toContain('<link rel="canonical" href="https://sendlittlenotes.com/" />');
    expect(html).toContain(
      '<link rel="alternate" type="text/plain" href="https://sendlittlenotes.com/llms.txt" title="LLM summary of Little Notes" />',
    );

    const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
    expect(ldMatch).not.toBeNull();
    const parsed = JSON.parse(ldMatch![1]) as {
      '@context': string;
      '@graph': Array<{ '@type': string; name?: string; url?: string; mainEntity?: Array<{ name: string; acceptedAnswer: { text: string } }> }>;
    };
    expect(parsed['@context']).toBe('https://schema.org');
    const webApp = parsed['@graph'].find((item) => item['@type'] === 'WebApplication');
    const faq = parsed['@graph'].find((item) => item['@type'] === 'FAQPage');
    expect(webApp?.name).toBe(copy.meta.appTitle);
    expect(webApp?.url).toBe('https://sendlittlenotes.com/');
    expect(faq?.url).toBe('https://sendlittlenotes.com/about');
    expect(faq?.mainEntity?.some((q) => q.name === copy.about.passcodeHeading && q.acceptedAnswer.text === copy.about.passcode.join(' '))).toBe(true);
  });
});

describe('aboutTags', () => {
  it('gives the About page its own title, description, og:url and canonical in place of the home page’s', () => {
    const html = injectTags(SHELL, aboutTags('https://notes.test'));
    expect(html).toContain(`<title>${escapeHtml(copy.about.title)}</title>`);
    expect(content(html, 'description')).toBe(copy.about.description);
    expect(content(html, 'og:title')).toBe(copy.about.heading);
    expect(content(html, 'og:url')).toBe('https://notes.test/about');
    expect(content(html, 'robots')).toBe('index, follow');
    expect(html).toContain('<link rel="canonical" href="https://notes.test/about" />');
    expect(html).not.toContain('<link rel="canonical" href="https://notes.test/" />');
    expect(html.split(PREVIEW_START)).toHaveLength(2);
  });
});

describe('serializeJsonLd', () => {
  it('escapes HTML-significant characters so JSON-LD cannot break out of its script tag', () => {
    const serialized = serializeJsonLd({ text: '</script><img src=x>&' });
    expect(serialized).not.toContain('</script>');
    expect(serialized).not.toContain('<');
    expect(serialized).not.toContain('>');
    expect(serialized).not.toContain('&');
    expect(JSON.parse(serialized)).toEqual({ text: '</script><img src=x>&' });
  });
});
