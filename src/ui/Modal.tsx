import { useRef, type ReactNode, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import type { ChromeTone } from '../theme/themes';
import { useModal } from './useModal';
import './modal.css';

interface ModalProps {
  /** Id of the element that names the dialog, normally its heading. */
  labelledBy: string;
  /** Called on Escape and on a press on the backdrop. */
  onClose: () => void;
  /** Lets the caller move focus back to the sheet itself, for example after the control that had it is removed. */
  sheetRef?: RefObject<HTMLDivElement | null>;
  /**
   * The chrome tone of the sheet. A modal is rendered into `<body>`, outside
   * any ThemeScope, so it is light unless the caller passes the theme's
   * `chrome` tone to keep it dark over a dark note.
   */
  tone?: ChromeTone;
  children: ReactNode;
}

/**
 * A modal dialog over the dimmed page, centred on wide screens and rising
 * from the bottom edge on phones. Render it only while open: mounting traps focus,
 * makes the rest of the page inert and stops it scrolling, and unmounting
 * undoes all of that and returns focus to whatever had it before.
 */
export function Modal({ labelledBy, onClose, sheetRef, tone = 'light', children }: ModalProps) {
  const backdropRef = useRef<HTMLDivElement>(null);
  const ownSheetRef = useRef<HTMLDivElement>(null);
  const sheet = sheetRef ?? ownSheetRef;

  useModal(backdropRef, sheet, onClose);

  return createPortal(
    <div
      ref={backdropRef}
      className="modal-backdrop"
      data-chrome={tone}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div ref={sheet} className="modal" role="dialog" aria-modal="true" aria-labelledby={labelledBy} tabIndex={-1}>
        {children}
      </div>
    </div>,
    document.body,
  );
}
