import type { JSONContent } from '@tiptap/core';
import type { AssetRef, AssetResolver, EmbedAttrs } from '../core/model';

/**
 * The one note every theme is shown with in the styleguide, so themes can be
 * compared like for like: a title, two paragraphs, a photo in the text, a
 * photo placed freely, a song and a sender. The photos are drawn here as SVG
 * so the styleguide needs no files and no network for them.
 */

const svg = (body: string, width: number, height: number) =>
  `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}">${body}</svg>`,
  )}`;

function stringLights(width: number, height: number): string {
  const bulbs: string[] = [];
  for (let i = 0; i <= 18; i += 1) {
    const x = (i / 18) * width;
    const sag = Math.sin((i / 18) * Math.PI) * 70;
    const y = 90 + sag;
    bulbs.push(`<circle cx="${x}" cy="${y}" r="16" fill="#FFD9A0" opacity="0.28"/>`);
    bulbs.push(`<circle cx="${x}" cy="${y}" r="5.5" fill="#FFE9C4"/>`);
  }
  const buildings = [
    [40, 330, 150],
    [210, 250, 130],
    [360, 380, 120],
    [500, 280, 150],
    [670, 340, 120],
    [810, 260, 140],
    [970, 360, 130],
    [1100, 300, 100],
  ]
    .map(([x, h, w]) => {
      let windows = '';
      for (let row = 0; row < Math.floor(h / 46); row += 1) {
        for (let col = 0; col < Math.floor(w / 38); col += 1) {
          const lit = (x + row * 7 + col * 13) % 5 < 2;
          windows += `<rect x="${x + 14 + col * 38}" y="${height - h + 24 + row * 46}" width="14" height="20" rx="2" fill="${lit ? '#F6C977' : '#2A2D55'}"/>`;
        }
      }
      return `<rect x="${x}" y="${height - h}" width="${w}" height="${h}" fill="#1A1C3D"/>${windows}`;
    })
    .join('');
  return svg(
    `<defs><linearGradient id="s" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#232657"/><stop offset="0.7" stop-color="#5A3F78"/><stop offset="1" stop-color="#C97A78"/></linearGradient></defs>
     <rect width="${width}" height="${height}" fill="url(#s)"/>
     <path d="M0 90 Q ${width / 2} 230 ${width} 90" stroke="#0E1030" stroke-width="2" fill="none" opacity="0.6"/>
     ${bulbs.join('')}${buildings}
     <rect y="${height - 40}" width="${width}" height="40" fill="#11122A"/>`,
    width,
    height,
  );
}

function shore(width: number, height: number): string {
  let ripples = '';
  for (let i = 0; i < 9; i += 1) {
    const y = height * 0.66 + i * 26;
    const w = 220 - i * 18;
    ripples += `<rect x="${width / 2 - w / 2}" y="${y}" width="${w}" height="5" rx="2.5" fill="#FFD7A3" opacity="${0.75 - i * 0.07}"/>`;
  }
  return svg(
    `<defs><linearGradient id="k" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5D4E8F"/><stop offset="0.45" stop-color="#E0806E"/><stop offset="0.64" stop-color="#F7C189"/></linearGradient>
     <linearGradient id="w" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#6B5A8E"/><stop offset="1" stop-color="#2E2752"/></linearGradient></defs>
     <rect width="${width}" height="${height}" fill="url(#k)"/>
     <circle cx="${width / 2}" cy="${height * 0.6}" r="92" fill="#FFE2B0"/>
     <path d="M0 ${height * 0.6} C ${width * 0.2} ${height * 0.52}, ${width * 0.35} ${height * 0.55}, ${width * 0.42} ${height * 0.64} L0 ${height * 0.64} Z" fill="#3B2F62"/>
     <rect y="${height * 0.64}" width="${width}" height="${height * 0.36}" fill="url(#w)"/>
     ${ripples}`,
    width,
    height,
  );
}

const LIGHTS = '1'.repeat(64);
const SHORE = '2'.repeat(64);

const urls: Record<string, string> = {
  [LIGHTS]: stringLights(1200, 900),
  [SHORE]: shore(900, 1125),
};

export const sampleAssets: AssetRef[] = [
  { hash: LIGHTS, mime: 'image/svg+xml', bytes: 1, width: 1200, height: 900 },
  { hash: SHORE, mime: 'image/svg+xml', bytes: 1, width: 900, height: 1125 },
];

export const resolveSampleAsset: AssetResolver = async (hash) => {
  const url = urls[hash];
  if (!url) throw new Error('Not a sample image.');
  return url;
};

const paragraph = (text: string): JSONContent => ({ type: 'paragraph', content: [{ type: 'text', text }] });

export const sampleNote = {
  title: 'Thirty looks good on you, Theo',
  from: 'Love, Maya',
  body: {
    type: 'doc',
    content: [
      paragraph(
        'I’ve tried to write this four times since Tuesday, and every draft turned into a list of everything you did for me this year. You’d hate that, so here is the short version instead.',
      ),
      { type: 'letterImage', attrs: { hash: LIGHTS, alt: 'String lights over a city at dusk', width: 1 } },
      {
        type: 'paragraph',
        content: [
          {
            type: 'text',
            text: 'Remember the night the power went out on the whole block and you kept the speaker going on one bar of battery? That’s you in a single picture. Dinner is on me Saturday; wear the good jacket, and ',
          },
          { type: 'text', text: 'don’t ask', marks: [{ type: 'italic' }] },
          { type: 'text', text: ' where we’re going.' },
        ],
      },
      {
        type: 'letterImage',
        attrs: {
          hash: SHORE,
          alt: 'Two people on a shore at sunset',
          width: 0.36,
          placement: 'free',
          x: 0.7,
          y: 0.02,
          rotate: 4,
          z: 1,
        },
      },
    ],
  } satisfies JSONContent,
  soundtrack: {
    provider: 'spotify',
    src: 'https://open.spotify.com/embed/track/4cOdK2wGLETKBW3PvgPWqT',
  } satisfies EmbedAttrs,
};
