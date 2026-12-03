import { useLayoutEffect, useRef, useState } from 'react';
import { copy } from '../copy';
import type { AssetRef, AssetResolver, ReplyRef } from '../core/model';
import type { ThemeId } from '../theme/ids';
import { ThemeScope } from '../theme/ThemeScope';
import { ClosedNote } from './ClosedNote';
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
  className,
}: NoteThumbnailProps) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0);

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
          <div className="rd-closed">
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
        </ThemeScope>
      )}
    </div>
  );
}

function noop(): void {}
