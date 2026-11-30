/**
 * The `<head>` tags that describe a page to link unfurlers (iMessage, Slack,
 * WhatsApp, Discord and the rest read Open Graph; X reads its own `twitter:`
 * names), and the one place they are written into the app's HTML. The build
 * writes the site's own tags into index.html between PREVIEW_START and
 * PREVIEW_END; for a note, the server swaps that block for the note's tags.
 *
 * Nothing here imports Node-only modules, so `vite.config.ts` can use it too.
 */
import { copy } from '../../src/copy.js';

/** Size of every preview image, the 1.91:1 that Open Graph clients expect. */
export const IMAGE_WIDTH = 1200;
export const IMAGE_HEIGHT = 630;

/** The site's own preview image, built into `public/` by `server/og/static.ts`. */
export const SITE_IMAGE_PATH = '/og.png';

export const PREVIEW_START = '<!-- link-preview -->';
export const PREVIEW_END = '<!-- /link-preview -->';

export interface PreviewImage {
  /** Absolute URL. */
  url: string;
  width: number;
  height: number;
  type: string;
  alt: string;
}

export interface PageTags {
  /** The document's `<title>`. */
  title: string;
  /** What an unfurl shows as its heading. */
  heading: string;
  description: string;
  siteName: string;
  /** Absolute URL of the page, or null to leave `og:url` out. */
  url: string | null;
  image: PreviewImage;
}

/** Escapes text for an HTML attribute value in double quotes or for element content. */
export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

const property = (name: string, content: string) => `<meta property="${name}" content="${escapeHtml(content)}" />`;
const named = (name: string, content: string) => `<meta name="${name}" content="${escapeHtml(content)}" />`;

/** The tags for a page, one per line, with every value escaped. */
export function renderTags(tags: PageTags): string {
  const lines = [
    `<title>${escapeHtml(tags.title)}</title>`,
    named('description', tags.description),
    property('og:type', 'website'),
    property('og:site_name', tags.siteName),
    property('og:title', tags.heading),
    property('og:description', tags.description),
    ...(tags.url ? [property('og:url', tags.url)] : []),
    property('og:image', tags.image.url),
    property('og:image:type', tags.image.type),
    property('og:image:width', String(tags.image.width)),
    property('og:image:height', String(tags.image.height)),
    property('og:image:alt', tags.image.alt),
    named('twitter:card', 'summary_large_image'),
    named('twitter:title', tags.heading),
    named('twitter:description', tags.description),
    named('twitter:image', tags.image.url),
    named('twitter:image:alt', tags.image.alt),
  ];
  return lines.join('\n    ');
}

/** The block the build writes into index.html: the rendered tags between the two markers. */
export function previewBlock(tags: PageTags): string {
  return `${PREVIEW_START}\n    ${renderTags(tags)}\n    ${PREVIEW_END}`;
}

/**
 * `html` with its preview block replaced by `tags`, and its theme colour set
 * to `themeColor` when one is given. A page without the block (which the
 * build always writes) gets the tags at the end of its head instead, so it
 * never goes out with none.
 */
export function injectTags(html: string, tags: PageTags, themeColor?: string): string {
  const block = previewBlock(tags);
  const start = html.indexOf(PREVIEW_START);
  const end = html.indexOf(PREVIEW_END, start);
  let out =
    start !== -1 && end !== -1
      ? html.slice(0, start) + block + html.slice(end + PREVIEW_END.length)
      : // A function replacement, so `$&` and the like in a name are not read as replacement patterns.
        html.replace('</head>', () => `  ${block}\n  </head>`);
  if (themeColor && /^#[0-9a-f]{6}$/i.test(themeColor)) {
    out = out.replace(/<meta name="theme-color" content="[^"]*" \/>/, `<meta name="theme-color" content="${themeColor}" />`);
  }
  return out;
}

/** The site's own tags; `origin` is '' for root-relative URLs where no origin is known. */
export function siteTags(origin: string): PageTags {
  return {
    title: copy.meta.appTitle,
    heading: copy.meta.appTitle,
    description: copy.meta.description,
    siteName: copy.meta.appTitle,
    url: origin ? `${origin}/` : null,
    image: {
      url: `${origin}${SITE_IMAGE_PATH}`,
      width: IMAGE_WIDTH,
      height: IMAGE_HEIGHT,
      type: 'image/png',
      alt: copy.meta.description,
    },
  };
}
