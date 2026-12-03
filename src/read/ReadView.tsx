import { useCallback, useEffect, useMemo, useReducer, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { copy } from '../copy';
import { putLetter } from '../core/drafts';
import { isAssetHash, type AssetResolver } from '../core/model';
import { buildReplyRef, letterAsReply } from '../core/reply';
import { fetchLetter, fetchRemoteAsset, openLetter, RemoteError, remoteAssetUrl } from '../core/remote';
import { navigate, writePath } from '../core/route';
import { rememberLetter } from '../home/session';
import { Button } from '../ui/Button';
import { unlockAudio } from '../sound/previewAudio';
import { NoteStage } from './NoteStage';
import { PasscodeField } from './PasscodeField';
import { initialReaderState, readerReducer, type ReaderState } from './readerState';
import './ReadView.css';

export interface ReadViewProps {
  /** The sent note's id from `/n/:id`. */
  remoteId: string;
}

/** Loads shorter than this show nothing at all, so a fast load goes straight to the note. */
const SLOW_LOAD_MS = 400;
/** Images fetched while the note is still closed, so the top of an opened note is already loaded. */
const PRELOAD_IMAGES = 4;

function errorCode(error: unknown) {
  return error instanceof RemoteError ? error.code : 'unavailable';
}

function pageTitle(state: ReaderState): string {
  const from =
    state.status === 'closed' || state.status === 'sealed'
      ? state.from
      : state.status === 'open'
        ? state.snapshot.from
        : '';
  if (state.status === 'notFound' || state.status === 'failed') return copy.meta.appTitle;
  return from.trim() ? copy.meta.letterTitleFrom(from.trim()) : copy.meta.letterTitle;
}

/**
 * The friend's page at `/n/:id`: loads the note, asks for its passcode when
 * it has one, and draws it with `NoteStage`. Until the note's theme is known
 * (still loading, missing, or failed) the page is a neutral ground in the
 * chrome; from the moment it is known the page is the note's own.
 */
export default function ReadView({ remoteId }: ReadViewProps) {
  const [state, dispatch] = useReducer(readerReducer, initialReaderState);
  const [slow, setSlow] = useState(false);
  const [passcode, setPasscode] = useState('');
  const [replying, setReplying] = useState(false);

  // Following a reply link from another open note should always start at the top of the page.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [remoteId]);

  useEffect(() => {
    if (state.status !== 'loading') return;
    let cancelled = false;
    fetchLetter(remoteId).then(
      (letter) => {
        if (!cancelled) dispatch({ type: 'loaded', letter });
      },
      (error: unknown) => {
        if (!cancelled) dispatch({ type: 'loadFailed', code: errorCode(error) });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [state.status, remoteId]);

  useEffect(() => {
    if (state.status !== 'loading') {
      setSlow(false);
      return;
    }
    const timer = window.setTimeout(() => setSlow(true), SLOW_LOAD_MS);
    return () => window.clearTimeout(timer);
  }, [state.status]);

  useEffect(() => {
    document.title = pageTitle(state);
  }, [state]);

  // Warm the first images while the note is still closed; the browser cache serves them on opening.
  const closedSnapshot = state.status === 'closed' ? state.snapshot : null;
  useEffect(() => {
    if (!closedSnapshot) return;
    for (const asset of closedSnapshot.assets.slice(0, PRELOAD_IMAGES)) {
      const image = new Image();
      image.decoding = 'async';
      image.src = remoteAssetUrl(remoteId, asset.hash);
    }
  }, [closedSnapshot, remoteId]);

  const attempt = state.status === 'sealed' ? state.attempt : null;
  useEffect(() => {
    if (attempt?.kind !== 'lockedOut') return;
    const timer = window.setTimeout(
      () => dispatch({ type: 'lockExpired', now: Date.now() }),
      Math.max(0, attempt.until - Date.now()),
    );
    return () => window.clearTimeout(timer);
  }, [attempt]);

  const accessToken = state.status === 'open' ? state.accessToken : undefined;
  const encKey = state.status === 'open' ? state.encKey : undefined;
  const assetMap = state.status === 'open' ? state.assetMap : undefined;
  const openAssets = state.status === 'open' ? state.snapshot.assets : undefined;

  // Private assets are fetched with an Authorization header (and decrypted when E2EE)
  // into cached object URLs that are revoked when this view unmounts or resets.
  const objectUrlCache = useRef(new Map<string, Promise<string>>());
  const createdUrls = useRef<string[]>([]);

  useEffect(() => {
    const cache = objectUrlCache.current;
    const urls = createdUrls.current;
    return () => {
      cache.clear();
      for (const url of urls.splice(0)) URL.revokeObjectURL(url);
    };
  }, [remoteId, accessToken, encKey]);

  const resolveAsset = useMemo<AssetResolver>(
    () => async (hash) => {
      if (!isAssetHash(hash)) throw new Error('Not an image in this note.');
      if (!accessToken) return remoteAssetUrl(remoteId, hash);

      const cached = objectUrlCache.current.get(hash);
      if (cached) return cached;

      const mime = openAssets?.find((asset) => asset.hash === hash)?.mime ?? 'image/webp';
      const pending = fetchRemoteAsset(remoteId, hash, {
        accessToken,
        mime,
        encKey,
        cipherHash: assetMap?.[hash],
      }).then((blob) => {
        const url = URL.createObjectURL(blob);
        createdUrls.current.push(url);
        return url;
      });
      objectUrlCache.current.set(hash, pending);
      pending.catch(() => {
        if (objectUrlCache.current.get(hash) === pending) objectUrlCache.current.delete(hash);
      });
      return pending;
    },
    [remoteId, accessToken, encKey, assetMap, openAssets],
  );

  const submitPasscode = async () => {
    if (state.status !== 'sealed' || attempt?.kind === 'checking' || attempt?.kind === 'lockedOut') return;
    // The note's song is known only once the passcode is accepted, after this press has ended, so the
    // press readies the page's audio element now and an Apple preview can then start without another.
    unlockAudio();
    dispatch({ type: 'passcodeSubmitted' });
    try {
      const result = await openLetter(remoteId, passcode, state.encryption);
      dispatch({
        type: 'passcodeAccepted',
        snapshot: result.snapshot,
        accessToken: result.accessToken,
        encKey: result.encKey,
        assetMap: result.assetMap,
      });
    } catch (error) {
      dispatch({
        type: 'passcodeRejected',
        code: errorCode(error),
        retryAfterSeconds: error instanceof RemoteError ? error.retryAfterSeconds : undefined,
        now: Date.now(),
      });
    }
  };

  const goHome = useCallback((event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    navigate('/');
  }, []);

  const startReply = useCallback(async () => {
    if (state.status !== 'open' || replying) return;
    setReplying(true);
    const replyTo = buildReplyRef(remoteId, state.snapshot, {
      passcodeProtected: Boolean(state.accessToken || state.encKey),
    });
    const draft = letterAsReply(replyTo);
    try {
      await putLetter(draft);
    } catch {
      // The editor saves the draft again on its first change if storage is temporarily unavailable.
    }
    rememberLetter(draft.id);
    navigate(writePath(draft.id));
  }, [state, remoteId, replying]);

  if (state.status === 'closed' || state.status === 'sealed' || state.status === 'open') {
    const snapshot = state.status === 'sealed' ? null : state.snapshot;
    return (
      <NoteStage
        theme={state.status === 'sealed' ? state.theme : state.snapshot.theme}
        from={state.status === 'open' ? state.snapshot.from : state.from}
        sentAt={state.status === 'sealed' ? state.sentAt : state.snapshot.sentAt}
        snapshot={snapshot}
        resolveAsset={resolveAsset}
        open={state.status === 'open'}
        onOpen={() => dispatch({ type: 'opened' })}
        onReply={() => void startReply()}
        replying={replying}
        lock={
          state.status === 'sealed' ? (
            <PasscodeField
              value={passcode}
              onChange={setPasscode}
              onSubmit={() => void submitPasscode()}
              attempt={state.attempt}
            />
          ) : undefined
        }
      />
    );
  }

  let panel: ReactNode = null;
  if (state.status === 'notFound') {
    panel = (
      <>
        <p className="rd-panel__message">{copy.reader.notFound}</p>
        <div className="rd-panel__actions">
          <a className="btn btn-secondary" href="/" onClick={goHome}>
            {copy.reader.footerLink}
          </a>
        </div>
      </>
    );
  } else if (state.status === 'failed') {
    panel = (
      <>
        <p className="rd-panel__message" role="alert">
          {copy.reader.loadFailed}
        </p>
        <div className="rd-panel__actions">
          <Button variant="primary" onClick={() => dispatch({ type: 'retry' })}>
            {copy.common.retry}
          </Button>
        </div>
      </>
    );
  }

  return (
    <main className="rd-neutral">
      {panel ? <div className="rd-panel">{panel}</div> : slow && <span className="rd-spinner" aria-hidden="true" />}
      <p className="sr-only" role="status">
        {state.status === 'loading' && slow ? copy.reader.loading : ''}
      </p>
    </main>
  );
}
