import { useCallback, useState, useSyncExternalStore } from 'react';

/** Shortest time a message stays up, and the extra time per character so longer ones can be read. */
const BASE_MS = 3500;
const PER_CHAR_MS = 45;

export interface Notice {
  /** What the status line shows now: the hint while one is set, otherwise the latest message. */
  text: string;
  /** Shows a message that clears itself after enough time to read it. */
  notify: (message: string) => void;
  /** Shows a message until it is cleared with null, such as the hint while dragging photos. */
  setHint: (message: string | null) => void;
}

/*
 * The latest message lives outside the component, because the writing view
 * is mounted afresh for every letter and a message such as "3 letters were
 * loaded" must outlive the writer moving straight to another letter.
 */
let message = '';
let timer = 0;
const listeners = new Set<() => void>();

function setMessage(next: string): void {
  message = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function notify(next: string): void {
  window.clearTimeout(timer);
  setMessage(next);
  timer = window.setTimeout(() => setMessage(''), BASE_MS + next.length * PER_CHAR_MS);
}

export function useNotice(): Notice {
  const current = useSyncExternalStore(subscribe, () => message);
  const [hint, setHintState] = useState<string | null>(null);
  const setHint = useCallback((next: string | null) => setHintState(next), []);
  return { text: hint ?? current, notify, setHint };
}
