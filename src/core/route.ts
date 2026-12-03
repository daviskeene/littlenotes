import { useSyncExternalStore } from 'react';

/**
 * The app's screens, read from the URL:
 * - `/` is home, the gallery of the writer's notes;
 * - `/w/:id` edits the local note with that id;
 * - `/n/:id` opens a sent letter for its reader;
 * - `/about` explains what Little Notes is and where a note's data lives;
 * - `/?text=...` shows a note shared by the earlier version of /notes, whose
 *   links put the whole note in the query string (its `theme` param is ignored).
 * - `/styleguide` shows the design system, in development builds only.
 * Any other path, including `/w` without an id, falls back to home.
 */
export type Route =
  | { name: 'home' }
  | { name: 'write'; letterId: string }
  | { name: 'read'; remoteId: string }
  | { name: 'legacy'; text: string }
  | { name: 'about' }
  | { name: 'styleguide' };

function decodeSegment(segment: string): string | null {
  try {
    const decoded = decodeURIComponent(segment);
    return decoded === '' ? null : decoded;
  } catch {
    return null;
  }
}

export function parseRoute(location: Pick<Location, 'pathname' | 'search'>): Route {
  const parts = location.pathname.split('/').filter(Boolean);

  if (parts.length === 2 && parts[0] === 'n') {
    const remoteId = decodeSegment(parts[1]);
    if (remoteId) return { name: 'read', remoteId };
  }
  if (parts.length === 2 && parts[0] === 'w') {
    const letterId = decodeSegment(parts[1]);
    if (letterId) return { name: 'write', letterId };
  }
  if (parts.length === 1 && parts[0] === 'about') return { name: 'about' };
  if (import.meta.env.DEV && parts.length === 1 && parts[0] === 'styleguide') return { name: 'styleguide' };
  if (parts.length === 0) {
    const text = new URLSearchParams(location.search).get('text');
    if (text) return { name: 'legacy', text };
  }
  return { name: 'home' };
}

/** The path that edits the local note `id`. */
export function writePath(id: string): string {
  return `/w/${encodeURIComponent(id)}`;
}

/** The path that opens the sent note `remoteId`. */
export function notePath(remoteId: string): string {
  return `/n/${encodeURIComponent(remoteId)}`;
}

/**
 * Runs a route change. `commit` updates the URL and re-renders; a transition
 * may call it inside an animation (such as a view transition) but must call
 * it exactly once and synchronously or soon after.
 */
export type RouteTransition = (from: Route, to: Route, commit: () => void) => void;

let transition: RouteTransition | null = null;

/** Installs the one function every route change runs through, or removes it with null. */
export function setRouteTransition(next: RouteTransition | null): void {
  transition = next;
}

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

let cachedKey = '';
let cachedRoute: Route = { name: 'home' };

/** Returns the same object until the URL changes, as useSyncExternalStore requires. */
function currentRoute(): Route {
  const key = window.location.pathname + window.location.search;
  if (key !== cachedKey) {
    cachedKey = key;
    cachedRoute = parseRoute(window.location);
  }
  return cachedRoute;
}

let popstateInstalled = false;

/**
 * Back and forward have already changed the URL when `popstate` fires, but
 * nothing has re-rendered yet, so `cachedRoute` is still the screen on show
 * and the transition can capture it before the new one renders.
 */
function onPopState(): void {
  const from = cachedRoute;
  const to = parseRoute(window.location);
  if (transition) transition(from, to, emit);
  else emit();
}

function subscribe(onChange: () => void): () => void {
  listeners.add(onChange);
  if (!popstateInstalled) {
    popstateInstalled = true;
    window.addEventListener('popstate', onPopState);
  }
  return () => {
    listeners.delete(onChange);
  };
}

/** The current route, re-rendering on back/forward and on `navigate`. */
export function useRoute(): Route {
  return useSyncExternalStore(subscribe, currentRoute);
}

/**
 * Moves to `to`, a same-origin path such as `/w/abc`, without reloading.
 * `replace` swaps the current history entry, for redirects the back button
 * should skip (for example a missing note sending the writer home).
 */
export function navigate(to: string, options: { replace?: boolean } = {}): void {
  if (to === window.location.pathname + window.location.search + window.location.hash) return;
  const commit = () => {
    if (options.replace) window.history.replaceState(null, '', to);
    else window.history.pushState(null, '', to);
    emit();
  };
  if (!transition) {
    commit();
    return;
  }
  const { pathname, search } = new URL(to, window.location.href);
  transition(currentRoute(), parseRoute({ pathname, search }), commit);
}
