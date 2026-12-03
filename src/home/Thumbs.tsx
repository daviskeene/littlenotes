import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react';
import type { JSONContent } from '@tiptap/core';
import {
  EMBED_NODE,
  IMAGE_ATTRS,
  IMAGE_NODE,
  isAssetHash,
  type AssetRef,
  type Letter,
  type TemplateId,
} from '../core/model';
import { copy } from '../copy';
import { replyContextLabel } from '../core/reply';
import { embedFrame, isAllowedEmbed } from '../letter/embeds';
import { embedCardStyle, embedFrameStyle } from '../letter/EmbedView';
import { clampImageWidth } from '../letter/imageWidth';
import { collageBlock, collageLayout, type CollagePlace } from '../letter/collage';
import { clampFreeX, fitFreeWidth, readPlacement } from '../letter/placement';
import { getTheme } from '../theme/themes';
import { ThemeScope } from '../theme/ThemeScope';
import { useFontsReady } from '../theme/useFontsReady';
import { TEMPLATE_THEMES } from './notes';
import { readyThumbnail, thumbnailUrl } from './thumbnails';
import { thumbDoc } from './thumbDoc';
import '../letter/letter.css';

/*
 * A miniature is the note as a friend opening it on a phone sees it: its
 * sheet laid out at a 390px phone's width with the note's own stylesheet (the
 * title, body and photo rules shared with the editor and the reader) and that
 * screen's rules for narrow pages, then scaled down as a whole to the card.
 * Text wraps where it wraps on that phone and every photo lands where it
 * lands there, a collage of free photos keeping its arrangement as on that
 * phone (see collage.ts). Stickers are left off (see thumbDoc.ts). A phone's sheet is close to a card's shape, so
 * the scale stays large enough for the title to read. The scale is the card's
 * sheet width over the phone's, which only a measurement can give, so one
 * observer keeps `--mini-k` on every miniature current as cards change size.
 */

/**
 * The phone a miniature is laid out for: its sheet is the 390px screen less
 * the page's 8px gutters (`.page` and `.sheet` in styles/shell.css), and the
 * space inside the sheet is the narrow-screen padding of theme.css. The phone
 * rules that depend on the viewport are applied here and in home.css instead,
 * since the gallery itself may be on a wide screen.
 */
const PHONE_SHEET = 374;
/** Narrowest a free photo is drawn on a phone where it sits in the text, as a fraction of the column (letter.css). */
const PHONE_FREE_PHOTO = 0.72;
const PHONE_PADDING = {
  card: { block: 40, inline: 22 },
  sheet: { block: 40, inline: 22 },
  bare: { block: 20, inline: 14 },
} as const;

interface Fit {
  slot: HTMLElement;
  page: HTMLElement;
}

const fits = new Map<Element, Fit>();
let observer: ResizeObserver | null = null;

function rescale(entries: ResizeObserverEntry[]): void {
  const touched = new Set<Fit>();
  for (const entry of entries) {
    const fit = fits.get(entry.target);
    if (fit) touched.add(fit);
  }
  // Every size is read before any scale is written, so the batch costs one layout.
  const scales = [...touched].map((fit) => [fit, fit.slot.clientWidth / fit.page.offsetWidth] as const);
  for (const [fit, scale] of scales) {
    if (Number.isFinite(scale) && scale > 0) fit.slot.style.setProperty('--mini-k', scale.toFixed(5));
  }
}

function useMiniScale(slot: RefObject<HTMLElement | null>, page: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const fit = slot.current && page.current ? { slot: slot.current, page: page.current } : null;
    if (!fit || typeof ResizeObserver === 'undefined') return;
    observer ??= new ResizeObserver(rescale);
    fits.set(fit.slot, fit);
    fits.set(fit.page, fit);
    observer.observe(fit.slot);
    observer.observe(fit.page);
    return () => {
      observer?.unobserve(fit.slot);
      observer?.unobserve(fit.page);
      fits.delete(fit.slot);
      fits.delete(fit.page);
    };
  }, [slot, page]);
}

/** True once `ref` has come within a screen of the viewport; stays true after. */
function useNearViewport(ref: RefObject<HTMLElement | null>): boolean {
  const [near, setNear] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || near) return;
    if (typeof IntersectionObserver === 'undefined') {
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNear(true);
          observer.disconnect();
        }
      },
      { rootMargin: '100% 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref, near]);
  return near;
}

/** A photo's frame, filled with a card-sized copy of the photo once the frame nears the screen. */
function MiniPhoto({ hash, ratio }: { hash: string; ratio: string | undefined }) {
  const ref = useRef<HTMLSpanElement>(null);
  const near = useNearViewport(ref);
  const [initial] = useState(() => readyThumbnail(hash) ?? null);
  const [src, setSrc] = useState<string | null>(initial);

  useEffect(() => {
    if (!near || src) return;
    let live = true;
    thumbnailUrl(hash).then(
      (url) => live && setSrc(url),
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [hash, near, src]);

  return (
    <span ref={ref} className="letter-image__frame" style={ratio ? { aspectRatio: ratio } : undefined}>
      {/* Only a photo that arrives after the card is drawn fades in; one already made is simply there. */}
      {src && (
        <img
          className="letter-image__img"
          src={src}
          alt=""
          decoding="async"
          draggable={false}
          data-arrived={src === initial ? undefined : ''}
        />
      )}
    </span>
  );
}

/** Text with its marks, as the note draws it; a link is drawn as one but is not one, since the card is the link. */
function inline(node: JSONContent, key: number): ReactNode {
  if (node.type === 'hardBreak') return <br key={key} />;
  if (node.type !== 'text' || !node.text) return null;
  let out: ReactNode = node.text;
  for (const mark of node.marks ?? []) {
    if (mark.type === 'bold') out = <strong>{out}</strong>;
    else if (mark.type === 'italic') out = <em>{out}</em>;
    else if (mark.type === 'underline') out = <u>{out}</u>;
    else if (mark.type === 'strike') out = <s>{out}</s>;
    else if (mark.type === 'code') out = <code>{out}</code>;
    else if (mark.type === 'link') out = <span className="mini__link">{out}</span>;
  }
  return <span key={key}>{out}</span>;
}

interface MiniContext {
  assets: readonly AssetRef[];
  /** Where each top-level block in a collage is drawn on a phone. */
  collage: ReadonlyMap<JSONContent, CollagePlace>;
}

/** The collage place of each top-level block of `body`, by node, as a phone draws it, stickers included in the measure. */
function collagePlaces(body: JSONContent, assets: readonly AssetRef[]): Map<JSONContent, CollagePlace> {
  const nodes = body.content ?? [];
  const aspect = (hash: string) => {
    const asset = assets.find((entry) => entry.hash === hash);
    return asset && asset.width > 0 ? asset.height / asset.width : undefined;
  };
  const layout = collageLayout(
    nodes.map((node) => collageBlock(node.type ?? '', node.attrs, node.type === 'paragraph' && !node.content?.length, aspect)),
  );
  const places = new Map<JSONContent, CollagePlace>();
  layout.forEach((place, i) => {
    if (place) places.set(nodes[i], place);
  });
  return places;
}

function collageStyle(place: CollagePlace): CSSProperties {
  return { '--ck': String(place.scale), '--cx': String(place.left) } as CSSProperties;
}

function children(node: JSONContent, ctx: MiniContext): ReactNode[] {
  return (node.content ?? []).map((child, i) => block(child, i, ctx));
}

/** One node of the document, in the markup the editor's own node views give it, without their controls. */
function block(node: JSONContent, key: number, ctx: MiniContext): ReactNode {
  switch (node.type) {
    case 'text':
    case 'hardBreak':
      return inline(node, key);
    case 'paragraph': {
      const place = ctx.collage.get(node);
      // An empty line in a collage holds a line's height, as the editor's trailing break gives it, to make the collage's room.
      return place ? (
        <p key={key} data-collage="" style={collageStyle(place)}>
          <br />
        </p>
      ) : (
        <p key={key}>{(node.content ?? []).map(inline)}</p>
      );
    }
    case 'heading': {
      const level = node.attrs?.level === 1 ? 'h1' : node.attrs?.level === 2 ? 'h2' : 'h3';
      const Tag = level;
      return <Tag key={key}>{(node.content ?? []).map(inline)}</Tag>;
    }
    case 'bulletList':
      return <ul key={key}>{children(node, ctx)}</ul>;
    case 'orderedList':
      return (
        <ol key={key} start={typeof node.attrs?.start === 'number' ? node.attrs.start : undefined}>
          {children(node, ctx)}
        </ol>
      );
    case 'listItem':
      return <li key={key}>{children(node, ctx)}</li>;
    case 'blockquote':
      return <blockquote key={key}>{children(node, ctx)}</blockquote>;
    case 'horizontalRule':
      return <hr key={key} />;
    case IMAGE_NODE: {
      const hash = node.attrs?.[IMAGE_ATTRS.hash];
      if (!isAssetHash(hash)) return null;
      const asset = ctx.assets.find((a) => a.hash === hash);
      const aspect = asset && asset.width > 0 ? asset.height / asset.width : 0.75;
      const ratio = asset ? `${asset.width} / ${asset.height}` : undefined;
      const placement = readPlacement(node.attrs);
      const stored = clampImageWidth(node.attrs?.[IMAGE_ATTRS.width]);
      const place = placement.placement === 'free' ? ctx.collage.get(node) : undefined;
      if (place) {
        const width = fitFreeWidth(stored, aspect, placement.rotate);
        const style = {
          '--w': String(width),
          '--x': String(clampFreeX(placement.x, width, aspect, placement.rotate)),
          '--y': String(placement.y),
          '--r': String(placement.rotate),
          '--z': String(placement.z),
          '--ratio': ratio ?? '4 / 3',
        } as CSSProperties;
        return (
          <div key={key} className="letter-node" data-placement="free" data-collage="" style={collageStyle(place)}>
            <div className="letter-image" data-placement="free" style={style}>
              <MiniPhoto hash={hash} ratio={ratio} />
            </div>
          </div>
        );
      }
      // Outside a collage, a free photo on a phone sits in the text at its anchor, at least most of the column wide (letter.css).
      const width =
        placement.placement === 'free' ? Math.max(fitFreeWidth(stored, aspect, placement.rotate), PHONE_FREE_PHOTO) : stored;
      const style = { '--w': String(width), '--ratio': ratio ?? '4 / 3' } as CSSProperties;
      return (
        <div key={key} className="letter-node" data-placement="flow">
          <div className="letter-image" data-placement="flow" style={style}>
            <MiniPhoto hash={hash} ratio={ratio} />
          </div>
        </div>
      );
    }
    case EMBED_NODE: {
      const attrs = { provider: node.attrs?.provider, src: node.attrs?.src };
      if (!isAllowedEmbed(attrs)) return null;
      const frame = embedFrame(attrs);
      return (
        <div key={key} className="letter-node">
          <div className="letter-embed" data-card={frame.maxWidth ? '' : undefined} style={embedCardStyle(frame)}>
            <span
              className="letter-embed__frame mini__embed"
              style={embedFrameStyle(frame)}
            />
          </div>
        </div>
      );
    }
    default:
      return null;
  }
}

/** The card's sheet: a slot sized in the card's units, holding the note's sheet at a phone's size, scaled into it. */
function MiniSheet({ surface, children: content }: { surface: keyof typeof PHONE_PADDING; children: ReactNode }) {
  const slot = useRef<HTMLSpanElement>(null);
  const page = useRef<HTMLSpanElement>(null);
  useMiniScale(slot, page);
  const padding = PHONE_PADDING[surface];
  const style = {
    width: PHONE_SHEET,
    '--note-pad-block': `${padding.block}px`,
    '--note-pad-inline': `${padding.inline}px`,
  } as CSSProperties;
  return (
    <span ref={slot} className="mini__slot">
      <span ref={page} className="mini__page" style={style}>
        {content}
      </span>
    </span>
  );
}

/**
 * A note in miniature for its gallery card: the top of the note exactly as it
 * is laid out on a phone, in its theme, with its title, text, photos and
 * players, drawn from the stored letter alone with no editor.
 * Photos load only as the card nears the screen, as card-sized copies. Its
 * words wait a moment for the theme's typefaces, like the note itself does,
 * so a card is first seen in its own type. It is hidden from assistive
 * technology, because the card around it names the note.
 */
export function NoteThumb({ letter }: { letter: Letter }) {
  const fontsReady = useFontsReady(letter.theme);
  const doc = useMemo(() => thumbDoc(letter.body), [letter.body]);
  const surface = getTheme(letter.theme).surface.kind;
  const collage = useMemo(() => collagePlaces(letter.body, letter.assets), [letter.body, letter.assets]);
  const ctx: MiniContext = { assets: letter.assets, collage };
  const title = letter.title.trim();
  const from = letter.from.trim();
  return (
    <ThemeScope
      theme={letter.theme}
      layout="frame"
      className="mini"
      data-note-thumb={letter.id}
      data-fonts={fontsReady ? undefined : 'pending'}
      aria-hidden="true"
    >
      <MiniSheet surface={surface}>
        {letter.replyTo && (
          <span className="mini__reply">
            <span
              className="reply-dot"
              style={{ '--reply-dot': getTheme(letter.replyTo.theme).colors.accent } as CSSProperties}
            />
            <span className="mini__reply-label">{replyContextLabel(letter.replyTo, 'read')}</span>
          </span>
        )}
        {title && <span className="ws-title">{title}</span>}
        <span className="ws-body">{doc.blocks.map((node, i) => block(node, i, ctx))}</span>
        {doc.complete && from && <span className="letter-from">{from}</span>}
      </MiniSheet>
    </ThemeScope>
  );
}

/**
 * A template in miniature: the theme it starts in, with its prompts set where
 * the title and text will go, as the writer will first see them.
 */
export function TemplateThumb({ template }: { template: TemplateId }) {
  const prompts = copy.templates[template];
  const fontsReady = useFontsReady(TEMPLATE_THEMES[template]);
  return (
    <ThemeScope
      theme={TEMPLATE_THEMES[template]}
      layout="frame"
      className="mini"
      data-template-thumb={template}
      data-fonts={fontsReady ? undefined : 'pending'}
      aria-hidden="true"
    >
      <MiniSheet surface={getTheme(TEMPLATE_THEMES[template]).surface.kind}>
        <span className={`ws-title${template === 'blank' ? ' mini__prompt' : ''}`}>{prompts.titlePrompt}</span>
        <span className="ws-body">
          <span className="mini__p mini__prompt">{prompts.bodyPrompt}</span>
        </span>
      </MiniSheet>
    </ThemeScope>
  );
}
