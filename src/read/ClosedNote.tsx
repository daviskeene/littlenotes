import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { copy } from '../copy';
import type { AssetRef, AssetResolver, ReplyRef } from '../core/model';
import { replyContextLabel } from '../core/reply';
import { getTheme } from '../theme/themes';
import { formatSentDate } from './sentDate';

export interface ClosedNoteProps {
  /** The sender's name as written, '' when they gave none. */
  from: string;
  /** When the note was sent, or null to leave the date out. */
  sentAt: number | null;
  /** Shown quietly below the date for an unlocked reply note; omitted while a passcode note is sealed. */
  replyTo?: ReplyRef | null;
  /**
   * The note's photos, of which the first few are shown blurred past reading
   * as a hint of what is inside. Empty for a passcode note, whose content is
   * not known until it opens.
   */
  photos: readonly AssetRef[];
  resolveAsset: AssetResolver;
  /** The one action: the open button, or the passcode field. */
  action: ReactNode;
  /** Draws it at rest, with no entrance, for a still preview. */
  still?: boolean;
}

/** At most this many photos are tucked into the closed note. */
const HINT_PHOTOS = 3;

/** How the tucked photos fan out, by how many there are: horizontal offset in px and turn in degrees. */
const FANS: Record<number, readonly (readonly [number, number])[]> = {
  1: [[0, -5]],
  2: [
    [-26, -8],
    [26, 6],
  ],
  3: [
    [-44, -10],
    [0, 3],
    [44, 11],
  ],
};

/**
 * The note before it is opened, drawn on a small piece of the note's own
 * surface: who sent it in the theme's display face, when, and the one way in.
 * A note with photos has a few of them tucked in at the top, blurred so
 * heavily that nothing in them can be read; a note without photos is simply
 * the card. Shared by the friend's page, the writer's preview and the send
 * sheet's thumbnail, so all three always match.
 */
export function ClosedNote({ from, sentAt, replyTo, photos, resolveAsset, action, still = false }: ClosedNoteProps) {
  const name = from.trim();
  const tucked = photos.slice(0, HINT_PHOTOS);
  return (
    <div className="rd-card" data-still={still || undefined} data-photos={tucked.length > 0 || undefined}>
      {tucked.length > 0 && <PhotoHint photos={tucked} resolveAsset={resolveAsset} />}
      <h1 className="rd-card__from">{name ? copy.reader.closedSentBy(name) : copy.reader.closedSentAnonymous}</h1>
      {sentAt !== null && <p className="rd-card__date">{copy.reader.closedSentDate(formatSentDate(sentAt))}</p>}
      {replyTo && (
        <p className="rd-card__reply">
          <span
            className="reply-dot"
            style={{ '--reply-dot': getTheme(replyTo.theme).colors.accent } as CSSProperties}
            aria-hidden="true"
          />
          <span className="rd-card__reply-text">{replyContextLabel(replyTo, 'read')}</span>
        </p>
      )}
      <div className="rd-card__action">{action}</div>
    </div>
  );
}

/** Keeps a tucked photo between a gentle landscape and a gentle portrait, whatever its real shape. */
function frameRatio(asset: AssetRef): number {
  const ratio = asset.width > 0 && asset.height > 0 ? asset.width / asset.height : 0.8;
  return Math.min(1.25, Math.max(0.75, ratio));
}

function PhotoHint({ photos, resolveAsset }: { photos: readonly AssetRef[]; resolveAsset: AssetResolver }) {
  const fan = FANS[photos.length] ?? FANS[1];
  return (
    <div className="rd-hint" aria-hidden="true">
      {photos.map((asset, i) => {
        const [x, turn] = fan[i] ?? [0, 0];
        const style = {
          '--x': `${x}px`,
          '--turn': `${turn}deg`,
          '--ratio': String(frameRatio(asset)),
          zIndex: i === Math.floor(photos.length / 2) ? photos.length : i,
        } as CSSProperties;
        return <HintPhoto key={asset.hash} hash={asset.hash} resolveAsset={resolveAsset} style={style} />;
      })}
    </div>
  );
}

function HintPhoto({ hash, resolveAsset, style }: { hash: string; resolveAsset: AssetResolver; style: CSSProperties }) {
  const [src, setSrc] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    let live = true;
    resolveAsset(hash).then(
      (url) => {
        if (live) setSrc(url);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [hash, resolveAsset]);

  return (
    <span className="rd-hint__photo" style={style}>
      <span className="rd-hint__clip">
        {src && (
          <img
            src={src}
            alt=""
            decoding="async"
            draggable={false}
            data-loaded={loaded || undefined}
            onLoad={() => setLoaded(true)}
          />
        )}
      </span>
    </span>
  );
}
