import { useEffect, useId, useMemo, useRef } from 'react';
import { EditorContent, useEditor } from '@tiptap/react';
import type { JSONContent } from '@tiptap/core';
import type { AssetRef, AssetResolver, ReplyRef } from '../core/model';
import { letterContent, letterExtensions, type LetterMedia } from './extensions';
import { ReplySlip } from './ReplySlip';
import './letter.css';

/** The read-only rendering of a letter on the sheet, shared by the reader and the send preview. */
export interface LetterBodyProps {
  title: string;
  /** Sender name, '' when unset. */
  from: string;
  body: JSONContent;
  /** Turns the image hashes in `body` into loadable URLs. */
  resolveAsset: AssetResolver;
  /**
   * The letter's image records. Optional, but when given each photo's space is
   * reserved at its true aspect ratio before it loads, so nothing jumps.
   */
  assets?: readonly AssetRef[];
  /** When this note is a reply, shown above the title with a link back to the original note. */
  replyTo?: ReplyRef | null;
  /** False in writer preview so the reply link stays inert. */
  replyInteractive?: boolean;
}

export function LetterBody({
  title,
  from,
  body,
  resolveAsset,
  assets,
  replyTo,
  replyInteractive = true,
}: LetterBodyProps) {
  const resolveRef = useRef(resolveAsset);
  resolveRef.current = resolveAsset;
  const assetsRef = useRef(assets);
  assetsRef.current = assets;

  // One editor per mount: the media lookups read the latest props through refs.
  const extensions = useMemo(() => {
    const media: LetterMedia = {
      resolveAsset: (hash) => resolveRef.current(hash),
      assetFor: (hash) => assetsRef.current?.find((asset) => asset.hash === hash),
    };
    return letterExtensions(media);
  }, []);

  // The image records travel with the body, so the body alone decides when the content changes.
  const content = useMemo(() => letterContent(body, assetsRef.current), [body]);

  const editor = useEditor(
    {
      extensions,
      content,
      editable: false,
      // Tiptap marks every editor root as a textbox; a letter being read is part of the article instead.
      editorProps: { attributes: { class: 'ws-body', role: 'none' } },
    },
    [],
  );

  const firstContent = useRef(content);
  useEffect(() => {
    if (content === firstContent.current) return;
    firstContent.current = content;
    editor.commands.setContent(content, { emitUpdate: false });
  }, [editor, content]);

  const titleId = useId();
  return (
    <article className="letter" aria-labelledby={title ? titleId : undefined}>
      {replyTo && <ReplySlip replyTo={replyTo} mode="read" interactive={replyInteractive} />}
      {title && (
        <h1 id={titleId} className="ws-title">
          {title}
        </h1>
      )}
      <EditorContent editor={editor} />
      {from && <p className="letter-from">{from}</p>}
    </article>
  );
}
