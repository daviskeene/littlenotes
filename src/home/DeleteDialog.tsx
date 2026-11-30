import { useId } from 'react';
import type { Letter } from '../core/model';
import { copy } from '../copy';
import { Button } from '../ui/Button';
import { Modal } from '../ui/Modal';
import { SwapLabel } from '../ui/SwapLabel';

export interface DeleteDialogProps {
  /** The letter being deleted; the dialog is open while this is set. */
  letter: Letter | null;
  /** True while a sent letter is being taken down. */
  busy: boolean;
  /** Why the last take-down failed, shown in the dialog. */
  error: string | null;
  onCancel: () => void;
  /** Deletes the local draft only. */
  onDelete: () => void;
  /** Takes the sent letter down, then deletes the draft. */
  onTakeDown: () => void;
}

/**
 * Confirms deleting a letter. A draft that was never sent can only be deleted.
 * A sent letter offers the two things the writer may mean: remove only this
 * browser's copy, leaving the link live, or take the letter down as well.
 */
export function DeleteDialog({ letter, ...rest }: DeleteDialogProps) {
  return letter ? <DeleteSheet letter={letter} {...rest} /> : null;
}

function DeleteSheet({ letter, busy, error, onCancel, onDelete, onTakeDown }: DeleteDialogProps & { letter: Letter }) {
  const headingId = useId();
  const sent = letter.sent;

  // A take-down in flight finishes by closing the dialog itself, so it cannot be dismissed halfway.
  const close = () => {
    if (!busy) onCancel();
  };

  return (
    <Modal labelledBy={headingId} onClose={close}>
      <h2 id={headingId} className="modal__title">
        {copy.library.deleteConfirmHeading}
      </h2>
      <p className="modal__lede">{sent ? copy.library.deleteSentConfirm : copy.library.deleteDraftConfirm}</p>
      <p className="error-line" role="alert">
        {error}
      </p>
      {sent ? (
        <div className="confirm confirm--stacked">
          <Button
            variant="primary"
            danger
            onClick={() => {
              if (!busy) onTakeDown();
            }}
            aria-disabled={busy || undefined}
            aria-busy={busy || undefined}
          >
            <SwapLabel show={busy ? 'b' : 'a'} a={copy.library.takeDownAndDelete} b={copy.send.takingDown} />
          </Button>
          <Button onClick={onDelete} disabled={busy}>
            {copy.library.deleteCopyOnly}
          </Button>
          <Button variant="quiet" onClick={onCancel} disabled={busy}>
            {copy.common.cancel}
          </Button>
        </div>
      ) : (
        <div className="confirm">
          <Button onClick={onCancel}>{copy.common.cancel}</Button>
          <Button variant="primary" danger onClick={onDelete}>
            {copy.common.delete}
          </Button>
        </div>
      )}
    </Modal>
  );
}
