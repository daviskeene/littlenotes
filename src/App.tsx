import { lazy, Suspense, useEffect, useState } from 'react';
import { copy } from './copy';
import { getLetter } from './core/drafts';
import { syncRouteHead } from './core/head';
import { navigate, useRoute } from './core/route';
import HomeView from './home/HomeView';
import { isKnownLetter, rememberLetter, setHomeFlash } from './home/session';
import { installNoteTransitions } from './home/transition';
// About ships with home, not on demand, so its heading is there to take focus the moment the page changes.
import AboutView from './shell/AboutView';
import { Shell } from './shell/Shell';
import { whenSaved } from './write/saveQueue';

const loadWriteView = () => import('./write/WriteView');
const WriteView = lazy(loadWriteView);
const ReadView = lazy(() => import('./read/ReadView'));
const LegacyView = lazy(() => import('./read/LegacyView'));
// Development builds only: the condition is false in production, so the styleguide is left out of the bundle.
const Styleguide = import.meta.env.DEV ? lazy(() => import('./styleguide/Styleguide')) : null;

installNoteTransitions();

/** The blank sheet shown while a view's code loads, so the page never flashes empty. */
function EmptySheet() {
  return (
    <main className="page">
      <div className="sheet" />
    </main>
  );
}

/**
 * Opens the editor for a note stored in this browser. A link to a note that
 * is not here, such as one deleted since or written in another browser,
 * returns the writer home with a word on why, instead of a blank editor.
 */
function WriteRoute({ letterId }: { letterId: string }) {
  const [found, setFound] = useState(() => isKnownLetter(letterId));

  useEffect(() => {
    if (found) return;
    let live = true;
    whenSaved()
      .then(() => getLetter(letterId))
      .then(
        (letter) => {
          if (!live) return;
          if (letter) {
            rememberLetter(letterId);
            setFound(true);
          } else {
            setHomeFlash(copy.home.noteNotFound);
            navigate('/', { replace: true });
          }
        },
        // Storage that cannot be read is the editor's to report, so it opens and says so.
        () => live && setFound(true),
      );
    return () => {
      live = false;
    };
  }, [letterId, found]);

  return found ? <WriteView letterId={letterId} /> : <EmptySheet />;
}

export function App() {
  const route = useRoute();

  // Keep robots, meta description, and canonical link accurate as client routes change.
  useEffect(() => {
    syncRouteHead(route);
  }, [route]);

  // The editor's code is fetched while home is on screen, so opening a note never waits on the network.
  useEffect(() => {
    if (route.name !== 'home') return;
    const idle = window.requestIdleCallback ?? ((run: () => void) => window.setTimeout(run, 200));
    idle(() => void loadWriteView().catch(() => undefined));
  }, [route.name]);

  return (
    <Suspense fallback={<EmptySheet />}>
      {(route.name === 'home' || route.name === 'about') && (
        // One shell for both pages, so moving between them keeps the bar in place.
        <Shell page={route.name}>{route.name === 'home' ? <HomeView /> : <AboutView />}</Shell>
      )}
      {route.name === 'write' && (
        // Keyed so moving between notes mounts a fresh editor instead of reusing state.
        <WriteRoute key={route.letterId} letterId={route.letterId} />
      )}
      {route.name === 'read' && <ReadView key={route.remoteId} remoteId={route.remoteId} />}
      {route.name === 'legacy' && <LegacyView text={route.text} />}
      {route.name === 'styleguide' && Styleguide && <Styleguide />}
    </Suspense>
  );
}
