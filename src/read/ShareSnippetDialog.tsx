import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { CheckIcon } from '@phosphor-icons/react/dist/csr/Check';
import { CopyIcon } from '@phosphor-icons/react/dist/csr/Copy';
import { DownloadSimpleIcon } from '@phosphor-icons/react/dist/csr/DownloadSimple';
import { ExportIcon } from '@phosphor-icons/react/dist/csr/Export';
import { XIcon } from '@phosphor-icons/react/dist/csr/X';
import { copy } from '../copy';
import type { LetterSnapshot } from '../core/model';
import { getTheme, type ThemeId } from '../theme/themes';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { ICON_SIZE } from '../ui/icons';
import { Modal } from '../ui/Modal';
import { SegmentedControl, type SegmentedOption } from '../ui/SegmentedControl';
import { SwapLabel } from '../ui/SwapLabel';
import {
  planSnippetActions,
  sanitizeSelectionText,
  SNIPPET_FORMAT_ORDER,
  SNIPPET_FORMATS,
  type SnippetActionKind,
  type SnippetFormat,
  type SnippetSelection,
} from './snippet';
import {
  canCopyPngImage,
  canNativeSharePngImage,
  copyCanvasToClipboard,
  downloadCanvasAsPng,
  drawSnippetToCanvas,
  ensureSnippetFonts,
  shareCanvasAsPng,
} from './snippetCanvas';
import './ShareSnippetDialog.css';

export interface ShareSnippetDialogProps {
  snapshot: LetterSnapshot;
  theme: ThemeId;
  /** The body text and inline formatting the reader highlighted on the note. */
  selection: SnippetSelection | null;
  open: boolean;
  onClose: () => void;
}

const FEEDBACK_MS = 1800;

const FORMAT_OPTIONS: readonly SegmentedOption<SnippetFormat>[] = SNIPPET_FORMAT_ORDER.map((id) => ({
  value: id,
  label: copy.snippet.formats[id],
}));

function prefersTouchPointer(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;
}

/** Mounted only while open with a selection, so every opening starts cleanly from what the reader highlighted. */
export function ShareSnippetDialog({ open, selection, ...rest }: ShareSnippetDialogProps) {
  return open && selection && selection.runs.length > 0 ? <ShareSnippetSheet {...rest} selection={selection} /> : null;
}

function ShareSnippetSheet({
  snapshot,
  theme,
  selection,
  onClose,
}: Omit<ShareSnippetDialogProps, 'open' | 'selection'> & { selection: SnippetSelection }) {
  const ids = useId();
  const headingId = `${ids}-heading`;
  const themeObj = getTheme(theme);

  const cleanTitle = useMemo(() => sanitizeSelectionText(snapshot.title), [snapshot.title]);
  const cleanFrom = useMemo(() => sanitizeSelectionText(snapshot.from), [snapshot.from]);

  const [format, setFormat] = useState<SnippetFormat>('card');
  const [includeTitle, setIncludeTitle] = useState<boolean>(() => Boolean(cleanTitle));
  const [includeFrom, setIncludeFrom] = useState<boolean>(() => Boolean(cleanFrom));
  const [busy, setBusy] = useState<SnippetActionKind | null>(null);
  const [feedback, setFeedback] = useState<'saved' | 'copied' | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const feedbackTimer = useRef<number | undefined>(undefined);
  const mounted = useRef(true);

  const actionPlan = useMemo(
    () =>
      planSnippetActions({
        canCopy: canCopyPngImage(),
        canShare: canNativeSharePngImage(),
        prefersTouch: prefersTouchPointer(),
      }),
    [],
  );

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.clearTimeout(feedbackTimer.current);
    };
  }, []);

  const showTitleToggle = Boolean(cleanTitle && cleanTitle !== selection.text);
  const showFromToggle = Boolean(cleanFrom);
  const spec = SNIPPET_FORMATS[format];

  // Draw immediately so the card is visible at once, then redraw after fonts settle.
  useEffect(() => {
    let cancelled = false;
    const draw = () => {
      const canvas = canvasRef.current;
      if (!canvas || cancelled) return;
      try {
        drawSnippetToCanvas(canvas, {
          theme: themeObj,
          format,
          excerpt: selection.text,
          excerptRuns: selection.runs,
          title: cleanTitle,
          from: cleanFrom,
          includeTitle: showTitleToggle && includeTitle,
          includeFrom: showFromToggle && includeFrom,
          isQuote: selection.isQuote,
        });
      } catch {
        // Leave prior frame intact if context is unavailable.
      }
    };

    draw();
    void ensureSnippetFonts(themeObj, selection.runs).then(() => {
      if (!cancelled) draw();
    });

    return () => {
      cancelled = true;
    };
  }, [themeObj, format, selection, cleanTitle, cleanFrom, includeTitle, includeFrom, showTitleToggle, showFromToggle]);

  const showFeedback = (kind: 'saved' | 'copied', announcement: string) => {
    window.clearTimeout(feedbackTimer.current);
    setFeedback(kind);
    setStatusMessage(announcement);
    feedbackTimer.current = window.setTimeout(() => {
      if (mounted.current) setFeedback(null);
    }, FEEDBACK_MS);
  };

  const handleSave = async () => {
    const canvas = canvasRef.current;
    if (!canvas || busy) return;
    setError(null);
    setBusy('save');
    try {
      await ensureSnippetFonts(themeObj, selection.runs);
      drawSnippetToCanvas(canvas, {
        theme: themeObj,
        format,
        excerpt: selection.text,
        excerptRuns: selection.runs,
        title: cleanTitle,
        from: cleanFrom,
        includeTitle: showTitleToggle && includeTitle,
        includeFrom: showFromToggle && includeFrom,
        isQuote: selection.isQuote,
      });
      await downloadCanvasAsPng(canvas, copy.snippet.fileName);
      if (mounted.current) showFeedback('saved', copy.snippet.savedStatus);
    } catch {
      if (mounted.current) setError(copy.snippet.exportFailed);
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const handleCopy = async () => {
    const canvas = canvasRef.current;
    if (!canvas || busy) return;
    setError(null);
    setBusy('copy');
    try {
      // Called directly inside the click gesture so Safari preserves clipboard user activation.
      await copyCanvasToClipboard(canvas);
      if (mounted.current) showFeedback('copied', copy.snippet.copiedStatus);
    } catch {
      if (mounted.current) setError(copy.snippet.copyFailed);
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const handleShare = async () => {
    const canvas = canvasRef.current;
    if (!canvas || busy) return;
    setError(null);
    setBusy('share');
    try {
      // Called directly inside the click gesture so mobile browsers preserve Web Share user activation.
      await shareCanvasAsPng(canvas, copy.snippet.fileName, copy.meta.appTitle);
    } catch {
      if (mounted.current) setError(copy.snippet.exportFailed);
    } finally {
      if (mounted.current) setBusy(null);
    }
  };

  const runAction = (kind: SnippetActionKind) => {
    if (kind === 'copy') void handleCopy();
    else if (kind === 'save') void handleSave();
    else void handleShare();
  };

  const renderPrimary = (kind: SnippetActionKind) => {
    const done = (kind === 'copy' && feedback === 'copied') || (kind === 'save' && feedback === 'saved');
    const icon = done ? (
      <CheckIcon size={ICON_SIZE.sm} />
    ) : kind === 'copy' ? (
      <CopyIcon size={ICON_SIZE.sm} />
    ) : kind === 'save' ? (
      <DownloadSimpleIcon size={ICON_SIZE.sm} />
    ) : (
      <ExportIcon size={ICON_SIZE.sm} />
    );

    const content =
      kind === 'copy' ? (
        <SwapLabel show={feedback === 'copied' ? 'b' : 'a'} a={copy.snippet.copyImage} b={copy.snippet.copied} />
      ) : kind === 'save' ? (
        <SwapLabel show={feedback === 'saved' ? 'b' : 'a'} a={copy.snippet.saveImage} b={copy.snippet.saved} />
      ) : (
        copy.snippet.share
      );

    return (
      <Button
        variant="primary"
        className="sp-actions__primary"
        icon={icon}
        onClick={() => runAction(kind)}
        aria-busy={busy === kind || undefined}
        disabled={busy !== null}
      >
        {content}
      </Button>
    );
  };

  const renderSecondary = (kind: SnippetActionKind) => {
    const done = (kind === 'copy' && feedback === 'copied') || (kind === 'save' && feedback === 'saved');
    const label =
      kind === 'copy'
        ? done
          ? copy.snippet.copied
          : copy.snippet.copyImage
        : kind === 'save'
          ? done
            ? copy.snippet.saved
            : copy.snippet.saveImage
          : copy.snippet.share;

    const icon = done ? (
      <CheckIcon aria-hidden="true" />
    ) : kind === 'copy' ? (
      <CopyIcon aria-hidden="true" />
    ) : kind === 'save' ? (
      <DownloadSimpleIcon aria-hidden="true" />
    ) : (
      <ExportIcon aria-hidden="true" />
    );

    return (
      <IconButton
        key={kind}
        variant="filled"
        size="md"
        className="sp-actions__icon"
        label={label}
        title={label}
        icon={icon}
        onClick={() => runAction(kind)}
        aria-busy={busy === kind || undefined}
        disabled={busy !== null}
      />
    );
  };

  return (
    <Modal labelledBy={headingId} onClose={onClose} tone={themeObj.chrome}>
      <div className="sp-sheet">
        <header className="sp-header">
          <h2 id={headingId} className="modal__title">
            {copy.snippet.heading}
          </h2>
          <IconButton
            className="sp-close"
            size="sm"
            label={copy.common.close}
            icon={<XIcon aria-hidden="true" />}
            onClick={onClose}
          />
        </header>

        <div className="sp-stage" data-format={format}>
          <canvas
            ref={canvasRef}
            className="sp-canvas"
            style={{ aspectRatio: `${spec.width} / ${spec.height}` }}
            role="img"
            aria-label={copy.snippet.previewLabel}
          />
        </div>

        <div className="sp-controls">
          <SegmentedControl
            label={copy.snippet.formatLabel}
            options={FORMAT_OPTIONS}
            value={format}
            onChange={setFormat}
          />

          {(showTitleToggle || showFromToggle) && (
            <div className="sp-toggles">
              {showTitleToggle && (
                <label className="sp-toggle">
                  <span>{copy.snippet.includeTitle}</span>
                  <input
                    className="sp-switch"
                    type="checkbox"
                    role="switch"
                    checked={includeTitle}
                    onChange={(event) => setIncludeTitle(event.target.checked)}
                  />
                </label>
              )}
              {showFromToggle && (
                <label className="sp-toggle">
                  <span>{copy.snippet.includeFrom}</span>
                  <input
                    className="sp-switch"
                    type="checkbox"
                    role="switch"
                    checked={includeFrom}
                    onChange={(event) => setIncludeFrom(event.target.checked)}
                  />
                </label>
              )}
            </div>
          )}

          <p className="error-line sp-error" role="alert">
            {error}
          </p>
          <p className="sr-only" role="status">
            {statusMessage}
          </p>

          <footer className="sp-actions">
            {renderPrimary(actionPlan.primary)}
            {actionPlan.secondary.map(renderSecondary)}
          </footer>
        </div>
      </div>
    </Modal>
  );
}
