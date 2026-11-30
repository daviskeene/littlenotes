import { useCallback, useEffect, useRef, useState } from 'react';

/** Shortest time a message stays up, and the extra time per character so longer ones can be read. */
const BASE_MS = 3500;
const PER_CHAR_MS = 45;

/** One status message at a time, which clears itself once there has been time to read it. */
export function useNotice(): { text: string; notify: (message: string) => void } {
  const [text, setText] = useState('');
  const timer = useRef(0);

  const notify = useCallback((message: string) => {
    window.clearTimeout(timer.current);
    setText(message);
    timer.current = window.setTimeout(() => setText(''), BASE_MS + message.length * PER_CHAR_MS);
  }, []);

  useEffect(() => () => window.clearTimeout(timer.current), []);

  return { text, notify };
}
