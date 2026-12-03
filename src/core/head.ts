import { copy } from '../copy';
import type { Route } from './route';

export interface RouteHeadMeta {
  robots: 'index, follow' | 'noindex, nofollow';
  description: string;
  /** Path for `<link rel="canonical">`, or null on private/unindexed routes. */
  canonicalPath: string | null;
}

/**
 * Computes the search-engine directives, meta description, and canonical path
 * for a client-side route. Public pages (`/` and `/about`) stay indexable;
 * private drafts (`/w/:id`), sent notes (`/n/:id`), legacy query links, and
 * dev screens are always `noindex, nofollow` with no public canonical.
 */
export function routeHeadMeta(route: Route): RouteHeadMeta {
  switch (route.name) {
    case 'home':
      return {
        robots: 'index, follow',
        description: copy.meta.description,
        canonicalPath: '/',
      };
    case 'about':
      return {
        robots: 'index, follow',
        description: copy.about.description,
        canonicalPath: '/about',
      };
    case 'write':
    case 'read':
    case 'legacy':
    case 'styleguide':
      return {
        robots: 'noindex, nofollow',
        description: copy.meta.description,
        canonicalPath: null,
      };
  }
}

let cachedCanonicalOrigin: string | null | undefined;

function canonicalOrigin(): string {
  if (cachedCanonicalOrigin === undefined) {
    const existing = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (existing?.href) {
      try {
        cachedCanonicalOrigin = new URL(existing.href).origin;
      } catch {
        cachedCanonicalOrigin = null;
      }
    } else {
      cachedCanonicalOrigin = null;
    }
  }
  return cachedCanonicalOrigin ?? window.location.origin;
}

function setMeta(name: string, content: string): void {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[name="${name}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.name = name;
    document.head.appendChild(el);
  }
  el.content = content;
}

/** Keeps `<meta name="robots">`, `<meta name="description">`, and `<link rel="canonical">` aligned with the active route. */
export function syncRouteHead(route: Route): void {
  const meta = routeHeadMeta(route);
  setMeta('robots', meta.robots);
  setMeta('description', meta.description);

  const canonical = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (meta.canonicalPath) {
    const href = `${canonicalOrigin()}${meta.canonicalPath}`;
    if (canonical) {
      canonical.href = href;
    } else {
      const link = document.createElement('link');
      link.rel = 'canonical';
      link.href = href;
      document.head.appendChild(link);
    }
  } else {
    canonical?.remove();
  }
}
