import { useEffect, useRef } from 'react';

/**
 * Cloudflare Turnstile widget rendered in `SendDialog` before a brand-new note
 * is published when `VITE_TURNSTILE_SITE_KEY` is configured. Uses
 * `interaction-only` appearance so normal human sends see no extra chrome.
 */

const TURNSTILE_SCRIPT_URL = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

interface TurnstileApi {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      theme?: 'light' | 'dark' | 'auto';
      appearance?: 'always' | 'execute' | 'interaction-only';
      callback: (token: string) => void;
      'expired-callback': () => void;
      'error-callback': () => void;
    },
  ): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let scriptPromise: Promise<TurnstileApi> | null = null;

function loadTurnstile(): Promise<TurnstileApi> {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window.'));
  if (window.turnstile) return Promise.resolve(window.turnstile);
  scriptPromise ??= new Promise<TurnstileApi>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(`script[src="${TURNSTILE_SCRIPT_URL}"]`);
    const finish = () => {
      if (window.turnstile) resolve(window.turnstile);
      else {
        scriptPromise = null;
        reject(new Error('Turnstile failed to initialize.'));
      }
    };
    const fail = () => {
      scriptPromise = null;
      reject(new Error('Could not load Turnstile.'));
    };
    if (existing) {
      existing.addEventListener('load', finish, { once: true });
      existing.addEventListener('error', fail, { once: true });
      return;
    }
    const script = document.createElement('script');
    script.src = TURNSTILE_SCRIPT_URL;
    script.async = true;
    script.defer = true;
    script.addEventListener('load', finish, { once: true });
    script.addEventListener('error', fail, { once: true });
    document.head.append(script);
  });
  return scriptPromise;
}

export const TURNSTILE_SITE_KEY = (import.meta.env.VITE_TURNSTILE_SITE_KEY ?? '').trim();

export interface TurnstileWidgetProps {
  siteKey: string;
  theme: 'light' | 'dark';
  /** Increment to clear a spent or failed token and request a fresh one. */
  resetKey: number;
  onToken: (token: string | null) => void;
}

export function TurnstileWidget({ siteKey, theme, resetKey, onToken }: TurnstileWidgetProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const onTokenRef = useRef(onToken);
  onTokenRef.current = onToken;

  useEffect(() => {
    let active = true;
    onTokenRef.current(null);
    loadTurnstile().then(
      (api) => {
        if (!active || !containerRef.current) return;
        widgetIdRef.current = api.render(containerRef.current, {
          sitekey: siteKey,
          theme,
          appearance: 'interaction-only',
          callback: (token) => active && onTokenRef.current(token),
          'expired-callback': () => active && onTokenRef.current(null),
          'error-callback': () => active && onTokenRef.current(null),
        });
      },
      () => {
        if (active) onTokenRef.current(null);
      },
    );
    return () => {
      active = false;
      const id = widgetIdRef.current;
      widgetIdRef.current = null;
      if (id && window.turnstile) {
        try {
          window.turnstile.remove(id);
        } catch {
          // Ignore teardown errors if the node was already unmounted.
        }
      }
    };
  }, [siteKey, theme]);

  useEffect(() => {
    if (resetKey === 0) return;
    onTokenRef.current(null);
    const id = widgetIdRef.current;
    if (id && window.turnstile) {
      try {
        window.turnstile.reset(id);
      } catch {
        // Ignore reset errors if the widget is not mounted.
      }
    }
  }, [resetKey]);

  return <div ref={containerRef} className="sn-turnstile" />;
}
