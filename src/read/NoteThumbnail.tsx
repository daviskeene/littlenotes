import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { copy } from '../copy';
import type { AssetRef, AssetResolver, ReplyRef } from '../core/model';
import type { ThemeId } from '../theme/ids';
import { ThemeScope } from '../theme/ThemeScope';
import { ClosedNote } from './ClosedNote';
import { playThumbnailOpening } from './opening';
import { DEFAULT_OPENING_ID, type OpeningId } from './openingIds';
import { PasscodeField } from './PasscodeField';
import './ReadView.css';

export interface NoteThumbnailProps {
  theme: ThemeId;
  from: string;
  /** When it was sent, or null for a note not sent yet, which shows as sent today. */
  sentAt: number | null;
  /** Reply reference shown on unlocked link notes; hidden while locked behind a passcode. */
  replyTo?: ReplyRef | null;
  photos: readonly AssetRef[];
  resolveAsset: AssetResolver;
  /** Shows the passcode field in place of the open button. */
  locked: boolean;
  /** Which opening animation to demonstrate when `previewTrigger` increments. */
  opening?: OpeningId;
  /** Increment to play a short preview of `opening` on the miniature closed note. */
  previewTrigger?: number;
  className?: string;
}

/** The phone screen the thumbnail is a picture of, in CSS pixels. */
const SCREEN_WIDTH = 390;
const SCREEN_HEIGHT = 720;

const idle = { kind: 'idle' } as const;

/**
 * A still picture of how a note will look closed on the friend's phone,
 * drawn by the same `ClosedNote` the friend's page uses at a phone's size and
 * scaled down to whatever width it is given. Nothing in it can be focused or
 * pressed, and it is hidden from assistive technology, since it only
 * illustrates the choices beside it.
 */
export function NoteThumbnail({
  theme,
  from,
  sentAt,
  replyTo,
  photos,
  resolveAsset,
  locked,
  opening = DEFAULT_OPENING_ID,
  previewTrigger = 0,
  className,
}: NoteThumbnailProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const closedRef = useRef<HTMLDivElement>(null);
  const effectHostRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);
  const scaleRef = useRef(scale);
  scaleRef.current = scale;
  const openingRef = useRef(opening);
  openingRef.current = opening;

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!box) return;
    const measure = () => setScale(box.clientWidth / SCREEN_WIDTH);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (previewTrigger === 0 || scaleRef.current <= 0) return;
    const host = effectHostRef.current;
    const closed = closedRef.current;
    if (!host) return;
    const card = closed?.querySelector<HTMLElement>('.rd-card') ?? closed;
    const button = closed?.querySelector<HTMLElement>('.rd-open, .rd-lock__go');
    let origin = { x: SCREEN_WIDTH / 2, y: SCREEN_HEIGHT * 0.56 };
    if (button && closed) {
      const closedBox = closed.getBoundingClientRect();
      const btnBox = button.getBoundingClientRect();
      if (closedBox.width > 0 && closedBox.height > 0) {
        origin = {
          x: ((btnBox.left + btnBox.width / 2 - closedBox.left) / closedBox.width) * SCREEN_WIDTH,
          y: ((btnBox.top + btnBox.height / 2 - closedBox.top) / closedBox.height) * SCREEN_HEIGHT,
        };
      }
    }
    return playThumbnailOpening({
      host,
      card,
      opening: openingRef.current,
      width: SCREEN_WIDTH,
      height: SCREEN_HEIGHT,
      origin,
    });
  }, [previewTrigger]);

  return (
    <div
      ref={boxRef}
      className={`rd-thumb${className ? ` ${className}` : ''}`}
      style={{ aspectRatio: `${SCREEN_WIDTH} / ${SCREEN_HEIGHT}` }}
      aria-hidden="true"
      inert
    >
      {scale > 0 && (
        <ThemeScope
          theme={theme}
          layout="frame"
          className="rd rd-thumb__screen"
          style={{ width: SCREEN_WIDTH, height: SCREEN_HEIGHT, transform: `scale(${scale})` }}
        >
          <div ref={closedRef} className="rd-closed">
            <ClosedNote
              from={from}
              sentAt={sentAt ?? Date.now()}
              replyTo={locked ? null : replyTo}
              photos={photos}
              resolveAsset={resolveAsset}
              still
              action={
                locked ? (
                  <PasscodeField value="" onChange={noop} onSubmit={noop} attempt={idle} still />
                ) : (
                  <span className="rd-open">{copy.reader.open}</span>
                )
              }
            />
          </div>
          <div ref={effectHostRef} className="rd-thumb__effect" aria-hidden="true" />
        </ThemeScope>
      )}
    </div>
  );
}

function noop(): void {}
