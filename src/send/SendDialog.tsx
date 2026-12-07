import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { Icon } from '@phosphor-icons/react/dist/lib/types';
import { ConfettiIcon } from '@phosphor-icons/react/dist/csr/Confetti';
import { EnvelopeOpenIcon } from '@phosphor-icons/react/dist/csr/EnvelopeOpen';
import { EnvelopeSimpleOpenIcon } from '@phosphor-icons/react/dist/csr/EnvelopeSimpleOpen';
import { FlowerIcon } from '@phosphor-icons/react/dist/csr/Flower';
import { FlowerTulipIcon } from '@phosphor-icons/react/dist/csr/FlowerTulip';
import { HeartIcon } from '@phosphor-icons/react/dist/csr/Heart';
import { PlayIcon } from '@phosphor-icons/react/dist/csr/Play';
import { ShuffleIcon } from '@phosphor-icons/react/dist/csr/Shuffle';
import { SparkleIcon } from '@phosphor-icons/react/dist/csr/Sparkle';
import { XIcon } from '@phosphor-icons/react/dist/csr/X';
import { copy } from '../copy';
import { BackupFormatError, getLetter, importBackup, localAssetResolver } from '../core/drafts';
import { LIMITS, type Letter, type SentRecord, type Visibility } from '../core/model';
import { generatePassphrase } from '../core/passphrase';
import {
  deleteRemoteLetter,
  fetchLetterOpens,
  letterUrl,
  RemoteError,
  sendLetter,
  type SendProgress,
} from '../core/remote';
import { NoteThumbnail } from '../read/NoteThumbnail';
import { OPENING_IDS, type OpeningId } from '../read/openingIds';
import { getTheme } from '../theme/themes';
import { Button } from '../ui/Button';
import { IconButton } from '../ui/IconButton';
import { Modal } from '../ui/Modal';
import { rovingIndex } from '../ui/roving';
import { SegmentedControl } from '../ui/SegmentedControl';
import { SwapLabel } from '../ui/SwapLabel';
import { saveBackupFile } from '../write/backupFile';
import { copyText } from './clipboard';
import { claimBackupHint, isBodyEmpty, safeLocalStorage, sendFailure, type SendFailure } from './sendLogic';
import { TURNSTILE_SITE_KEY, TurnstileWidget } from './TurnstileWidget';
import './SendDialog.css';

const OPENING_ICONS: Record<OpeningId, Icon> = {
  bloom: FlowerIcon,
  confetti: ConfettiIcon,
  sparkles: SparkleIcon,
  hearts: HeartIcon,
  unfold: EnvelopeOpenIcon,
  petals: FlowerTulipIcon,
};

export interface SendDialogProps {
  letter: Letter;
  open: boolean;
  onClose: () => void;
  /** Called with the letter after its `sent` record changes, so the caller can persist and re-render it. */
  onLetterChange: (letter: Letter) => void;
  /** Called when the writer chooses a different opening animation, so the draft persists immediately. */
  onOpeningChange?: (opening: OpeningId) => void;
}

/** Mounted only while open, so every opening starts from the letter as it is now. */
export function SendDialog({ open, ...rest }: SendDialogProps) {
  return open ? <SendSheet {...rest} /> : null;
}

type View = 'form' | 'confirmTakeDown';
type Busy = 'sending' | 'takingDown' | null;
type Notice = 'sent' | 'updated' | 'takenDown' | null;
type CopyTarget = 'link' | 'passcode';

/** Uploads that finish sooner than this never show the button's progress fill, so fast sends stay still. */
const PROGRESS_DELAY_MS = 800;
/** How long "Copied" stays on a copy button. */
const COPIED_MS = 1800;

function isOnline(): boolean {
  return typeof navigator === 'undefined' || navigator.onLine !== false;
}

function SendSheet({ letter, onClose, onLetterChange, onOpeningChange }: Omit<SendDialogProps, 'open'>) {
  const ids = useId();
  const headingId = `${ids}-heading`;
  const ruleId = `${ids}-rule`;
  const openingLabelId = `${ids}-opening`;

  const [sent, setSent] = useState<SentRecord | null>(letter.sent);
  const [view, setView] = useState<View>('form');
  const [visibility, setVisibility] = useState<Visibility>(letter.sent?.visibility ?? 'link');
  const [opening, setOpening] = useState<OpeningId>(letter.opening);
  const [previewTrigger, setPreviewTrigger] = useState(0);
  const [passcode, setPasscode] = useState(letter.sent?.passcode ?? '');
  const [passcodeInvalid, setPasscodeInvalid] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [failure, setFailure] = useState<SendFailure | null>(null);
  const [backupHint, setBackupHint] = useState<'shown' | 'saved' | null>(null);
  const [backupMessage, setBackupMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [copied, setCopied] = useState<CopyTarget | null>(null);
  const [copyError, setCopyError] = useState<CopyTarget | null>(null);
  const [opens, setOpens] = useState<number | null>(null);
  const [turnstileToken, setTurnstileToken] = useState<string | null>(null);
  const [turnstileReset, setTurnstileReset] = useState(0);

  const sheetRef = useRef<HTMLDivElement>(null);
  const linkRef = useRef<HTMLInputElement>(null);
  const passcodeRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const copyLinkRef = useRef<HTMLButtonElement>(null);
  const takeDownRef = useRef<HTMLButtonElement>(null);
  const openingButtons = useRef<(HTMLButtonElement | null)[]>([]);
  /** Where focus goes after the next render, since the control that had it may just have been removed. */
  const focusNext = useRef<'copyLink' | 'takeDown' | 'sheet' | null>(null);
  const copiedTimer = useRef<number | undefined>(undefined);
  const mounted = useRef(true);

  // A send that finishes after the dialog closes must still reach the caller, or the remote copy is orphaned.
  const onLetterChangeRef = useRef(onLetterChange);
  onLetterChangeRef.current = onLetterChange;
  const onOpeningChangeRef = useRef(onOpeningChange);
  onOpeningChangeRef.current = onOpeningChange;
  const openingRef = useRef(opening);
  openingRef.current = opening;
  const commit = (record: SentRecord | null) => {
    onLetterChangeRef.current({ ...letter, opening: openingRef.current, sent: record, updatedAt: Date.now() });
    if (mounted.current) setSent(record);
  };

  const selectOpening = (next: OpeningId) => {
    setPreviewTrigger((n) => n + 1);
    if (next === opening) return;
    setOpening(next);
    if (onOpeningChangeRef.current) {
      onOpeningChangeRef.current(next);
    } else {
      onLetterChangeRef.current({ ...letter, opening: next, sent, updatedAt: Date.now() });
    }
  };

  useEffect(() => {
    const target = focusNext.current;
    if (!target) return;
    focusNext.current = null;
    const el =
      target === 'copyLink' ? copyLinkRef.current : target === 'takeDown' ? takeDownRef.current : sheetRef.current;
    el?.focus({ preventScroll: true });
  });

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      window.clearTimeout(copiedTimer.current);
    };
  }, []);

  const sentRemoteId = sent?.remoteId;
  const sentEditToken = sent?.editToken;
  useEffect(() => {
    if (!sentRemoteId || !sentEditToken) {
      setOpens(null);
      return;
    }
    const controller = new AbortController();
    fetchLetterOpens(sentRemoteId, sentEditToken, controller.signal).then(
      (count) => {
        if (!controller.signal.aborted) setOpens(count);
      },
      () => {
        if (!controller.signal.aborted) setOpens(null);
      },
    );
    return () => controller.abort();
  }, [sentRemoteId, sentEditToken]);

  const empty = isBodyEmpty(letter.body);
  const keepsPasscode = sent?.visibility === 'passcode';
  const needsPasscode = visibility === 'passcode';

  function passcodeProblem(): boolean {
    if (!needsPasscode) return false;
    return passcode.length < LIMITS.passcodeMinLength;
  }

  async function submit(event?: FormEvent) {
    event?.preventDefault();
    if (busy || empty) return;
    setFailure(null);
    setBackupMessage(null);
    if (passcodeProblem()) {
      setPasscodeInvalid(true);
      passcodeRef.current?.focus();
      return;
    }
    if (!isOnline()) {
      setFailure(sendFailure(null, { online: false }));
      return;
    }

    const firstSend = sent === null;
    if (firstSend && TURNSTILE_SITE_KEY && !turnstileToken) {
      setFailure(sendFailure(new RemoteError('challenge_failed', ''), { online: true }));
      return;
    }

    // An unchanged passcode on an already-E2EE letter is left out so the server keeps the existing salt and tokens.
    const unchanged = keepsPasscode && Boolean(sent?.passcode) && passcode === sent?.passcode;
    const nextPasscode = needsPasscode && !unchanged ? passcode : undefined;

    setBusy('sending');
    setNotice(null);
    setProgress(null);
    const startedAt = performance.now();
    const onProgress = (p: SendProgress) => {
      if (!mounted.current || p.total === 0) return;
      if (performance.now() - startedAt < PROGRESS_DELAY_MS) return;
      // Finalising is the last short step, so the fill reads as complete only once images are all up.
      setProgress(p.uploaded / (p.total + 1));
    };

    try {
      const record = await sendLetter(
        { ...letter, opening, sent },
        {
          visibility,
          passcode: nextPasscode,
          ...(firstSend && turnstileToken ? { turnstileToken } : {}),
        },
        onProgress,
      );
      commit(record);
      if (!mounted.current) return;
      setPasscode(record.passcode ?? '');
      setPasscodeInvalid(false);
      setNotice(firstSend ? 'sent' : 'updated');
      if (firstSend) {
        focusNext.current = 'copyLink';
        if (claimBackupHint(safeLocalStorage())) setBackupHint('shown');
      }
    } catch (error) {
      const result = sendFailure(error, { online: isOnline() });
      if (result.forgetSent && sent) commit(null);
      if (firstSend && TURNSTILE_SITE_KEY && mounted.current) setTurnstileReset((n) => n + 1);
      if (mounted.current) setFailure(result);
    } finally {
      if (mounted.current) {
        setBusy(null);
        setProgress(null);
      }
    }
  }

  async function takeDown() {
    if (busy || !sent) return;
    setFailure(null);
    if (!isOnline()) {
      setFailure(sendFailure(null, { online: false }));
      return;
    }
    setBusy('takingDown');
    try {
      await deleteRemoteLetter(sent.remoteId, sent.editToken);
      takenDown();
    } catch (error) {
      const result = sendFailure(error, { online: isOnline() });
      // Already gone is the outcome the writer asked for.
      if (result.forgetSent) takenDown();
      else if (mounted.current) setFailure(result);
    } finally {
      if (mounted.current) setBusy(null);
    }
  }

  /** The letter is unsent again, so the dialog returns to the send form and says what happened. */
  function takenDown() {
    commit(null);
    if (!mounted.current) return;
    setView('form');
    setNotice('takenDown');
    setBackupHint(null);
    setVisibility('link');
    setPasscode('');
    focusNext.current = 'sheet';
  }

  async function copyValue(target: CopyTarget) {
    const field = target === 'link' ? linkRef.current : passcodeRef.current;
    const value = target === 'link' && sent ? letterUrl(sent.remoteId) : passcode;
    const ok = await copyText(value, field);
    if (!mounted.current) return;
    window.clearTimeout(copiedTimer.current);
    if (ok) {
      setCopyError(null);
      setCopied(target);
      copiedTimer.current = window.setTimeout(() => setCopied(null), COPIED_MS);
    } else {
      setCopied(null);
      setCopyError(target);
    }
  }

  async function saveBackup() {
    try {
      const result = await saveBackupFile();
      if (result === 'saved' && mounted.current) setBackupHint('saved');
    } catch {
      // Leaving the hint up lets the writer try again; nothing was lost.
    }
  }

  /**
   * Loading a backup is offered only after the server refused this browser's
   * edit token, so the backup's record for this letter is taken however old it is.
   */
  async function loadBackup(file: File) {
    setBackupMessage(null);
    try {
      await importBackup(file, { refusedSentId: letter.id });
      const stored = await getLetter(letter.id);
      if (!mounted.current) return;
      const restored = stored?.sent;
      if (restored && (restored.remoteId !== sent?.remoteId || restored.editToken !== sent?.editToken)) {
        commit(restored);
        setVisibility(restored.visibility);
        setPasscode(restored.passcode ?? '');
        setFailure(null);
        setBackupMessage({ text: copy.send.backupRestored, error: false });
      } else {
        setBackupMessage({ text: copy.send.backupWithoutAccess, error: false });
      }
    } catch (error) {
      if (!mounted.current) return;
      const text = error instanceof BackupFormatError ? copy.library.backupLoadFailed : copy.library.backupStoreFailed;
      setBackupMessage({ text, error: true });
    }
  }

  const heading =
    view === 'confirmTakeDown' ? copy.send.takeDownConfirmHeading : sent ? copy.send.sentHeading : copy.send.heading;

  const errorLine = failure ? (
    <span className="sn-error__text">
      {failure.message}
      {failure.offerBackup && (
        <>
          {' '}
          <button type="button" className="inline-action" onClick={() => fileRef.current?.click()}>
            {copy.library.loadBackup}
          </button>
        </>
      )}
    </span>
  ) : null;

  let body: ReactNode;
  if (view === 'confirmTakeDown') {
    body = (
      <>
        <p className="modal__lede">{copy.send.takeDownConfirmBody}</p>
        <p className="error-line" role="alert">
          {errorLine}
        </p>
        <footer className="sn-footer sn-footer--end">
          <Button
            variant="secondary"
            onClick={() => {
              setFailure(null);
              setView('form');
              focusNext.current = 'takeDown';
            }}
            disabled={busy !== null}
            autoFocus
          >
            {copy.common.cancel}
          </Button>
          <Button
            variant="primary"
            danger
            onClick={() => void takeDown()}
            aria-disabled={busy !== null}
            aria-busy={busy === 'takingDown' || undefined}
          >
            <SwapLabel show={busy === 'takingDown' ? 'b' : 'a'} a={copy.send.takeDown} b={copy.send.takingDown} />
          </Button>
        </footer>
      </>
    );
  } else {
    const sending = busy === 'sending';
    const passcodeId = `${ids}-passcode`;
    // The rule matters only while a passcode is being chosen, so an untouched saved one stands alone.
    const choosingPasscode = !keepsPasscode || (passcode !== '' && passcode !== sent?.passcode);
    const hint =
      copyError === 'passcode'
        ? copy.send.copyPasscodeFailed
        : passcodeInvalid || choosingPasscode
          ? copy.send.passcodeRule
          : null;
    body = (
      <form className="sn-form" onSubmit={(e) => void submit(e)} noValidate>
        <p className="modal__lede" role="status">
          {notice === 'updated' ? copy.send.updated : notice === 'takenDown' ? copy.send.takenDown : null}
        </p>
        {/* The link appearing is the visible confirmation of a send; this tells screen reader users. */}
        <p className="sr-only" role="status">
          {notice === 'sent' ? copy.send.sentConfirmation : null}
        </p>

        {sent && (
          <div className="sn-field">
            <label className="sr-only" htmlFor={`${ids}-link`}>
              {copy.send.linkLabel}
            </label>
            <div className="sn-box">
              <input
                ref={linkRef}
                id={`${ids}-link`}
                className="sn-box__input sn-link"
                type="text"
                value={letterUrl(sent.remoteId)}
                readOnly
                onFocus={(e) => e.currentTarget.select()}
              />
              <Button ref={copyLinkRef} variant="secondary" size="sm" onClick={() => void copyValue('link')}>
                <SwapLabel show={copied === 'link' ? 'b' : 'a'} a={copy.send.copyLink} b={copy.send.copied} />
              </Button>
            </div>
            {copyError === 'link' && <p className="hint">{copy.send.copyFailed}</p>}
            {opens !== null && (
              <p className="sn-opens">
                <EnvelopeSimpleOpenIcon aria-hidden="true" />
                <span>{copy.send.opens(opens)}</span>
              </p>
            )}
          </div>
        )}

        {backupHint && (
          <div className="sn-callout">
            <p role="status">{backupHint === 'saved' ? copy.library.backupSaved : copy.send.firstSendBackupHint}</p>
            {backupHint === 'shown' && (
              <button type="button" className="inline-action" onClick={() => void saveBackup()}>
                {copy.library.saveBackup}
              </button>
            )}
          </div>
        )}

        <fieldset className="sn-visibility" disabled={sending}>
          <SegmentedControl
            label={copy.send.visibilityLabel}
            options={[
              { value: 'link', label: copy.send.openOptionLabel },
              { value: 'passcode', label: copy.send.passcodeOptionLabel },
            ]}
            value={visibility}
            onChange={(value: Visibility) => {
              setVisibility(value);
              setPasscodeInvalid(false);
            }}
          />
        </fieldset>

        {/* Stays mounted while closed so the sheet can ease to its new height either way, rather than jump. */}
        <div className="sn-reveal" data-open={needsPasscode || undefined} inert={!needsPasscode}>
          <div className="sn-reveal__inner">
            <p className="sn-visibility__description">{copy.send.passcodeOptionDescription}</p>
            <div className="sn-field">
              <label className="sr-only" htmlFor={passcodeId}>
                {copy.send.passcodeLabel}
              </label>
              <div className="sn-box" data-invalid={passcodeInvalid || undefined}>
                <input
                  ref={passcodeRef}
                  id={passcodeId}
                  className="sn-box__input sn-passcode"
                  type="text"
                  value={passcode}
                  onChange={(e) => {
                    setPasscode(e.target.value);
                    if (passcodeInvalid && e.target.value.length >= LIMITS.passcodeMinLength) setPasscodeInvalid(false);
                  }}
                  placeholder={
                    keepsPasscode && !sent?.passcode ? copy.send.passcodeKeepPlaceholder : copy.send.passcodePlaceholder
                  }
                  autoComplete="off"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  disabled={sending}
                  aria-invalid={passcodeInvalid}
                  aria-describedby={hint ? ruleId : undefined}
                />
                <IconButton
                  className="sn-box__action"
                  size="sm"
                  label={copy.send.generatePasscode}
                  icon={<ShuffleIcon aria-hidden="true" />}
                  disabled={sending}
                  onClick={() => {
                    setPasscode(generatePassphrase());
                    setPasscodeInvalid(false);
                    setCopyError(null);
                  }}
                />
                {passcode.length >= LIMITS.passcodeMinLength && (
                  <Button variant="secondary" size="sm" onClick={() => void copyValue('passcode')}>
                    <SwapLabel show={copied === 'passcode' ? 'b' : 'a'} a={copy.send.copyPasscode} b={copy.send.copied} />
                  </Button>
                )}
              </div>
              {hint && (
                <p id={ruleId} className={passcodeInvalid ? 'hint hint--error' : 'hint'}>
                  {hint}
                </p>
              )}
            </div>
          </div>
        </div>

        <fieldset className="sn-opening" disabled={sending}>
          <div className="sn-opening__head">
            <span id={openingLabelId} className="sn-opening__label">
              {copy.send.openingLabel}
            </span>
            <button
              type="button"
              className="sn-opening__preview"
              aria-label={copy.send.previewOpeningLabel(copy.openings[opening])}
              onClick={() => setPreviewTrigger((n) => n + 1)}
              disabled={sending}
            >
              <PlayIcon weight="fill" aria-hidden="true" />
              <span>{copy.send.previewOpening}</span>
            </button>
          </div>
          <div className="sn-opening__options" role="radiogroup" aria-labelledby={openingLabelId}>
            {OPENING_IDS.map((id, i) => {
              const checked = id === opening;
              const Icon = OPENING_ICONS[id];
              const label = copy.openings[id];
              return (
                <button
                  key={id}
                  ref={(el) => {
                    openingButtons.current[i] = el;
                  }}
                  type="button"
                  role="radio"
                  aria-checked={checked}
                  tabIndex={checked ? 0 : -1}
                  className="sn-opening__option"
                  onClick={() => selectOpening(id)}
                  onKeyDown={(event) => {
                    const next = rovingIndex(event, i, OPENING_IDS.length);
                    if (next === null) return;
                    event.preventDefault();
                    selectOpening(OPENING_IDS[next]);
                    openingButtons.current[next]?.focus();
                  }}
                >
                  <Icon className="sn-opening__icon" weight={checked ? 'fill' : undefined} aria-hidden="true" />
                  <span className="sn-opening__name" data-label={label}>
                    {label}
                  </span>
                </button>
              );
            })}
          </div>
        </fieldset>

        {sent === null && TURNSTILE_SITE_KEY && (
          <TurnstileWidget
            siteKey={TURNSTILE_SITE_KEY}
            theme={getTheme(letter.theme).chrome}
            resetKey={turnstileReset}
            onToken={setTurnstileToken}
          />
        )}

        <p className="error-line" role="alert">
          {errorLine}
          {backupMessage && (
            <span className={backupMessage.error ? 'sn-error__text' : 'sn-error__text sn-error__text--quiet'}>
              {backupMessage.text}
            </span>
          )}
        </p>

        <footer className={sent ? 'sn-footer' : 'sn-footer sn-footer--end'}>
          {sent && (
            <Button
              ref={takeDownRef}
              variant="quiet"
              danger
              className="sn-quiet"
              onClick={() => {
                setFailure(null);
                setNotice(null);
                setView('confirmTakeDown');
              }}
              disabled={sending}
            >
              {copy.send.takeDown}
            </Button>
          )}
          {empty && <p className="sn-footer__note">{copy.send.emptyBody}</p>}
          <Button
            type="submit"
            variant="primary"
            className="sn-submit"
            disabled={empty}
            aria-disabled={sending || undefined}
            aria-busy={sending || undefined}
            data-progress={progress !== null ? '' : undefined}
            style={progress !== null ? { ['--sn-progress' as string]: String(progress) } : undefined}
          >
            <SwapLabel
              show={sending ? 'b' : 'a'}
              a={sent ? copy.send.update : copy.send.submit}
              b={sent ? copy.send.updating : copy.send.sending}
            />
          </Button>
        </footer>
      </form>
    );
  }

  return (
    <Modal labelledBy={headingId} onClose={onClose} sheetRef={sheetRef} tone={getTheme(letter.theme).chrome}>
      <div className="sn-sheet">
        <NoteThumbnail
          className="sn-thumb"
          theme={letter.theme}
          from={letter.from}
          sentAt={sent?.sentAt ?? null}
          photos={letter.assets}
          resolveAsset={localAssetResolver}
          locked={visibility === 'passcode'}
          opening={opening}
          previewTrigger={previewTrigger}
        />
        <header className="sn-header">
          <h2 id={headingId} className="modal__title">
            {heading}
          </h2>
          <IconButton
            className="sn-close"
            size="sm"
            label={copy.common.close}
            icon={<XIcon aria-hidden="true" />}
            onClick={onClose}
          />
        </header>
        <div className="sn-body">{body}</div>
      </div>
      <input
        ref={fileRef}
        type="file"
        accept="application/json,.json"
        hidden
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void loadBackup(file);
        }}
      />
    </Modal>
  );
}
