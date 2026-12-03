import { setRouteTransition, type Route, type RouteTransition } from '../core/route';
import { prefersReducedMotion } from '../ui/usePresence';
import { saveHomeScroll } from './session';

/**
 * Opening a note from home grows its card into the editor, and going back
 * shrinks the editor into the card, using the View Transitions API. The card's
 * thumbnail and the whole app root share one `view-transition-name` for the
 * moment of the change, so the browser morphs one into the other. Every other
 * route change, and every change in a browser without the API or with reduced
 * motion, happens instantly.
 */

const NAME = 'note';
/** The longest the old screen is held while the new one gets ready; past it, the morph runs with what has rendered. */
const READY_TIMEOUT_MS = 360;

type ViewTransitionDocument = Document & {
  startViewTransition?: (update: () => Promise<void> | void) => { finished: Promise<void> };
};

function thumbFor(id: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-note-thumb="${CSS.escape(id)}"]`);
}

function appRoot(): HTMLElement | null {
  return document.getElementById('root');
}

/** How often `waitFor` looks again, in milliseconds. */
const POLL_MS = 16;

/**
 * Resolves once `find` returns an element, or with null after `timeout` ms.
 * It polls with timers, not animation frames: while a view transition's
 * update runs, the browser suppresses rendering, so frame callbacks would not
 * fire until the browser gave up on the transition.
 */
function waitFor(find: () => HTMLElement | null, timeout: number): Promise<HTMLElement | null> {
  return new Promise((resolve) => {
    const start = performance.now();
    const check = () => {
      const found = find();
      if (found || performance.now() - start > timeout) resolve(found);
      else window.setTimeout(check, POLL_MS);
    };
    check();
  });
}

function name(el: HTMLElement | null, value: string): void {
  if (el) el.style.viewTransitionName = value;
}

/** The editor is ready to show once its text can take the caret. */
function editorReady(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[contenteditable="true"]');
}

const transitionNotes: RouteTransition = (from: Route, to: Route, commit: () => void) => {
  const doc = document as ViewTransitionDocument;
  const opening = from.name === 'home' && to.name === 'write';
  const closing = from.name === 'write' && to.name === 'home';
  // The writer starts at the top of its sheet whatever page led to it; a reply begun at the end of a long note would otherwise open scrolled past its title.
  const entering = to.name === 'write' && from.name !== 'write';
  // Leaving home for any page keeps its scroll, so coming back finds the gallery where it was.
  if (from.name === 'home') saveHomeScroll(window.scrollY);

  const source = opening ? thumbFor((to as { letterId: string }).letterId) : closing ? appRoot() : null;
  if (!source || !doc.startViewTransition || prefersReducedMotion()) {
    commit();
    if (entering) window.scrollTo(0, 0);
    return;
  }

  name(source, NAME);
  let target: HTMLElement | null = null;
  const transition = doc.startViewTransition(async () => {
    name(source, '');
    commit();
    if (opening) {
      window.scrollTo(0, 0);
      await waitFor(editorReady, READY_TIMEOUT_MS);
      target = appRoot();
    } else {
      const id = (from as { letterId: string }).letterId;
      target = await waitFor(() => document.querySelector<HTMLElement>(`[data-fresh] [data-note-thumb="${CSS.escape(id)}"]`), READY_TIMEOUT_MS);
    }
    name(target, NAME);
  });
  const clear = () => name(target, '');
  transition.finished.then(clear, clear);
};

let installed = false;

/** Routes every change through the note transition. Safe to call more than once. */
export function installNoteTransitions(): void {
  if (installed) return;
  installed = true;
  setRouteTransition(transitionNotes);
}
