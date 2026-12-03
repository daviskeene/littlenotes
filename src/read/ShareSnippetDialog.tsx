import { useEffect, useId, useMemo, useRef, useState } from 'react';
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
import { rovingIndex } from '../ui/roving';
import { SegmentedControl, type SegmentedOption } from '../ui/SegmentedControl';
import { SwapLabel } from '../ui/SwapLabel';
import {
  combineSnippetBlocks,
  extractSnippetBlocks,
  FULL_NOTE_MAX_CHARS,
  sanitizeSelectionText,
  SNIPPET_FORMAT_ORDER,
  SNIPPET_FORMATS,
  type SnippetFormat,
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
  /** Highlighted text from the note, or null when opened from the footer action. */
  initialSelection: string | null;
  open: boolean;
  onClose: () => void;
}

interface ExcerptChoice {
  id: string;
  tag: string | null;
  text: string;
  isQuote: boolean;
}

const FEEDBACK_MS = 1800;

const FORMAT_OPTIONS: readonly SegmentedOption<SnippetFormat>[] = SNIPPET_FORMAT_ORDER.map((id) => ({
  value: id,
  label: copy.snippet.formats[id],
}));

/** Mounted only while open, so every opening starts cleanly from the reader's current selection. */
export function ShareSnippetDialog({ open, ...rest }: ShareSnippetDialogProps) {
  return open ? <ShareSnippetSheet {...rest} /> : null;
}

function ShareSnippetSheet({ snapshot, theme, initialSelection, onClose }: Omit<ShareSnippetDialogProps, 'open'>) {
  const ids = useId();
  const headingId = `${ids}-heading`;
  const themeObj = getTheme(theme);

  const cleanSelection = useMemo(
    () => (initialSelection ? sanitizeSelectionText(initialSelection) : ''),
    [initialSelection],
  );
  const cleanTitle = useMemo(() => sanitizeSelectionText(snapshot.title), [snapshot.title]);
  const cleanFrom = useMemo(() => sanitizeSelectionText(snapshot.from), [snapshot.from]);

  const choices = useMemo<ExcerptChoice[]>(() => {
    const blocks = extractSnippetBlocks(snapshot.body);
    const list: ExcerptChoice[] = [];

    if (cleanSelection) {
      list.push({
        id: 'selection',
        tag: copy.snippet.selectedText,
        text: cleanSelection,
        isQuote: false,
      });
    }

    for (const block of blocks) {
      list.push({
        id: block.id,
        tag: null,
        text: block.text,
        isQuote: block.kind === 'quote',
      });
    }

    if (blocks.length > 1) {
      const combined = combineSnippetBlocks(blocks);
      if (combined.length > 0 && combined.length <= FULL_NOTE_MAX_CHARS) {
        list.push({
          id: 'all',
          tag: copy.snippet.fullNote,
          text: combined,
          isQuote: false,
        });
      }
    }

    if (list.length === 0 && cleanTitle) {
      list.push({
        id: 'title',
        tag: null,
        text: cleanTitle,
        isQuote: false,
      });
    }

    return list;
  }, [snapshot.body, cleanSelection, cleanTitle]);

  const [format, setFormat] = useState<SnippetFormat>('card');
  const [selectedId, setSelectedId] = useState<string>(() => choices[0]?.id ?? '');
  const [includeTitle, setIncludeTitle] = useState<boolean>(() => Boolean(cleanTitle));
  const [includeFrom, setIncludeFrom] = useState<boolean>(() => Boolean(cleanFrom));
  const [busy, setBusy] = useState<'save' | 'copy' | 'share' | null>(null);
  const [feedback, setFeedback] = useState<'saved' | 'copied' | null>(null);
  const [statusMessage, setStatusMessage] = useState('');
  const [error, setError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const excerptButtons = useRef<(HTMLButtonElement | null)[]>([]);
  const feedbackTimer = useRef<number | undefined>(undefined);
  const mounted = useRef(true);

  const canCopy = useMemo(() => canCopyPngImage(), []);
  const canShare = useMemo(() => canNativeSharePngImage(), []);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.clearTimeout(feedbackTimer.current);
    };
  }, []);

  const activeChoice = useMemo(
    () => choices.find((item) => item.id === selectedId) ?? choices[0] ?? null,
    [choices, selectedId],
  );

  const excerptText = activeChoice?.text ?? '';
  const showTitleToggle = Boolean(cleanTitle && cleanTitle !== excerptText);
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
          excerpt: excerptText,
          title: cleanTitle,
          from: cleanFrom,
          includeTitle: showTitleToggle && includeTitle,
          includeFrom: showFromToggle && includeFrom,
          isQuote: activeChoice?.isQuote,
        });
      } catch {
        // Leave prior frame intact if context is unavailable.
      }
    };

    draw();
    void ensureSnippetFonts(themeObj).then(() => {
      if (!cancelled) draw();
    });

    return () => {
      cancelled = true;
    };
  }, [themeObj, format, excerptText, cleanTitle, cleanFrom, includeTitle, includeFrom, showTitleToggle, showFromToggle, activeChoice?.isQuote]);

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
      await ensureSnippetFonts(themeObj);
      drawSnippetToCanvas(canvas, {
        theme: themeObj,
        format,
        excerpt: excerptText,
        title: cleanTitle,
        from: cleanFrom,
        includeTitle: showTitleToggle && includeTitle,
        includeFrom: showFromToggle && includeFrom,
        isQuote: activeChoice?.isQuote,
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

          {choices.length > 1 && (
            <div className="sp-section">
              <p id={`${ids}-excerpt`} className="sp-label">
                {copy.snippet.excerptLabel}
              </p>
              <div className="sp-excerpts" role="radiogroup" aria-labelledby={`${ids}-excerpt`}>
                {choices.map((choice, index) => {
                  const active = choice.id === activeChoice?.id;
                  return (
                    <button
                      key={choice.id}
                      ref={(el) => {
                        excerptButtons.current[index] = el;
                      }}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      tabIndex={active ? 0 : -1}
                      className="sp-excerpt"
                      onClick={() => {
                        setSelectedId(choice.id);
                        setError(null);
                      }}
                      onKeyDown={(event) => {
                        const next = rovingIndex(event, index, choices.length);
                        if (next === null) return;
                        event.preventDefault();
                        setSelectedId(choices[next].id);
                        setError(null);
                        excerptButtons.current[next]?.focus();
                      }}
                    >
                      {choice.tag && <span className="sp-excerpt__tag">{choice.tag}</span>}
                      <span className="sp-excerpt__text">{choice.text}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {(showTitleToggle || showFromToggle) && (
            <div className="sp-toggles">
              {showTitleToggle && (
                <label className="sp-toggle">
                  <input
                    type="checkbox"
                    checked={includeTitle}
                    onChange={(event) => setIncludeTitle(event.target.checked)}
                  />
                  <span>{copy.snippet.includeTitle}</span>
                </label>
              )}
              {showFromToggle && (
                <label className="sp-toggle">
                  <input
                    type="checkbox"
                    checked={includeFrom}
                    onChange={(event) => setIncludeFrom(event.target.checked)}
                  />
                  <span>{copy.snippet.includeFrom}</span>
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
            {canShare && (
              <Button
                variant="primary"
                icon={<ExportIcon size={ICON_SIZE.sm} />}
                onClick={() => void handleShare()}
                aria-busy={busy === 'share' || undefined}
                disabled={busy !== null}
              >
                {copy.snippet.share}
              </Button>
            )}
            <Button
              variant={canShare ? 'secondary' : 'primary'}
              icon={<DownloadSimpleIcon size={ICON_SIZE.sm} />}
              onClick={() => void handleSave()}
              aria-busy={busy === 'save' || undefined}
              disabled={busy !== null}
            >
              <SwapLabel show={feedback === 'saved' ? 'b' : 'a'} a={copy.snippet.saveImage} b={copy.snippet.saved} />
            </Button>
            {canCopy && (
              <Button
                variant="secondary"
                icon={<CopyIcon size={ICON_SIZE.sm} />}
                onClick={() => void handleCopy()}
                aria-busy={busy === 'copy' || undefined}
                disabled={busy !== null}
              >
                <SwapLabel show={feedback === 'copied' ? 'b' : 'a'} a={copy.snippet.copyImage} b={copy.snippet.copied} />
              </Button>
            )}
          </footer>
        </div>
      </div>
    </Modal>
  );
}
