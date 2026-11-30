import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CaretLeftIcon } from '@phosphor-icons/react/dist/csr/CaretLeft';
import { copy } from '../copy';
import type { AssetResolver, LetterSnapshot } from '../core/model';
import { getTheme } from '../theme/themes';
import { FloatingBar } from '../ui/FloatingBar';
import { IconButton } from '../ui/IconButton';
import { useModal } from '../ui/useModal';
import { NoteStage } from './NoteStage';
import './ReadView.css';

export interface NotePreviewProps {
  /** The note exactly as it would be uploaded if it were sent now. */
  snapshot: LetterSnapshot;
  resolveAsset: AssetResolver;
  /** Leaves the preview and returns to editing. */
  onExit: () => void;
}

/**
 * Shows a note the way its recipient will see it, starting closed, without
 * sending anything: the same `NoteStage` the friend's page draws, from the
 * local snapshot, with no network. It covers the whole window over the
 * editor, which stays mounted beneath and inert. Escape, or the back button
 * floating at the top left where the editor keeps its own, returns to
 * editing; nothing else is added, so the rest of the window, the song's
 * player at the bottom included, is exactly what the friend will see. The
 * song starts only when the writer opens the note, which is the press that
 * allows it.
 */
export function NotePreview({ snapshot, resolveAsset, onExit }: NotePreviewProps) {
  const [open, setOpen] = useState(false);
  const layerRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);

  useModal(layerRef, frameRef, onExit);

  return createPortal(
    <div ref={layerRef} className="rd-preview">
      <div ref={frameRef} className="rd-preview__frame" tabIndex={-1}>
        <NoteStage
          theme={snapshot.theme}
          from={snapshot.from}
          sentAt={snapshot.sentAt}
          snapshot={snapshot}
          resolveAsset={resolveAsset}
          open={open}
          onOpen={() => setOpen(true)}
          invitation="still"
        />
      </div>
      {/* The back button takes the chrome tone of the note's theme, as the editor's does. */}
      <div data-chrome={getTheme(snapshot.theme).chrome}>
        <FloatingBar placement="top-start" className="rd-preview__back">
          <IconButton label={copy.preview.backToEditing} icon={<CaretLeftIcon />} onClick={onExit} />
        </FloatingBar>
      </div>
    </div>,
    document.body,
  );
}
