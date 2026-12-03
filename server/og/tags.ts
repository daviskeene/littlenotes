/**
 * The `<head>` tags that describe a page to search engines, answer engines,
 * and link unfurlers (iMessage, Slack, WhatsApp, Discord and the rest read
 * Open Graph; X reads its own `twitter:` names), and the one place they are
 * written into the app's HTML. The build writes the site's own tags into
 * index.html between PREVIEW_START and PREVIEW_END; for a note, the server
 * swaps that whole block for the note's tags (with `noindex, nofollow` and
 * without the site's structured data or public canonical).
 *
 * Nothing here imports Node-only modules, so `vite.config.ts` can use it too.
 */
import { copy } from '../../src/copy.js';

/** Size of every preview image, the 1.91:1 that Open Graph clients expect. */
export const IMAGE_WIDTH = 1200;
export const IMAGE_HEIGHT = 630;

/** The site's own preview image, built into `public/` by `server/og/static.ts`. */
export const SITE_IMAGE_PATH = '/og.png';

/** Plain-text LLM summary path (llmstxt.org). */
export const LLMS_TXT_PATH = '/llms.txt';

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
  /** Canonical URL of the page, or null/undefined to omit `<link rel="canonical">`. */
  canonical?: string | null;
  /** Crawler directives such as `'index, follow'` or `'noindex, nofollow'`. */
  robots?: string;
  /** Alternate plain-text summary URL (`/llms.txt`) for AI answer engines. */
  llmsTxt?: string | null;
  /** Schema.org structured data emitted as `<script type="application/ld+json">`. */
  jsonLd?: Record<string, unknown> | null;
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

/** Serializes JSON-LD safely for embedding inside `<script type="application/ld+json">`. */
export function serializeJsonLd(data: Record<string, unknown>): string {
  return JSON.stringify(data)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

const property = (name: string, content: string) => `<meta property="${name}" content="${escapeHtml(content)}" />`;
const named = (name: string, content: string) => `<meta name="${name}" content="${escapeHtml(content)}" />`;

/** The tags for a page, one per line, with every value escaped. */
export function renderTags(tags: PageTags): string {
  const lines = [
    `<title>${escapeHtml(tags.title)}</title>`,
    named('description', tags.description),
    ...(tags.robots ? [named('robots', tags.robots)] : []),
    ...(tags.canonical ? [`<link rel="canonical" href="${escapeHtml(tags.canonical)}" />`] : []),
    ...(tags.llmsTxt
      ? [
          `<link rel="alternate" type="text/plain" href="${escapeHtml(tags.llmsTxt)}" title="LLM summary of ${escapeHtml(tags.siteName)}" />`,
        ]
      : []),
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
    ...(tags.jsonLd ? [`<script type="application/ld+json">${serializeJsonLd(tags.jsonLd)}</script>`] : []),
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

/**
 * Schema.org structured data for the public site: a `WebApplication` entry
 * paired with a `FAQPage` derived directly from `copy.about` so search and
 * answer engines never drift from the app's real documentation.
 */
export function siteJsonLd(origin: string): Record<string, unknown> {
  const about = copy.about;
  const faq: { question: string; answer: string }[] = [
    { question: `What is ${copy.meta.appTitle}?`, answer: about.intro },
    { question: about.whereHeading, answer: about.where.join(' ') },
    { question: about.sendingHeading, answer: about.sending.join(' ') },
    { question: about.passcodeHeading, answer: about.passcode.join(' ') },
    { question: about.keptHeading, answer: about.kept.join(' ') },
    { question: about.songsHeading, answer: about.songs.join(' ') },
    { question: about.takeDownHeading, answer: about.takeDown.join(' ') },
  ];

  const themes = Object.values(copy.themes).join(', ');
  const webApp: Record<string, unknown> = {
    '@type': 'WebApplication',
    name: copy.meta.appTitle,
    description: copy.meta.description,
    applicationCategory: 'CommunicationApplication',
    operatingSystem: 'Any',
    isAccessibleForFree: true,
    offers: {
      '@type': 'Offer',
      price: '0',
      priceCurrency: 'USD',
    },
    featureList: [
      `Custom stationery themes (${themes})`,
      'Inline and freeform collage photos (up to 20 per note)',
      'Hand-drawn stickers that attach to the page or photos',
      'Apple Music 30-second previews and Spotify or YouTube song embeds',
      'Optional end-to-end encrypted passcode protection (PBKDF2, HKDF, AES-256-GCM)',
      'Local-first browser drafts with JSON backup and restore',
      'Private, unindexed share links with no account required',
    ],
  };

  if (origin) {
    webApp.url = `${origin}/`;
    webApp.image = `${origin}${SITE_IMAGE_PATH}`;
  }

  const faqPage: Record<string, unknown> = {
    '@type': 'FAQPage',
    mainEntity: faq.map(({ question, answer }) => ({
      '@type': 'Question',
      name: question,
      acceptedAnswer: {
        '@type': 'Answer',
        text: answer,
      },
    })),
  };

  if (origin) {
    faqPage.url = `${origin}/about`;
  }

  return {
    '@context': 'https://schema.org',
    '@graph': [webApp, faqPage],
  };
}

/** The site's own tags; `origin` is '' for root-relative URLs where no origin is known. */
export function siteTags(origin: string): PageTags {
  return {
    title: copy.meta.appTitle,
    heading: copy.meta.appTitle,
    description: copy.meta.description,
    siteName: copy.meta.appTitle,
    url: origin ? `${origin}/` : null,
    canonical: origin ? `${origin}/` : null,
    robots: 'index, follow',
    llmsTxt: `${origin}${LLMS_TXT_PATH}`,
    jsonLd: siteJsonLd(origin),
    image: {
      url: `${origin}${SITE_IMAGE_PATH}`,
      width: IMAGE_WIDTH,
      height: IMAGE_HEIGHT,
      type: 'image/png',
      alt: copy.meta.description,
    },
  };
}

/** Path of the About page; the build writes its HTML, with `aboutTags`, to `about.html`. */
export const ABOUT_PATH = '/about';

/**
 * The About page's tags: its own title, description, `og:url` and canonical,
 * so crawlers that read the served HTML without running the app do not treat
 * `/about` as a duplicate of `/`. Everything else matches `siteTags`.
 */
export function aboutTags(origin: string): PageTags {
  const site = siteTags(origin);
  return {
    ...site,
    title: copy.about.title,
    heading: copy.about.heading,
    description: copy.about.description,
    url: origin ? `${origin}${ABOUT_PATH}` : null,
    canonical: origin ? `${origin}${ABOUT_PATH}` : null,
  };
}
