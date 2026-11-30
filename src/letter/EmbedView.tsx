import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { NodeViewWrapper, type ReactNodeViewProps } from '@tiptap/react';
import { XIcon } from '@phosphor-icons/react/dist/csr/X';
import { ICON_SIZE } from '../ui/icons';
import { EMBED_ATTRS, type EmbedAttrs } from '../core/model';
import { copy } from '../copy';
import { EMBED_ALLOW, EMBED_SANDBOX, embedFrame, isAllowedEmbed, reportedHeight, type EmbedFrame } from './embeds';

/** The inline size and shape of an embed's frame. `height` overrides a self-sizing frame's first height. */
export function embedFrameStyle(frame: EmbedFrame, height?: number | null): CSSProperties {
  return frame.kind === 'height' ? { height: height ?? frame.px } : { aspectRatio: frame.ratio };
}

/** The width limit of a card's wrapper, which centres itself in the column; nothing for a full-width player. */
export function embedCardStyle(frame: EmbedFrame): CSSProperties | undefined {
  return frame.maxWidth ? { maxWidth: frame.maxWidth } : undefined;
}

/**
 * The URL a frame loads for an allowed embed. It is the stored source, except
 * that a post from X is asked for its dark card inside a dark theme.
 */
function frameSrc(attrs: EmbedAttrs, dark: boolean): string {
  return attrs.provider === 'x' && dark ? `${attrs.src}&theme=dark` : attrs.src;
}

/**
 * A song or video player, or a post's card. The iframe is drawn only for a
 * source on the provider allowlist; any other source renders nothing at all.
 * Frames load lazily and never start playing on their own. A post's card
 * tells the page how tall it is once it has drawn, and the frame takes that
 * height.
 */
export function EmbedView({ node, editor, selected, deleteNode }: ReactNodeViewProps) {
  const provider = node.attrs[EMBED_ATTRS.provider];
  const src = node.attrs[EMBED_ATTRS.src];
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [height, setHeight] = useState<number | null>(null);
  const [dark, setDark] = useState(false);

  // The theme around the frame decides which of X's two cards is asked for.
  useEffect(() => {
    const scope = frameRef.current?.closest<HTMLElement>('[data-chrome]');
    if (!scope) return;
    const read = () => setDark(scope.dataset.chrome === 'dark');
    read();
    const observer = new MutationObserver(read);
    observer.observe(scope, { attributes: true, attributeFilter: ['data-chrome'] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    setHeight(null);
    const onMessage = (event: MessageEvent) => {
      if (event.source !== frameRef.current?.contentWindow) return;
      const reported = reportedHeight(provider, event.origin, event.data);
      if (reported !== null) setHeight(reported);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [provider, src, dark]);

  const attrs = { provider, src };
  if (!isAllowedEmbed(attrs)) return <NodeViewWrapper className="letter-embed is-empty" />;

  const frame = embedFrame(attrs);
  const editable = editor.isEditable;
  return (
    <NodeViewWrapper
      className={`letter-embed${editable && selected ? ' is-selected' : ''}`}
      data-provider={attrs.provider}
      data-card={frame.maxWidth ? '' : undefined}
      style={embedCardStyle(frame)}
    >
      <iframe
        ref={frameRef}
        className="letter-embed__frame"
        src={frameSrc(attrs, dark)}
        title={copy.letter.embedTitle[attrs.provider]}
        loading="lazy"
        sandbox={EMBED_SANDBOX}
        allow={EMBED_ALLOW}
        referrerPolicy="strict-origin-when-cross-origin"
        style={embedFrameStyle(frame, frame.kind === 'height' && frame.resizes ? height : null)}
      />
      {editable && (
        <button
          type="button"
          className="letter-control letter-control--remove"
          aria-label={copy.editor.removeEmbed}
          title={copy.editor.removeEmbed}
          onMouseDown={(event) => event.preventDefault()}
          onClick={deleteNode}
        >
          <XIcon size={ICON_SIZE.sm} aria-hidden="true" />
        </button>
      )}
    </NodeViewWrapper>
  );
}
