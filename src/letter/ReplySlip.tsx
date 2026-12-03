import type { CSSProperties, MouseEvent } from 'react';
import { ArrowUpRightIcon } from '@phosphor-icons/react/dist/csr/ArrowUpRight';
import { XIcon } from '@phosphor-icons/react/dist/csr/X';
import { copy } from '../copy';
import type { ReplyRef } from '../core/model';
import { replyContextLabel } from '../core/reply';
import { navigate, notePath } from '../core/route';
import { getTheme } from '../theme/themes';

export interface ReplySlipProps {
  replyTo: ReplyRef;
  /** `read` navigates in-app to the original note; `write` opens it in a new tab and offers a detach button. */
  mode: 'read' | 'write';
  /** False in writer preview (`invitation === 'still'`) so the link looks the same but does nothing. */
  interactive?: boolean;
  /** Called when the writer detaches the reply link; shown only in `write` mode. */
  onRemove?: () => void;
}

/**
 * Compact context slip drawn above a reply note's title, naming the note it
 * replies to with a colour swatch from that note's theme and linking back to
 * it. Shared by the reader (`LetterBody`) and the editor (`LetterEditor`).
 */
export function ReplySlip({ replyTo, mode, interactive = true, onRemove }: ReplySlipProps) {
  const href = notePath(replyTo.remoteId);
  const label = replyContextLabel(replyTo, mode);
  const title = replyTo.title.trim();
  const swatch = getTheme(replyTo.theme).colors.accent;

  const onReadClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (!interactive) {
      event.preventDefault();
      return;
    }
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate(href);
  };

  const linkContent = (
    <>
      <span className="reply-dot" style={{ '--reply-dot': swatch } as CSSProperties} aria-hidden="true" />
      <span className="reply-slip__text">
        <span className="reply-slip__label">{label}</span>
        {title && (
          <>
            <span className="reply-slip__sep" aria-hidden="true">
              {copy.reader.footerSeparator}
            </span>
            <span className="reply-slip__title">{title}</span>
          </>
        )}
      </span>
      <ArrowUpRightIcon className="reply-slip__arrow" />
    </>
  );

  return (
    <div className={mode === 'write' ? 'reply-slip reply-slip--editor' : 'reply-slip'}>
      {mode === 'write' ? (
        <a className="reply-slip__link" href={href} target="_blank" rel="noopener noreferrer">
          {linkContent}
        </a>
      ) : (
        <a
          className="reply-slip__link"
          href={href}
          onClick={onReadClick}
          aria-disabled={!interactive || undefined}
          tabIndex={interactive ? undefined : -1}
        >
          {linkContent}
        </a>
      )}
      {mode === 'write' && onRemove && (
        <button type="button" className="reply-slip__remove" aria-label={copy.reply.detach} onClick={onRemove}>
          <XIcon />
        </button>
      )}
    </div>
  );
}
